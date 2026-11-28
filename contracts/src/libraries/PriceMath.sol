// Layout of Contract:
// version
// imports
// errors
// interfaces, libraries, contracts
// Type declarations
// State variables
// Events
// Modifiers
// Functions

// Layout of Functions:
// constructor
// receive function (if exists)
// fallback function (if exists)
// external
// public
// internal
// private
// internal & private view & pure functions
// external & public view & pure functions

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

/**
 * @title PriceMath
 * @author Muzammil Quraishi
 * @notice Values token amounts in units of token1 at a given sqrtPriceX96.
 * @dev Used for the match valuation (P15) and net-vs-HODL (P17). Callers pass the hook's block-start snapshot
 * price, never a live (manipulable) read.
 */
library PriceMath {
    /**
     * @dev amount0 × price, where price = (sqrtPriceX96 / 2^96)^2, rounded down once.
     * Same approach as Uniswap's OracleLibrary.getQuoteAtTick: square the price first (as X192 when it fits in 256
     * bits, else as X128), then a single mulDiv, so the result has one rounding instead of two.
     */
    function token0InToken1(uint256 amount0, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * sqrtPriceX96;
            return FullMath.mulDiv(ratioX192, amount0, 1 << 192);
        }
        uint256 ratioX128 = FullMath.mulDiv(sqrtPriceX96, sqrtPriceX96, 1 << 64);
        return FullMath.mulDiv(ratioX128, amount0, 1 << 128);
    }

    /// @dev amount1 / price, rounded down once (see `token0InToken1`).
    function token1InToken0(uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * sqrtPriceX96;
            return FullMath.mulDiv(1 << 192, amount1, ratioX192);
        }
        uint256 ratioX128 = FullMath.mulDiv(sqrtPriceX96, sqrtPriceX96, 1 << 64);
        return FullMath.mulDiv(1 << 128, amount1, ratioX128);
    }

    /// @dev Value of (amount0, amount1) in token1 units.
    function valueInToken1(uint256 amount0, uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return amount1 + token0InToken1(amount0, sqrtPriceX96);
    }
}
