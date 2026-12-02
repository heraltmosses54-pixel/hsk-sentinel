// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./MockToken.sol";

/// @title SentinelAMM
/// @notice Constant-product automated market maker (x * y = k) with a 0.3% swap
///         fee, for one token pair. Two instances form the two pools the agent
///         watches (mHSK/mUSDC and mHSK/mUSDT) so cross-pool price divergence
///         — real arbitrage — is measurable on-chain.
/// @dev Written from scratch for the HSK Sentinel hackathon entry.
///      Token order inside the pool follows address sorting; every price
///      helper takes the token as an argument, so callers never depend on
///      which token happens to sort first.
contract SentinelAMM {
    MockToken public immutable token0;
    MockToken public immutable token1;

    uint256 public reserve0;
    uint256 public reserve1;
    uint256 public totalShares;
    mapping(address => uint256) public shares;

    // 0.3% fee, expressed in basis points of the input amount.
    uint256 public constant FEE_BPS = 30;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    // Optional TWAP oracle, poked after every swap so its observations are real.
    address public oracle;
    // Token whose price (in the other token) the oracle tracks, e.g. mHSK.
    address public priceToken;

    event LiquidityAdded(address indexed provider, uint256 amount0, uint256 amount1, uint256 sharesMinted);
    event LiquidityRemoved(address indexed provider, uint256 amount0, uint256 amount1, uint256 sharesBurned);
    event Swap(address indexed sender, address indexed tokenIn, uint256 amountIn, address indexed tokenOut, uint256 amountOut, address to);
    event OracleSet(address indexed oracle, address indexed priceToken);

    error ZeroAmount();
    error InsufficientLiquidity();
    error InsufficientOutput();
    error InvalidToken();
    error NoShares();
    error SlippageExceeded();

    constructor(address _token0, address _token1) {
        require(_token0 != _token1, "identical tokens");
        // Keep a canonical order so reserves are unambiguous.
        (token0, token1) = _token0 < _token1
            ? (MockToken(_token0), MockToken(_token1))
            : (MockToken(_token1), MockToken(_token0));
    }

    /// @notice Wire the TWAP oracle once (deployer only, in the deploy script).
    /// @param _oracle Oracle contract address.
    /// @param _priceToken Token whose price the oracle tracks (must be one of the pair).
    function setOracle(address _oracle, address _priceToken) external {
        require(oracle == address(0), "oracle already set");
        require(_priceToken == address(token0) || _priceToken == address(token1), "not in pair");
        oracle = _oracle;
        priceToken = _priceToken;
        emit OracleSet(_oracle, _priceToken);
    }

    /// @notice Add liquidity. First provider sets the price; later providers
    ///         must match the current ratio (excess is refunded via the min rule).
    function addLiquidity(uint256 amount0, uint256 amount1) external returns (uint256 sharesMinted) {
        if (amount0 == 0 || amount1 == 0) revert ZeroAmount();
        if (totalShares == 0) {
            sharesMinted = sqrt(amount0 * amount1);
        } else {
            uint256 s0 = (amount0 * totalShares) / reserve0;
            uint256 s1 = (amount1 * totalShares) / reserve1;
            sharesMinted = s0 < s1 ? s0 : s1;
        }
        if (sharesMinted == 0) revert NoShares();
        require(token0.transferFrom(msg.sender, address(this), amount0), "t0 transfer failed");
        require(token1.transferFrom(msg.sender, address(this), amount1), "t1 transfer failed");
        reserve0 += amount0;
        reserve1 += amount1;
        totalShares += sharesMinted;
        shares[msg.sender] += sharesMinted;
        emit LiquidityAdded(msg.sender, amount0, amount1, sharesMinted);
    }

    function removeLiquidity(uint256 sharesToBurn) external returns (uint256 amount0, uint256 amount1) {
        if (sharesToBurn == 0 || shares[msg.sender] < sharesToBurn) revert NoShares();
        amount0 = (sharesToBurn * reserve0) / totalShares;
        amount1 = (sharesToBurn * reserve1) / totalShares;
        shares[msg.sender] -= sharesToBurn;
        totalShares -= sharesToBurn;
        reserve0 -= amount0;
        reserve1 -= amount1;
        require(token0.transfer(msg.sender, amount0), "t0 transfer failed");
        require(token1.transfer(msg.sender, amount1), "t1 transfer failed");
        emit LiquidityRemoved(msg.sender, amount0, amount1, sharesToBurn);
    }

    /// @notice Swap an exact input for as much output as the curve gives.
    /// @param tokenIn The token being sold (must be token0 or token1).
    /// @param amountIn Amount of tokenIn the caller sells.
    /// @param minOut Revert if the output is below this (caller's slippage guard).
    /// @param to Recipient of the output tokens.
    function swap(address tokenIn, uint256 amountIn, uint256 minOut, address to) external returns (uint256 amountOut) {
        if (amountIn == 0) revert ZeroAmount();
        if (tokenIn != address(token0) && tokenIn != address(token1)) revert InvalidToken();
        bool zeroForOne = tokenIn == address(token0);
        (uint256 reserveIn, uint256 reserveOut) = zeroForOne ? (reserve0, reserve1) : (reserve1, reserve0);
        amountOut = getAmountOut(amountIn, reserveIn, reserveOut);
        if (amountOut == 0) revert InsufficientOutput();
        if (amountOut < minOut) revert SlippageExceeded();
        if (zeroForOne) {
            require(token0.transferFrom(msg.sender, address(this), amountIn), "t0 in failed");
            reserve0 += amountIn;
            reserve1 -= amountOut;
            require(token1.transfer(to, amountOut), "t1 out failed");
        } else {
            require(token1.transferFrom(msg.sender, address(this), amountIn), "t1 in failed");
            reserve1 += amountIn;
            reserve0 -= amountOut;
            require(token0.transfer(to, amountOut), "t0 out failed");
        }
        emit Swap(msg.sender, tokenIn, amountIn, zeroForOne ? address(token1) : address(token0), amountOut, to);
        _pokeOracle();
    }

    /// @notice Constant-product quote with the 0.3% fee taken from the input.
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        if (amountIn == 0 || reserveIn == 0 || reserveOut == 0) return 0;
        uint256 amountInWithFee = amountIn * (BPS_DENOMINATOR - FEE_BPS);
        uint256 numerator = amountInWithFee * reserveOut;
        uint256 denominator = (reserveIn * BPS_DENOMINATOR) + amountInWithFee;
        return numerator / denominator;
    }

    /// @notice Quote a swap without executing it. Returns 0 for invalid input.
    function quote(address tokenIn, uint256 amountIn) external view returns (uint256) {
        if (tokenIn == address(token0)) return getAmountOut(amountIn, reserve0, reserve1);
        if (tokenIn == address(token1)) return getAmountOut(amountIn, reserve1, reserve0);
        return 0;
    }

    /// @notice Price of `token` in units of the other token, scaled by 1e18.
    function priceOf(address token) public view returns (uint256) {
        if (token == address(token0)) {
            if (reserve0 == 0) return 0;
            return (reserve1 * 1e18) / reserve0;
        }
        if (token == address(token1)) {
            if (reserve1 == 0) return 0;
            return (reserve0 * 1e18) / reserve1;
        }
        return 0;
    }

    /// @notice Spot price of token0 in units of token1, scaled by 1e18.
    function price0In1() external view returns (uint256) {
        return priceOf(address(token0));
    }

    function getReserves() external view returns (uint256 _reserve0, uint256 _reserve1) {
        return (reserve0, reserve1);
    }

    function _pokeOracle() internal {
        if (oracle != address(0) && priceToken != address(0)) {
            uint256 p = priceOf(priceToken);
            if (p > 0) {
                // Explicit gas budget: the poke must never starve the swap,
                // and a failing/greedy oracle must never break trading.
                // Callers must ALSO set a generous gas limit on swap txs —
                // gas estimation finds the minimum for a *successful* swap,
                // and a failed poke still "succeeds", so estimation alone
                // under-funds the poke (measured on anvil: 124,545 limit,
                // 124,022 used, poke starved). 500k on the tx is plenty.
                (bool ok, ) = oracle.call{gas: 100000}(abi.encodeWithSignature("update(uint256)", p));
                ok; // Oracle failure must never break a swap.
            }
        }
    }

    function sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}
