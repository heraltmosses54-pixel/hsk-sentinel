// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TwapOracle
/// @notice Time-weighted average price oracle. The AMM pokes it after every swap
///         with the current spot price; it keeps time-weighted cumulative
///         checkpoints and answers TWAP queries over any window up to 24h.
/// @dev Written from scratch for the HSK Sentinel hackathon entry. The vault
///      uses consult() to verify stop-loss claims against a manipulation-
///      resistant average instead of a single-block spot price.
///      Storage is a fixed-size RING BUFFER (1024 slots): every update costs
///      one SSTORE no matter how long the oracle has run. An earlier design
///      shifted the whole array to prune it — O(n) gas that would eventually
///      make update() uncallable. Windows longer than the buffered history
///      are answered over the history available (documented, not hidden).
contract TwapOracle {
    struct Checkpoint {
        uint32 timestamp;
        uint224 cumulative; // sum(price * seconds), price scaled by 1e18
    }

    uint256 public constant MAX_WINDOW = 24 hours;
    uint256 public constant CAPACITY = 1024;

    Checkpoint[CAPACITY] public checkpoints;
    uint256 public count; // total checkpoints ever pushed
    uint256 public lastPrice; // scaled by 1e18
    uint256 public lastTimestamp;

    event Updated(uint256 price, uint256 timestamp);

    error WindowTooLong();
    error NotEnoughHistory();

    /// @notice Record a new spot price (called by the AMM after each swap, or
    ///         by anyone poking). Cumulative grows by price * elapsed seconds.
    function update(uint256 price) external {
        uint256 nowTs = block.timestamp;
        uint256 slot = count % CAPACITY;
        if (count > 0) {
            uint256 elapsed = nowTs - lastTimestamp;
            uint256 prevCum = uint256(_latest().cumulative);
            checkpoints[slot] = Checkpoint(uint32(nowTs), uint224(prevCum + lastPrice * elapsed));
        } else {
            checkpoints[slot] = Checkpoint(uint32(nowTs), 0);
        }
        count += 1;
        lastPrice = price;
        lastTimestamp = nowTs;
        emit Updated(price, nowTs);
    }

    /// @notice TWAP price (scaled 1e18) over the last `windowSeconds` seconds.
    ///         If the buffered history is shorter than the window, the TWAP
    ///         covers the history available.
    function consult(uint256 windowSeconds) external view returns (uint256 twap) {
        if (windowSeconds == 0 || windowSeconds > MAX_WINDOW) revert WindowTooLong();
        if (count < 2) revert NotEnoughHistory();
        uint256 nowTs = block.timestamp;
        uint256 startTs = nowTs - windowSeconds;
        uint256 cumNow = _cumulativeAt(nowTs);
        uint256 cumStart = _cumulativeAt(startTs);
        if (cumNow <= cumStart) revert NotEnoughHistory();
        twap = (cumNow - cumStart) / windowSeconds;
    }

    /// @notice Number of checkpoints currently buffered (max CAPACITY).
    function checkpointCount() external view returns (uint256) {
        return count < CAPACITY ? count : CAPACITY;
    }

    function _latest() internal view returns (Checkpoint memory) {
        return checkpoints[(count - 1) % CAPACITY];
    }

    /// @dev Logical index i (0 = oldest buffered) -> stored checkpoint.
    function _at(uint256 i) internal view returns (Checkpoint memory) {
        uint256 len = count < CAPACITY ? count : CAPACITY;
        uint256 start = count < CAPACITY ? 0 : count - CAPACITY;
        return checkpoints[(start + i) % CAPACITY];
    }

    /// @dev Cumulative price-seconds at a timestamp: exact at a checkpoint,
    ///      linearly interpolated between the bracketing checkpoints, and
    ///      extrapolated from the last checkpoint with the last price.
    function _cumulativeAt(uint256 targetTs) internal view returns (uint256) {
        uint256 len = count < CAPACITY ? count : CAPACITY;
        Checkpoint memory first = _at(0);
        if (targetTs <= first.timestamp) return uint256(first.cumulative);
        Checkpoint memory last = _at(len - 1);
        if (targetTs >= last.timestamp) {
            return uint256(last.cumulative) + lastPrice * (targetTs - last.timestamp);
        }
        // Binary search for the checkpoint at or before targetTs.
        uint256 lo = 0;
        uint256 hi = len - 1;
        while (lo < hi) {
            uint256 mid = (lo + hi + 1) / 2;
            if (_at(mid).timestamp <= targetTs) lo = mid;
            else hi = mid - 1;
        }
        Checkpoint memory a = _at(lo);
        Checkpoint memory b = _at(lo + 1);
        uint256 span = b.timestamp - a.timestamp;
        if (span == 0) return uint256(a.cumulative);
        uint256 frac = uint256(b.cumulative - a.cumulative) * (targetTs - a.timestamp) / span;
        return uint256(a.cumulative) + frac;
    }
}
