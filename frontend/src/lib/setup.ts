import { formatUnits, parseUnits } from "viem";

import type { PoolPricing } from "@/hooks/use-market";
import { amountsForLiquidity, sqrtPriceAtTick, tickForBasePrice, token0PriceInToken1 } from "@/lib/uniswap";

/** The "open a Syndicate" form (also used to fill an order): capital, range, floor and public terms. */
export type SetupState = {
  pay: "0" | "1" | "both";
  input0: string;
  input1: string;
  matchMix: boolean;
  /** Range as ± percent around today's price, or "custom" with explicit USD prices. */
  preset: "5" | "10" | "20" | "custom";
  low: string;
  high: string;
  floorPct: string;
  feePct: string;
  minJoinUsd: string;
  slippagePct: string;
};

export const initialSetup = (pay: SetupState["pay"] = "both"): SetupState => ({
  pay,
  input0: "",
  input1: "",
  matchMix: true,
  preset: "10",
  low: "",
  high: "",
  floorPct: "30",
  feePct: "15",
  minJoinUsd: "5000",
  slippagePct: "1",
});

export type SetupConstraints = { minCapitalUsd?: number; minFloorPct?: number };

export type OpenParams = {
  amount0: bigint;
  amount1: bigint;
  tickLower: number;
  tickUpper: number;
  minSkinBps: number;
  minLiquidity: bigint;
  publicTerms: { cutBps: number; minJoinValue: bigint };
};

export function parseAmount(value: string, decimals: number): bigint {
  if (!value.trim()) return 0n;
  try {
    return parseUnits(value.replaceAll(",", "").trim() as `${number}`, decimals);
  } catch {
    return -1n;
  }
}

/** Token amount for an input: at most `places` decimals, no trailing zeros. */
export function toInput(raw: bigint, decimals: number, places: number) {
  const [whole, frac = ""] = formatUnits(raw, decimals).split(".");
  const cut = frac.slice(0, places).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

const num = (s: string) => (s.trim() === "" ? NaN : Number(s.replaceAll(",", "")));

/** Capital efficiency vs a full-range position: 1 / (1 − ⁴√(low/high)). */
export function capitalEfficiency(low: number, high: number) {
  if (!(low > 0 && high > low)) return 0;
  return 1 / (1 - Math.pow(low / high, 0.25));
}

export function baseIs0(pool: PoolPricing) {
  return pool.baseToken.address.toLowerCase() === pool.key.currency0.toLowerCase();
}

/** USD price of the pool's volatile token at a tick (either token order). */
export function tickToUsd(pool: PoolPricing, tick: number) {
  const p = token0PriceInToken1(sqrtPriceAtTick(tick), pool.token0.decimals, pool.token1.decimals);
  return baseIs0(pool) ? p * pool.usdPerToken1 : p > 0 ? pool.usdPerToken0 / p : 0;
}

/** Range edges in USD for the form's state. */
export function rangePrices(state: SetupState, pool: PoolPricing) {
  if (state.preset === "custom") return { low: num(state.low), high: num(state.high) };
  const pct = Number(state.preset) / 100;
  return { low: pool.basePriceUsd * (1 - pct), high: pool.basePriceUsd * (1 + pct) };
}

/** Ticks for USD range edges, aligned outwards to the tick spacing (works for either token order). */
export function rangeTicks(low: number, high: number, pool: PoolPricing) {
  const spacing = pool.key.tickSpacing;
  const is0 = baseIs0(pool);
  // A higher base price is a higher tick when the base is token0, a lower tick when it's token1.
  const a = tickForBasePrice(is0 ? low : high, pool, is0, spacing, false);
  const b = tickForBasePrice(is0 ? high : low, pool, is0, spacing, true);
  return { tickLower: Math.min(a, b), tickUpper: Math.max(a, b) };
}

/** The range's token mix at today's price, as amounts held by 1e18 liquidity. */
export function unitMix(pool: PoolPricing, tickLower: number, tickUpper: number) {
  const unit = amountsForLiquidity(pool.sqrtPriceX96, sqrtPriceAtTick(tickLower), sqrtPriceAtTick(tickUpper), 10n ** 18n);
  const usd0 = Number(formatUnits(unit.amount0, pool.token0.decimals)) * pool.usdPerToken0;
  const usd1 = Number(formatUnits(unit.amount1, pool.token1.decimals)) * pool.usdPerToken1;
  return { ...unit, usd0, usd1, unitUsd: usd0 + usd1 };
}

/** A dollar amount in raw token1 units: how the contracts express every value (minimums, track records). */
export function usdToToken1(usd: number, pool: PoolPricing): bigint {
  if (!(usd > 0) || !(pool.usdPerToken1 > 0)) return 0n;
  return parseAmount((usd / pool.usdPerToken1).toFixed(pool.token1.decimals), pool.token1.decimals);
}

/** Everything the form shows and sends: contract params, the summary numbers and what's wrong (if anything). */
export function deriveSetup(state: SetupState, pool: PoolPricing, constraints: SetupConstraints = {}) {
  const { token0, token1 } = pool;
  const amount0 = state.pay === "1" ? 0n : parseAmount(state.input0, token0.decimals);
  const amount1 = state.pay === "0" ? 0n : parseAmount(state.input1, token1.decimals);
  const a0 = amount0 > 0n ? amount0 : 0n;
  const a1 = amount1 > 0n ? amount1 : 0n;
  const usd0 = Number(formatUnits(a0, token0.decimals)) * pool.usdPerToken0;
  const usd1 = Number(formatUnits(a1, token1.decimals)) * pool.usdPerToken1;
  const capitalUsd = usd0 + usd1;

  const { low, high } = rangePrices(state, pool);
  const rangeOk = low > 0 && high > low;
  const { tickLower, tickUpper } = rangeOk ? rangeTicks(low, high, pool) : { tickLower: 0, tickUpper: 0 };
  const mix = rangeOk && tickUpper > tickLower ? unitMix(pool, tickLower, tickUpper) : undefined;

  const floorPct = num(state.floorPct);
  const feePct = num(state.feePct);
  const minJoinUsd = num(state.minJoinUsd);
  const slippagePct = num(state.slippagePct);

  // Liquidity the capital will provide (after the router swaps to the range's mix), and the slippage floor.
  const expectedLiquidity =
    mix && mix.unitUsd > 0 ? BigInt(Math.floor((capitalUsd / mix.unitUsd) * 1e18)) : 0n;
  const minLiquidity =
    slippagePct >= 0 ? (expectedLiquidity * BigInt(Math.round((100 - slippagePct) * 100))) / 10_000n : 0n;
  const roomUsd = floorPct > 0 ? capitalUsd / (floorPct / 100) - capitalUsd : 0;
  const breakEvenPct =
    expectedLiquidity > 0n ? (Number(expectedLiquidity) / (Number(pool.liquidity) + Number(expectedLiquidity))) * 100 : 0;

  let problem: string | null = null;
  if (amount0 < 0n || amount1 < 0n) problem = "Enter a number for your capital.";
  else if (!rangeOk) problem = "Set a range: the low price must be below the high price.";
  else if (pool.basePriceUsd < low || pool.basePriceUsd >= high)
    problem = "Your range doesn't include today's price, so it would earn nothing until the price moves into it.";
  else if (!(floorPct > 0 && floorPct <= 100)) problem = "Your floor must be between 0% and 100%.";
  else if (constraints.minFloorPct !== undefined && floorPct < constraints.minFloorPct)
    problem = `This order needs a floor of at least ${constraints.minFloorPct}%.`;
  else if (!(feePct >= 0 && feePct <= 100)) problem = "The fee must be between 0% and 100%.";
  else if (!(minJoinUsd >= 0)) problem = "Set a minimum to join (0 for none).";
  else if (!(slippagePct >= 0 && slippagePct <= 50)) problem = "Slippage must be between 0% and 50%.";
  else if (capitalUsd > 0 && constraints.minCapitalUsd !== undefined && capitalUsd < constraints.minCapitalUsd)
    problem = `This order needs at least $${constraints.minCapitalUsd.toLocaleString("en-US")} of your own capital.`;

  const toToken1 = (usd: number) => usdToToken1(usd, pool);

  const params: OpenParams = {
    amount0: a0,
    amount1: a1,
    tickLower,
    tickUpper,
    minSkinBps: Math.round(floorPct * 100),
    minLiquidity,
    publicTerms: { cutBps: Math.round(feePct * 100), minJoinValue: minJoinUsd > 0 ? toToken1(minJoinUsd) : 0n },
  };

  return {
    params,
    a0,
    a1,
    usd0,
    usd1,
    capitalUsd,
    low,
    high,
    mix,
    efficiency: capitalEfficiency(low, high),
    roomUsd,
    breakEvenPct,
    problem,
    ready: capitalUsd > 0 && !problem,
  };
}

export type DerivedSetup = ReturnType<typeof deriveSetup>;
