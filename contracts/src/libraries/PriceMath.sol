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
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";

/**
 * @title PriceMath
 * @author Muzammil (Eunum)
 * @notice Values token amounts in units of token1 at a given sqrtPriceX96.
 * @dev Used for the match valuation (P15) and net-vs-HODL (P17). Callers pass the hook's block-start snapshot
 * price, never a live (manipulable) read.
 */
library PriceMath {
    /// @dev amount0 * price, where price = (sqrtPriceX96 / 2^96)^2. Two mulDivs avoid overflowing sqrtP^2.
    function token0InToken1(uint256 amount0, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(amount0, sqrtPriceX96, FixedPoint96.Q96), sqrtPriceX96, FixedPoint96.Q96);
    }

    /// @dev amount1 / price.
    function token1InToken0(uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(amount1, FixedPoint96.Q96, sqrtPriceX96), FixedPoint96.Q96, sqrtPriceX96);
    }

    function valueInToken1(uint256 amount0, uint256 amount1, uint160 sqrtPriceX96) internal pure returns (uint256) {
        return amount1 + token0InToken1(amount0, sqrtPriceX96);
    }
}
