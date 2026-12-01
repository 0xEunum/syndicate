import { encodePacked, hexToBigInt, keccak256, pad, parseAbi, toHex, type Hex } from "viem";

/**
 * Reading a pool's liquidity by price.
 *
 * Two sources, same answer:
 * - Testnets: Uniswap's official StateView contract (the read-only lens Uniswap deploys next to the PoolManager),
 *   with all tick reads batched into one Multicall3 call.
 * - Anvil: StateView isn't deployed locally, so the PoolManager's storage is read directly with `extsload`, using
 *   the layout StateView itself reads (StateLibrary): pools mapping at slot 6, `liquidity` at offset 3 and `ticks`
 *   at offset 4 inside Pool.State.
 */

export const stateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)",
  "function getTickLiquidity(bytes32 poolId, int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet)",
]);

/** PoolManager.extsload(bytes32[]): reads raw storage slots. */
export const extsloadAbi = parseAbi(["function extsload(bytes32[] slots) view returns (bytes32[])"]);

/** A pool's live state and per-tick liquidityNet, from whichever source the chain has. */
export type PoolReader = {
  state: (poolId: Hex) => Promise<{ sqrtPriceX96: bigint; tick: number; liquidity: bigint }>;
  liquidityNet: (poolId: Hex, ticks: number[]) => Promise<bigint[]>;
};

const POOLS_SLOT = 6n;
const LIQUIDITY_OFFSET = 3n;
const TICKS_OFFSET = 4n;

function poolStateSlot(poolId: Hex): bigint {
  return hexToBigInt(keccak256(encodePacked(["bytes32", "uint256"], [poolId, POOLS_SLOT])));
}

const slotHex = (n: bigint) => pad(toHex(n), { size: 32 });

function tickInfoSlot(poolId: Hex, tick: number): Hex {
  const ticksMapping = slotHex(poolStateSlot(poolId) + TICKS_OFFSET);
  return keccak256(encodePacked(["int256", "bytes32"], [BigInt(tick), ticksMapping]));
}

const signed = (value: bigint, bits: bigint) => (value >= 1n << (bits - 1n) ? value - (1n << bits) : value);

/** Anvil: read the PoolManager's storage directly. */
export function extsloadReader(readSlots: (slots: Hex[]) => Promise<readonly Hex[]>): PoolReader {
  return {
    async state(poolId) {
      const base = poolStateSlot(poolId);
      const [slot0, liquidity] = await readSlots([slotHex(base), slotHex(base + LIQUIDITY_OFFSET)]);
      // Slot0 packs sqrtPriceX96 (160 bits), then tick (int24).
      const word = hexToBigInt(slot0);
      const tick = Number(signed((word >> 160n) & 0xffffffn, 24n));
      return { sqrtPriceX96: word & ((1n << 160n) - 1n), tick, liquidity: hexToBigInt(liquidity) & ((1n << 128n) - 1n) };
    },
    async liquidityNet(poolId, ticks) {
      const words = await readSlots(ticks.map((t) => tickInfoSlot(poolId, t)));
      // TickInfo's first word: liquidityGross (low 128 bits), liquidityNet (high 128 bits, signed).
      return words.map((w) => signed(hexToBigInt(w) >> 128n, 128n));
    },
  };
}

/** Testnets: Uniswap's StateView. `getTickLiquidity` calls are batched by the caller's multicall. */
export function stateViewReader(calls: {
  slot0: (poolId: Hex) => Promise<{ sqrtPriceX96: bigint; tick: number }>;
  liquidity: (poolId: Hex) => Promise<bigint>;
  tickLiquidityNets: (poolId: Hex, ticks: number[]) => Promise<bigint[]>;
}): PoolReader {
  return {
    async state(poolId) {
      const [slot0, liquidity] = await Promise.all([calls.slot0(poolId), calls.liquidity(poolId)]);
      return { sqrtPriceX96: slot0.sqrtPriceX96, tick: slot0.tick, liquidity };
    },
    liquidityNet: calls.tickLiquidityNets,
  };
}

export type Segment = { tickLower: number; liquidity: bigint };

/**
 * Active liquidity for every tick-spacing segment in [fromTick, toTick), from the pool's live state.
 * Starts from the live liquidity in the current segment and walks outwards, adding liquidityNet when crossing a
 * tick upwards and subtracting it when crossing downwards, as the PoolManager does during swaps.
 */
export async function readLiquidityDistribution(
  reader: PoolReader,
  poolId: Hex,
  { tickSpacing, fromTick, toTick }: { tickSpacing: number; fromTick: number; toTick: number },
): Promise<{ tick: number; segments: Segment[] }> {
  const align = (t: number) => Math.floor(t / tickSpacing) * tickSpacing;
  const start = align(fromTick);
  const end = align(toTick) + tickSpacing;
  const ticks: number[] = [];
  for (let t = start; t <= end; t += tickSpacing) ticks.push(t);

  const [{ tick, liquidity }, nets] = await Promise.all([reader.state(poolId), reader.liquidityNet(poolId, ticks)]);
  const net = new Map<number, bigint>(ticks.map((t, i) => [t, nets[i] ?? 0n]));

  const current = align(tick);
  const byTick = new Map<number, bigint>([[current, liquidity]]);
  // Upwards: entering segment [t, t+s) crosses tick t.
  for (let t = current + tickSpacing, l = liquidity; t < end; t += tickSpacing) {
    l += net.get(t) ?? 0n;
    byTick.set(t, l);
  }
  // Downwards: leaving segment [t, t+s) for [t−s, t) crosses tick t.
  for (let t = current, l = liquidity; t - tickSpacing >= start; t -= tickSpacing) {
    l -= net.get(t) ?? 0n;
    byTick.set(t - tickSpacing, l);
  }
  const segments = [...byTick.entries()]
    .filter(([t]) => t >= start && t < end)
    .sort(([a], [b]) => a - b)
    .map(([tickLower, l]) => ({ tickLower, liquidity: l < 0n ? 0n : l }));
  return { tick, segments };
}

/*//////////////////////////////////////////////////////////////
          UNCOLLECTED FEES (still inside a Uniswap position)
//////////////////////////////////////////////////////////////*/

// Pool.State: slot0 (0), feeGrowthGlobal0X128 (1), feeGrowthGlobal1X128 (2), liquidity (3), ticks (4),
// tickBitmap (5), positions (6). TickInfo: liquidity (0), feeGrowthOutside0X128 (1), feeGrowthOutside1X128 (2).
// Position.State: liquidity (0), feeGrowthInside0LastX128 (1), feeGrowthInside1LastX128 (2). Same as StateLibrary.
const FEE_GROWTH_GLOBAL0_OFFSET = 1n;
const POSITIONS_OFFSET = 6n;
const Q128 = 1n << 128n;
const MOD256 = 1n << 256n;
const sub256 = (a: bigint, b: bigint) => (((a - b) % MOD256) + MOD256) % MOD256;

function positionSlot(poolId: Hex, owner: Hex, tickLower: number, tickUpper: number, salt: Hex): bigint {
  const key = keccak256(encodePacked(["address", "int24", "int24", "bytes32"], [owner, tickLower, tickUpper, salt]));
  const positions = slotHex(poolStateSlot(poolId) + POSITIONS_OFFSET);
  return hexToBigInt(keccak256(encodePacked(["bytes32", "bytes32"], [key, positions])));
}

/** The storage slots `uncollectedFees` needs, in order: one extsload call. */
export function uncollectedFeeSlots(poolId: Hex, owner: Hex, tickLower: number, tickUpper: number, salt: Hex): Hex[] {
  const base = poolStateSlot(poolId);
  const lower = hexToBigInt(tickInfoSlot(poolId, tickLower));
  const upper = hexToBigInt(tickInfoSlot(poolId, tickUpper));
  const position = positionSlot(poolId, owner, tickLower, tickUpper, salt);
  return [
    base, // slot0 (current tick)
    base + FEE_GROWTH_GLOBAL0_OFFSET,
    base + FEE_GROWTH_GLOBAL0_OFFSET + 1n,
    lower + 1n,
    lower + 2n,
    upper + 1n,
    upper + 2n,
    position, // liquidity
    position + 1n,
    position + 2n,
  ].map(slotHex);
}

/**
 * Fees a position has earned but nobody has collected yet, from the slots above: the same math as Uniswap's
 * Position.update (fee growth inside the range since the last update, times liquidity).
 */
export function uncollectedFees(words: readonly Hex[], tickLower: number, tickUpper: number): { fees0: bigint; fees1: bigint } {
  const w = words.map((x) => hexToBigInt(x));
  const tick = Number(signed((w[0] >> 160n) & 0xffffffn, 24n));
  const liquidity = w[7] & ((1n << 128n) - 1n);
  if (liquidity === 0n) return { fees0: 0n, fees1: 0n };
  const inside = (global: bigint, outsideLower: bigint, outsideUpper: bigint) => {
    const below = tick >= tickLower ? outsideLower : sub256(global, outsideLower);
    const above = tick < tickUpper ? outsideUpper : sub256(global, outsideUpper);
    return sub256(sub256(global, below), above);
  };
  const inside0 = inside(w[1], w[3], w[5]);
  const inside1 = inside(w[2], w[4], w[6]);
  return {
    fees0: (sub256(inside0, w[8]) * liquidity) / Q128,
    fees1: (sub256(inside1, w[9]) * liquidity) / Q128,
  };
}
