// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./MockToken.sol";
import "./SentinelAMM.sol";
import "./TwapOracle.sol";

/// @title SentinelVault
/// @notice Holds the agent's funds and enforces every risk rule ON-CHAIN, so a
///         misbehaving or compromised agent cannot exceed its limits:
///         max trade size, daily realised-loss cap, per-position stop-loss
///         (verified against the TWAP oracle, not a spot price the agent
///         reports), and a slippage cap. Trades and arbitrage execute as
///         atomic swaps through the SentinelAMM pools.
/// @dev Written from scratch for the HSK Sentinel hackathon entry.
///      Base asset is the stable token (mUSDC); the traded asset is mHSK.
///      Pool A = mHSK/mUSDC (main trading pool), Pool B = mHSK/mUSDT
///      (second pool, used for cross-pool arbitrage).
///      Both stable tokens are treated as $1 in arbitrage profit accounting —
///      a documented testnet simplification (mUSDC and mUSDT are both
///      USD-pegged mock stables here).
contract SentinelVault {
    MockToken public immutable base; // mUSDC
    MockToken public immutable asset; // mHSK
    MockToken public immutable altBase; // mUSDT (pool B quote asset)
    SentinelAMM public immutable poolA; // asset/base
    SentinelAMM public immutable poolB; // asset/altBase
    TwapOracle public immutable oracle; // TWAP of the asset price on pool A

    address public owner;
    address public operator; // the agent's key — only it may trade

    uint256 public constant BPS_DENOMINATOR = 10_000;

    // Risk limits (owner-settable, each change is an event).
    uint256 public maxTradeSize; // max base spent per trade (18 decimals)
    uint256 public dailyLossCap; // max realised loss per UTC day (base)
    uint256 public stopLossBps; // max unrealised loss on the position, bps
    uint256 public maxSlippageBps; // max slippage vs the quoted price, bps

    // Position state.
    uint256 public positionAsset; // mHSK currently held
    uint256 public positionEntryPrice; // avg entry, base per asset, 1e18
    uint256 public realisedDayLoss; // realised loss today (base)
    uint256 public dayBucket; // block.timestamp / 1 days
    uint256 public totalArbProfit; // cumulative arbitrage profit ($, 1e18)

    bool public paused;
    bool private locked;

    event TradeExecuted(address indexed pool, address indexed tokenIn, uint256 amountIn, uint256 amountOut, uint256 price);
    event ArbitrageExecuted(address indexed buyPool, address indexed sellPool, uint256 amountIn, uint256 amountOut, uint256 profit);
    event PositionClosed(uint256 assetSold, uint256 baseReceived, int256 realisedPnl);
    event LimitsUpdated(uint256 maxTradeSize, uint256 dailyLossCap, uint256 stopLossBps, uint256 maxSlippageBps);
    event OperatorUpdated(address indexed operator);
    event Paused(bool paused);
    event Funded(address indexed token, uint256 amount);

    error NotOwner();
    error NotOperator();
    error PausedVault();
    error Reentrant();
    error ZeroAmount();
    error TradeTooLarge();
    error DailyLossCapExceeded();
    error StopLossTriggered();
    error SlippageExceeded();
    error NoPosition();
    error UnprofitableArbitrage();
    error InvalidPool();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert PausedVault();
        _;
    }

    modifier nonReentrant() {
        if (locked) revert Reentrant();
        locked = true;
        _;
        locked = false;
    }

    constructor(
        address _base,
        address _asset,
        address _altBase,
        address _poolA,
        address _poolB,
        address _oracle,
        address _operator,
        uint256 _maxTradeSize,
        uint256 _dailyLossCap,
        uint256 _stopLossBps,
        uint256 _maxSlippageBps
    ) {
        base = MockToken(_base);
        asset = MockToken(_asset);
        altBase = MockToken(_altBase);
        poolA = SentinelAMM(_poolA);
        poolB = SentinelAMM(_poolB);
        oracle = TwapOracle(_oracle);
        owner = msg.sender;
        operator = _operator;
        maxTradeSize = _maxTradeSize;
        dailyLossCap = _dailyLossCap;
        stopLossBps = _stopLossBps;
        maxSlippageBps = _maxSlippageBps;
        dayBucket = block.timestamp / 1 days;
        emit LimitsUpdated(_maxTradeSize, _dailyLossCap, _stopLossBps, _maxSlippageBps);
    }

    // ---- owner controls -------------------------------------------------

    function setOperator(address _operator) external onlyOwner {
        operator = _operator;
        emit OperatorUpdated(_operator);
    }

    function setLimits(uint256 _maxTradeSize, uint256 _dailyLossCap, uint256 _stopLossBps, uint256 _maxSlippageBps) external onlyOwner {
        maxTradeSize = _maxTradeSize;
        dailyLossCap = _dailyLossCap;
        stopLossBps = _stopLossBps;
        maxSlippageBps = _maxSlippageBps;
        emit LimitsUpdated(_maxTradeSize, _dailyLossCap, _stopLossBps, _maxSlippageBps);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit Paused(_paused);
    }

    /// @notice Fund the vault with base / altBase / asset. Anyone may fund.
    function fund(address token, uint256 amount) external {
        require(MockToken(token).transferFrom(msg.sender, address(this), amount), "fund failed");
        emit Funded(token, amount);
    }

    // ---- views ----------------------------------------------------------

    /// @notice Current mark-to-market price of the asset in base (pool A, 1e18).
    function markPrice() public view returns (uint256) {
        return poolA.priceOf(address(asset));
    }

    /// @notice Unrealised PnL of the open position in base (signed).
    /// @return pnl Positive = profit, negative = loss, in base units.
    function unrealisedPnl() public view returns (int256 pnl) {
        if (positionAsset == 0 || positionEntryPrice == 0) return 0;
        uint256 currentValue = (positionAsset * markPrice()) / 1e18;
        uint256 costBasis = (positionAsset * positionEntryPrice) / 1e18;
        pnl = int256(currentValue) - int256(costBasis);
    }

    /// @notice True if the position's unrealised loss exceeds the stop-loss.
    function isStopTriggered() public view returns (bool) {
        if (positionAsset == 0 || positionEntryPrice == 0) return false;
        int256 pnl = unrealisedPnl();
        if (pnl >= 0) return false;
        uint256 costBasis = (positionAsset * positionEntryPrice) / 1e18;
        uint256 lossBps = (uint256(-pnl) * BPS_DENOMINATOR) / costBasis;
        return lossBps >= stopLossBps;
    }

    function _rollDay() internal {
        uint256 bucket = block.timestamp / 1 days;
        if (bucket != dayBucket) {
            dayBucket = bucket;
            realisedDayLoss = 0;
        }
    }

    // ---- trading ----------------------------------------------------------

    /// @notice Buy asset with base (or sell asset for base) on pool A.
    /// @param tokenIn base to buy asset, or asset to sell it.
    /// @param amountIn Amount of tokenIn to spend.
    /// @param minOut Caller's slippage floor; the vault also enforces its own cap.
    function executeTrade(address tokenIn, uint256 amountIn, uint256 minOut)
        external
        onlyOperator
        whenNotPaused
        nonReentrant
        returns (uint256 amountOut)
    {
        _rollDay();
        if (amountIn == 0) revert ZeroAmount();
        bool buying = tokenIn == address(base);
        if (!buying && tokenIn != address(asset)) revert InvalidPool();
        if (buying && amountIn > maxTradeSize) revert TradeTooLarge();
        if (!buying && amountIn > positionAsset) revert NoPosition();

        // Never add to a position that is already beyond its stop, and never
        // open new risk once the daily loss cap is hit.
        if (buying && isStopTriggered()) revert StopLossTriggered();
        if (buying && realisedDayLoss >= dailyLossCap) revert DailyLossCapExceeded();

        // Slippage: the vault's own cap on top of the caller's minOut.
        uint256 quoted = poolA.quote(tokenIn, amountIn);
        uint256 vaultMinOut = (quoted * (BPS_DENOMINATOR - maxSlippageBps)) / BPS_DENOMINATOR;
        uint256 effectiveMinOut = minOut > vaultMinOut ? minOut : vaultMinOut;

        if (buying) {
            require(base.approve(address(poolA), amountIn), "approve failed");
            amountOut = poolA.swap(tokenIn, amountIn, effectiveMinOut, address(this));
            uint256 tradePrice = (amountIn * 1e18) / amountOut;
            _openPosition(amountOut, tradePrice);
            emit TradeExecuted(address(poolA), tokenIn, amountIn, amountOut, tradePrice);
        } else {
            require(asset.approve(address(poolA), amountIn), "approve failed");
            amountOut = poolA.swap(tokenIn, amountIn, effectiveMinOut, address(this));
            _closePositionPart(amountIn, amountOut, true);
            emit TradeExecuted(address(poolA), tokenIn, amountIn, amountOut, (amountOut * 1e18) / amountIn);
        }
    }

    /// @notice Atomic cross-pool arbitrage in one transaction: buy the asset on
    ///         the cheap pool, sell it on the expensive pool. Both legs settle
    ///         inside this call, so a bad arb reverts the whole thing and the
    ///         vault loses nothing. Profit is measured in $ terms treating
    ///         1 mUSDC == 1 mUSDT == $1 (both are USD-pegged mock stables).
    /// @param buyPool Pool to buy on (asset cheaper there).
    /// @param sellPool Pool to sell on (asset dearer there).
    /// @param amountIn Stable spent on the buy leg (base if buyPool is A,
    ///        altBase if buyPool is B).
    /// @param minProfitBps Minimum net profit, in bps of amountIn. Reverts if
    ///        the round trip nets less — a bad arb never executes.
    function executeArbitrage(address buyPool, address sellPool, uint256 amountIn, uint256 minProfitBps)
        external
        onlyOperator
        whenNotPaused
        nonReentrant
        returns (uint256 profit)
    {
        _rollDay();
        if (amountIn == 0) revert ZeroAmount();
        if (amountIn > maxTradeSize) revert TradeTooLarge();
        if (buyPool != address(poolA) && buyPool != address(poolB)) revert InvalidPool();
        if (sellPool != address(poolA) && sellPool != address(poolB)) revert InvalidPool();
        if (buyPool == sellPool) revert InvalidPool();

        // Leg 1 — buy the asset on the cheap pool.
        uint256 assetBought;
        if (buyPool == address(poolA)) {
            require(base.approve(address(poolA), amountIn), "approve failed");
            assetBought = poolA.swap(address(base), amountIn, 0, address(this));
        } else {
            require(altBase.approve(address(poolB), amountIn), "approve failed");
            assetBought = poolB.swap(address(altBase), amountIn, 0, address(this));
        }

        // Leg 2 — sell the asset on the dear pool.
        require(asset.approve(address(sellPool), assetBought), "approve failed");
        uint256 stableReceived;
        if (sellPool == address(poolA)) {
            stableReceived = poolA.swap(address(asset), assetBought, 0, address(this));
        } else {
            stableReceived = poolB.swap(address(asset), assetBought, 0, address(this));
        }

        // Net in $ terms (1 base == 1 altBase == $1). Must clear the bar.
        uint256 minOut = amountIn + (amountIn * minProfitBps) / BPS_DENOMINATOR;
        if (stableReceived < minOut) revert UnprofitableArbitrage();
        profit = stableReceived - amountIn;
        totalArbProfit += profit;
        emit ArbitrageExecuted(buyPool, sellPool, amountIn, stableReceived, profit);
    }

    /// @notice Close the whole position for base on pool A. Closing is always
    ///         allowed — the daily loss cap blocks new risk, never an exit.
    function closePosition(uint256 minOut) external onlyOperator whenNotPaused nonReentrant returns (uint256 baseReceived) {
        _rollDay();
        if (positionAsset == 0) revert NoPosition();
        uint256 amountIn = positionAsset;
        uint256 costBasis = (amountIn * positionEntryPrice) / 1e18;
        require(asset.approve(address(poolA), amountIn), "approve failed");
        baseReceived = poolA.swap(address(asset), amountIn, minOut, address(this));
        _closePositionPart(amountIn, baseReceived, false);
        int256 pnl = int256(baseReceived) - int256(costBasis);
        emit PositionClosed(amountIn, baseReceived, pnl);
    }

    /// @notice Anyone may force-close a position whose stop-loss is verified
    ///         against the TWAP oracle — the agent cannot hide a blown stop by
    ///         refusing to act, and cannot fake the price to trigger a close.
    function forceCloseIfStopped(uint256 minOut) external whenNotPaused nonReentrant returns (uint256 baseReceived) {
        _rollDay();
        if (positionAsset == 0) revert NoPosition();
        // Verify with the 5-minute TWAP, not the spot the agent reports.
        uint256 twap = oracle.consult(5 minutes);
        uint256 costBasisPrice = positionEntryPrice;
        require(twap < costBasisPrice, "twap above entry");
        uint256 lossBps = ((costBasisPrice - twap) * BPS_DENOMINATOR) / costBasisPrice;
        require(lossBps >= stopLossBps, "stop not reached on twap");
        uint256 amountIn = positionAsset;
        uint256 costBasis = (amountIn * positionEntryPrice) / 1e18;
        require(asset.approve(address(poolA), amountIn), "approve failed");
        baseReceived = poolA.swap(address(asset), amountIn, minOut, address(this));
        _closePositionPart(amountIn, baseReceived, false);
        int256 pnl = int256(baseReceived) - int256(costBasis);
        emit PositionClosed(amountIn, baseReceived, pnl);
    }

    function _openPosition(uint256 assetAmount, uint256 tradePrice) internal {
        if (positionAsset == 0) {
            positionEntryPrice = tradePrice;
        } else {
            uint256 oldCost = (positionAsset * positionEntryPrice) / 1e18;
            uint256 newCost = (assetAmount * tradePrice) / 1e18;
            positionEntryPrice = ((oldCost + newCost) * 1e18) / (positionAsset + assetAmount);
        }
        positionAsset += assetAmount;
    }

    /// @param enforceCap When true (discretionary sells), a realised loss that
    ///        would breach the daily cap reverts the trade. When false (full
    ///        closes / forced stops), the exit always goes through.
    function _closePositionPart(uint256 assetSold, uint256 baseReceived, bool enforceCap) internal {
        uint256 costBasis = (assetSold * positionEntryPrice) / 1e18;
        if (baseReceived < costBasis) {
            uint256 loss = costBasis - baseReceived;
            if (enforceCap && realisedDayLoss + loss > dailyLossCap) revert DailyLossCapExceeded();
            realisedDayLoss += loss;
        }
        positionAsset -= assetSold;
        if (positionAsset == 0) positionEntryPrice = 0;
    }
}
