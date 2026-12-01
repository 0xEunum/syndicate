import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

/** A Uniswap v4 pool key, as stored in each Syndicate and order. */
export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

const Q96 = 1n << 96n;
const Q192 = 1n << 192n;
const MAX_UINT256 = (1n << 256n) - 1n;

/** keccak256(abi.encode(PoolKey)), the same as v4's `PoolIdLibrary.toId`. */
export function poolIdOf(key: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

// Uniswap's TickMath.getSqrtPriceAtTick, ported to bigint (exact, same rounding as the contract).
const TICK_FACTORS: ReadonlyArray<readonly [number, bigint]> = [
  [0x2, 0xfff97272373d413259a46990580e213an],
  [0x4, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000, 0x48a170391f7dc42444e8fa2n],
];

export function sqrtPriceAtTick(tick: number): bigint {
  const absTick = Math.abs(tick);
  if (absTick > 887272) throw new Error(`tick ${tick} out of range`);
  let ratio = absTick & 0x1 ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n;
  for (const [bit, factor] of TICK_FACTORS) {
    if (absTick & bit) ratio = (ratio * factor) >> 128n;
  }
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

/** Token amounts held by `liquidity` in [sqrtA, sqrtB] at price sqrtP (LiquidityAmounts.getAmountsForLiquidity). */
export function amountsForLiquidity(sqrtP: bigint, sqrtA: bigint, sqrtB: bigint, liquidity: bigint) {
  if (sqrtA > sqrtB) [sqrtA, sqrtB] = [sqrtB, sqrtA];
  const amount0For = (a: bigint, b: bigint) => ((liquidity << 96n) * (b - a)) / b / a;
  const amount1For = (a: bigint, b: bigint) => (liquidity * (b - a)) / Q96;
  if (sqrtP <= sqrtA) return { amount0: amount0For(sqrtA, sqrtB), amount1: 0n };
  if (sqrtP < sqrtB) return { amount0: amount0For(sqrtP, sqrtB), amount1: amount1For(sqrtA, sqrtP) };
  return { amount0: 0n, amount1: amount1For(sqrtA, sqrtB) };
}

/** Value of (amount0, amount1) in raw token1 units at sqrtP, as PriceMath does on-chain. */
export function valueInToken1(amount0: bigint, amount1: bigint, sqrtP: bigint): bigint {
  return amount1 + (amount0 * sqrtP * sqrtP) / Q192;
}

/**
 * The tick for a USD price of the pool's volatile token ("base"), rounded to the tick spacing.
 * `roundUp` picks the next spacing multiple (for a range's upper edge).
 */
export function tickForBasePrice(
  basePriceUsd: number,
  pool: { usdPerToken0: number; usdPerToken1: number; token0: { decimals: number }; token1: { decimals: number } },
  baseIs0: boolean,
  tickSpacing: number,
  roundUp: boolean,
): number {
  // token1 per token0, in human units, at that base price.
  const human = baseIs0 ? basePriceUsd / pool.usdPerToken1 : pool.usdPerToken0 / basePriceUsd;
  const raw = human * 10 ** (pool.token1.decimals - pool.token0.decimals);
  const tick = Math.log(raw) / Math.log(1.0001);
  const aligned = (roundUp ? Math.ceil(tick / tickSpacing) : Math.floor(tick / tickSpacing)) * tickSpacing;
  return Math.max(-887220, Math.min(887220, aligned));
}

/** Human price of token0 in token1 (decimals applied), e.g. 2,500 mUSDC per mWETH. */
export function token0PriceInToken1(sqrtP: bigint, decimals0: number, decimals1: number): number {
  const ratio = Number(sqrtP) / Number(Q96);
  return ratio * ratio * 10 ** (decimals0 - decimals1);
}

/**
 * Estimated output of an exact-input swap against the pool's current liquidity (Uniswap's single-range swap
 * math, fee taken from the input). Exact while the swap stays inside the current liquidity; an estimate if it
 * would cross into a different band. Returns the output and the price it would end at.
 */
export function estimateSwap(
  { sqrtPriceX96, liquidity, fee }: { sqrtPriceX96: bigint; liquidity: bigint; fee: number },
  zeroForOne: boolean,
  amountIn: bigint,
): { amountOut: bigint; sqrtPriceAfter: bigint } {
  if (amountIn <= 0n || liquidity === 0n) return { amountOut: 0n, sqrtPriceAfter: sqrtPriceX96 };
  const inAfterFee = (amountIn * BigInt(1_000_000 - fee)) / 1_000_000n;
  if (zeroForOne) {
    // Price falls: √P' = L·√P / (L + Δx·√P / Q96)
    const sqrtAfter = (liquidity * sqrtPriceX96 * Q96) / (liquidity * Q96 + inAfterFee * sqrtPriceX96);
    return { amountOut: (liquidity * (sqrtPriceX96 - sqrtAfter)) / Q96, sqrtPriceAfter: sqrtAfter };
  }
  // Price rises: √P' = √P + Δy·Q96 / L
  const sqrtAfter = sqrtPriceX96 + (inAfterFee * Q96) / liquidity;
  return { amountOut: (liquidity * Q96 * (sqrtAfter - sqrtPriceX96)) / sqrtAfter / sqrtPriceX96, sqrtPriceAfter: sqrtAfter };
}

/** A v4 BalanceDelta (int256) split into its two signed int128 amounts: positive = the caller receives. */
export function splitBalanceDelta(delta: bigint): { amount0: bigint; amount1: bigint } {
  const mask = (1n << 128n) - 1n;
  const toInt128 = (v: bigint) => (v >= 1n << 127n ? v - (1n << 128n) : v);
  const unsigned = delta < 0n ? delta + (1n << 256n) : delta;
  return { amount0: toInt128((unsigned >> 128n) & mask), amount1: toInt128(unsigned & mask) };
}
