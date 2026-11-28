// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {FixedPoint96} from "@uniswap/v4-core/src/libraries/FixedPoint96.sol";
import {PriceMath} from "../../src/libraries/PriceMath.sol";

/// @notice PriceMath values amounts consistently in both directions and never rounds in the holder's favour.
contract PriceMathFuzzTest is Test {
    /**
     * @dev Each direction rounds down once, so token0 → token1 → token0 loses at most 1 wei of token0 plus the value
     * of 1 wei of token1 in token0 (≈ amount0 / in1). Covers both price paths (X192 and X128).
     */
    function testFuzz_roundTrip_neverGainsAndLosesAtMostOneUnit(uint256 amountSeed, uint256 sqrtSeed) public pure {
        uint256 amount0 = bound(amountSeed, 1, 1e30);
        uint160 sqrtP = uint160(bound(sqrtSeed, 2 ** 64, 2 ** 159)); // prices ≈ 2^-64 … 2^126

        uint256 in1 = PriceMath.token0InToken1(amount0, sqrtP);
        vm.assume(in1 > 0);
        uint256 back = PriceMath.token1InToken0(in1, sqrtP);

        assertLe(back, amount0, "round trip never creates value");
        assertApproxEqAbs(back, amount0, 1 + amount0 / in1 + 1, "loses at most one unit each way");
    }

    function test_unitPrice_isIdentity() public pure {
        uint160 one = uint160(FixedPoint96.Q96); // price 1
        assertEq(PriceMath.token0InToken1(123e18, one), 123e18);
        assertEq(PriceMath.token1InToken0(123e18, one), 123e18);
        assertEq(PriceMath.valueInToken1(5, 7, one), 12);
    }

    /// @dev The previous double-rounding implementation failed this: 1,000,003 → 1,000,001 at price ≈ 2.5.
    function test_regression_singleRounding() public pure {
        uint160 sqrtP = 125691130931027393877996977890;
        uint256 back = PriceMath.token1InToken0(PriceMath.token0InToken1(1_000_003, sqrtP), sqrtP);
        assertGe(back + 1, 1_000_003);
    }

    function test_highPricePath_matchesExactMath() public pure {
        uint160 sqrtP = uint160(1 << 140); // price = 2^88 > 2^128 sqrt threshold → X128 path
        assertEq(PriceMath.token0InToken1(3, sqrtP), 3 << 88);
        assertEq(PriceMath.token1InToken0(3 << 88, sqrtP), 3);
    }

    function testFuzz_value_isAdditive(uint128 a0, uint128 a1, uint256 sqrtSeed) public pure {
        uint160 sqrtP = uint160(bound(sqrtSeed, 2 ** 80, 2 ** 112));
        assertEq(PriceMath.valueInToken1(a0, a1, sqrtP), uint256(a1) + PriceMath.token0InToken1(a0, sqrtP));
    }
}
