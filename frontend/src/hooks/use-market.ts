"use client";

import { useMemo, useState } from "react";
import { erc20Abi, formatUnits, parseAbiItem, type Address, type ReadContractReturnType } from "viem";
import { useQuery } from "@tanstack/react-query";
import { useChainId, usePublicClient, useReadContracts } from "wagmi";

import { demoPoolKey, getDeployment, type Deployment } from "@/config/deployments";
import { useNetVsHodl, type ClosedSyndicate } from "@/hooks/use-net-vs-hodl";
import { eventLogs } from "@/lib/indexer";
import { scanLogs } from "@/lib/logs";
import { syndicateHookAbi, syndicateOrderBookAbi, syndicateRouterAbi } from "@/generated/contracts";
import {
  amountsForLiquidity,
  poolIdOf,
  sqrtPriceAtTick,
  token0PriceInToken1,
  type PoolKey,
} from "@/lib/uniswap";

type SyndicateData = ReadContractReturnType<typeof syndicateRouterAbi, "getSyndicate">;
type RecordData = ReadContractReturnType<typeof syndicateHookAbi, "getSyndicateRecord">;
type LeaderStatsData = ReadContractReturnType<typeof syndicateHookAbi, "getLeaderStats">;
type SnapshotData = ReadContractReturnType<typeof syndicateHookAbi, "peekSnapshot">;
type OrderData = ReadContractReturnType<typeof syndicateOrderBookAbi, "getOrder">;

/** Refresh reads every few seconds so new blocks show up without a reload. */
const REFRESH_MS = 4_000;
const ORDER_STATUS_OPEN = 1;
const BPS = 10_000;
/** A stable empty result, for reads wagmi skips because they have no contracts. */
const NO_RESULTS: never[] = [];

export type TokenInfo = { address: Address; symbol: string; decimals: number };

/** A pool's tokens and live price, with USD conversion. The demo pool's USDC token counts as $1. */
export type PoolPricing = {
  key: PoolKey;
  token0: TokenInfo;
  token1: TokenInfo;
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  usdPerToken0: number;
  usdPerToken1: number;
  /** The volatile token (e.g. mWETH) and its USD price, for range labels; the quote is the other side. */
  baseToken: TokenInfo;
  quoteToken: TokenInfo;
  basePriceUsd: number;
  /** "mWETH / mUSDC" */
  pairLabel: string;
};

export type SyndicateRow = {
  id: bigint;
  leader: Address;
  open: boolean;
  inRange: boolean;
  feeBps: number;
  minJoinUsd: number;
  managerPct: number;
  floorPct: number;
  sizeUsd: number;
  managerUsd: number;
  roomUsd: number;
  roomPct: number;
  followerJoins: number;
  rangeLowUsd: number;
  rangeHighUsd: number;
  pool: PoolPricing;
  tickLower: number;
  tickUpper: number;
  totalShares: bigint;
  leaderShares: bigint;
  liquidity: bigint;
  idle0: bigint;
  idle1: bigint;
  feesUsd: number;
  openedAt: number;
  closedAt: number;
  rebalanceCount: number;
  /** 0 open, 1 closed by the manager, 2 auto-exit (ExitReason). */
  exitReason: number;
  /**
   * This Syndicate's result vs holding (USD; 0 while open). For closed Syndicates it's the app's own calculation
   * (lib/net-vs-hodl.ts), not the hook's record, which over- or under-counts when swap leftovers sat idle; NaN
   * while that calculation is still loading.
   */
  netVsHodlUsd: number;
  /** The hook record's payouts and fees (raw), which the corrected net vs holding starts from. */
  hookOut: { amount0Out: bigint; amount1Out: bigint; fees0: bigint; fees1: bigint };
  leaderStats: {
    opened: number;
    closed: number;
    autoExits: number;
    followerJoins: number;
    netVsHodlUsd: number;
  };
};

export type OrderRow = {
  id: bigint;
  owner: Address;
  /** 1 open, 2 filled, 3 cancelled (OrderStatus). */
  status: number;
  version: number;
  syndicateId: bigint;
  key: PoolKey;
  /** The order's pool, priced (undefined only if the pool couldn't be read). */
  pool: PoolPricing | undefined;
  /** The escrowed token and amount. */
  token: TokenInfo | undefined;
  amount: bigint;
  amountUsd: number;
  feeBps: number;
  minSkinPct: number;
  minManagerUsd: number;
  minPoolLiquidity: bigint;
};

export type MarketState =
  | { status: "no-deployment"; chainId: number }
  | { status: "loading" }
  | { status: "error"; error: Error }
  | {
      status: "ready";
      deployment: Deployment;
      syndicates: SyndicateRow[];
      orders: OrderRow[];
      /** Every priced pool; the demo pool is always included. */
      pools: PoolPricing[];
      /** Closed Syndicates' net vs holding is still being worked out (lists sorted by it should wait). */
      recordsLoading: boolean;
      openOrders: number;
      totals: { openSyndicates: number; capitalUsd: number; managersUsd: number };
    };

/** USD price of the base token at a tick, so ranges read as "$2,280 to $2,740" whatever the token order. */
function basePriceAtTick(tick: number, pool: { token0: TokenInfo; token1: TokenInfo; usdPerToken0: number; usdPerToken1: number }, baseIs0: boolean) {
  const p = token0PriceInToken1(sqrtPriceAtTick(tick), pool.token0.decimals, pool.token1.decimals);
  return baseIs0 ? p * pool.usdPerToken1 : p > 0 ? pool.usdPerToken0 / p : 0;
}

const initializeEvent = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);

/** Every pool created with the Syndicate hook, from the PoolManager's Initialize events. */
function usePoolKeys(deployment: Deployment | undefined) {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  return useQuery({
    queryKey: ["syndicate-pools", chainId, deployment?.hook],
    enabled: Boolean(client && deployment),
    refetchInterval: 30_000,
    queryFn: async () => {
      if (!client || !deployment) return [];
      const logs = await eventLogs({
        chainId,
        contract: "PoolManager",
        name: "Initialize",
        scan: () =>
          scanLogs({
            key: `${chainId}:${deployment.poolManager}:Initialize`,
            chainId,
            fromBlock: deployment.fromBlock,
            latestBlock: () => client.getBlockNumber(),
            fetch: (fromBlock, toBlock) => client.getLogs({ address: deployment.poolManager, event: initializeEvent, fromBlock, toBlock }),
          }),
      });
      return logs
        .filter((l) => l.args.hooks?.toLowerCase() === deployment.hook.toLowerCase())
        .map(
          (l): PoolKey => ({
            currency0: l.args.currency0 as Address,
            currency1: l.args.currency1 as Address,
            fee: Number(l.args.fee),
            tickSpacing: Number(l.args.tickSpacing),
            hooks: deployment.hook,
          }),
        );
    },
  });
}

/** Reads every Syndicate, its manager's record and the open orders, and prices them in USD. */
export function useMarket(): MarketState {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const query = { enabled: Boolean(deployment), refetchInterval: REFRESH_MS };
  const poolKeys = usePoolKeys(deployment);

  // Stage 1: how many Syndicates and orders exist.
  const counts = useReadContracts({
    contracts: deployment
      ? [
          { address: deployment.router, abi: syndicateRouterAbi, functionName: "getNextSyndicateId", chainId },
          { address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "getNextOrderId", chainId },
        ]
      : [],
    query,
  });
  const nextSyndicateId = (counts.data?.[0]?.result as bigint | undefined) ?? 1n;
  const nextOrderId = (counts.data?.[1]?.result as bigint | undefined) ?? 1n;
  const syndicateIds = useMemo(
    () => Array.from({ length: Number(nextSyndicateId - 1n) }, (_, i) => BigInt(i + 1)),
    [nextSyndicateId],
  );
  const orderIds = useMemo(
    () => Array.from({ length: Number(nextOrderId - 1n) }, (_, i) => BigInt(i + 1)),
    [nextOrderId],
  );

  // Stage 2: each Syndicate's books, record and capacity; each order.
  const details = useReadContracts({
    contracts: deployment
      ? [
          ...syndicateIds.flatMap((id) => [
            { address: deployment.router, abi: syndicateRouterAbi, functionName: "getSyndicate", args: [id], chainId } as const,
            { address: deployment.hook, abi: syndicateHookAbi, functionName: "getSyndicateRecord", args: [id], chainId } as const,
            { address: deployment.router, abi: syndicateRouterAbi, functionName: "getCapacityShares", args: [id], chainId } as const,
          ]),
          ...orderIds.map(
            (id) => ({ address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "getOrder", args: [id], chainId }) as const,
          ),
        ]
      : [],
    query: { ...query, enabled: Boolean(deployment) && counts.isSuccess },
  });
  // wagmi never runs a read with an empty contract list (its data stays undefined), so a chain with no
  // Syndicates and no orders yet has nothing to wait for here.
  const noDetails = syndicateIds.length + orderIds.length === 0;
  const detailsData = noDetails ? (counts.isSuccess ? NO_RESULTS : undefined) : details.data;

  const parsed = useMemo(() => {
    // Wait for the pool list too (unless it failed), so the first ready state already has every pool.
    if (!detailsData || poolKeys.isPending) return undefined;
    const syndicates = syndicateIds.map((id, i) => ({
      id,
      data: detailsData[i * 3]?.result as SyndicateData | undefined,
      record: detailsData[i * 3 + 1]?.result as RecordData | undefined,
      capacityShares: (detailsData[i * 3 + 2]?.result as bigint | undefined) ?? 0n,
    }));
    const orders = detailsData.slice(syndicateIds.length * 3).map((r) => r.result as OrderData | undefined);
    const leaders = [...new Set(syndicates.flatMap((s) => (s.data ? [s.data.leader] : [])))];
    const keys = new Map<string, PoolKey>();
    // The demo pool (known from the deployment, so it's there even if the pool list can't load), every
    // Syndicate pool (so forms can offer them all), plus any pool a Syndicate or order uses.
    if (deployment) keys.set(poolIdOf(demoPoolKey(deployment)), demoPoolKey(deployment));
    for (const k of poolKeys.data ?? []) keys.set(poolIdOf(k), k);
    for (const s of syndicates) if (s.data) keys.set(poolIdOf(s.data.key), s.data.key);
    for (const o of orders) if (o) keys.set(poolIdOf(o.key), o.key);
    const currencies = [...new Set([...keys.values()].flatMap((k) => [k.currency0, k.currency1]))];
    return { syndicates, orders, leaders, keys: [...keys.entries()], currencies };
  }, [detailsData, syndicateIds, poolKeys.data, poolKeys.isPending, deployment]);

  // Stage 3: leaders' track records, pool prices and token metadata.
  const leaders = useMemo(() => parsed?.leaders ?? [], [parsed]);
  const poolEntries = useMemo(() => parsed?.keys ?? [], [parsed]);
  const currencies = useMemo(() => parsed?.currencies ?? [], [parsed]);
  const extras = useReadContracts({
    contracts: deployment
      ? [
          ...leaders.map(
            (leader) => ({ address: deployment.hook, abi: syndicateHookAbi, functionName: "getLeaderStats", args: [leader], chainId }) as const,
          ),
          ...poolEntries.map(
            ([poolId]) => ({ address: deployment.hook, abi: syndicateHookAbi, functionName: "peekSnapshot", args: [poolId], chainId }) as const,
          ),
          ...currencies.flatMap((address) => [
            { address, abi: erc20Abi, functionName: "symbol", chainId } as const,
            { address, abi: erc20Abi, functionName: "decimals", chainId } as const,
          ]),
        ]
      : [],
    query: { ...query, enabled: Boolean(deployment) && Boolean(parsed) },
  });
  const noExtras = leaders.length + poolEntries.length + currencies.length === 0;
  const extrasData = noExtras ? (parsed ? NO_RESULTS : undefined) : extras.data;

  const state = useMemo<MarketState>(() => {
    if (!deployment) return { status: "no-deployment", chainId };
    const error = counts.error ?? details.error ?? extras.error;
    if (error) return { status: "error", error };
    if (!parsed || !extrasData) return { status: "loading" };

    const statsByLeader = new Map<string, LeaderStatsData>();
    leaders.forEach((leader, i) => {
      const r = extrasData[i]?.result as LeaderStatsData | undefined;
      if (r) statsByLeader.set(leader.toLowerCase(), r);
    });
    const tokenInfo = new Map<string, TokenInfo>();
    const tokenBase = leaders.length + poolEntries.length;
    currencies.forEach((address, i) => {
      tokenInfo.set(address.toLowerCase(), {
        address,
        symbol: (extrasData[tokenBase + i * 2]?.result as string | undefined) ?? "?",
        decimals: (extrasData[tokenBase + i * 2 + 1]?.result as number | undefined) ?? 18,
      });
    });
    // Prices: mUSDC is $1; every other token's USD price follows through the pools (mWETH from mWETH/mUSDC,
    // then mUNI from mUNI/mWETH, …).
    const priced = poolEntries.flatMap(([poolId, key], i) => {
      const snap = extrasData[leaders.length + i]?.result as SnapshotData | undefined;
      const token0 = tokenInfo.get(key.currency0.toLowerCase());
      const token1 = tokenInfo.get(key.currency1.toLowerCase());
      if (!snap || !token0 || !token1) return [];
      return [{ poolId, key, snap, token0, token1, p: token0PriceInToken1(snap.sqrtPriceX96, token0.decimals, token1.decimals) }];
    });
    const usd = new Map<string, number>([[deployment.usdc.toLowerCase(), 1]]);
    for (let pass = 0; pass < priced.length; pass++) {
      for (const { token0, token1, p } of priced) {
        const a = token0.address.toLowerCase();
        const b = token1.address.toLowerCase();
        if (usd.has(a) && !usd.has(b) && p > 0) usd.set(b, usd.get(a)! / p);
        else if (usd.has(b) && !usd.has(a)) usd.set(a, p * usd.get(b)!);
      }
    }
    const quoteRank = (t: TokenInfo) =>
      t.address.toLowerCase() === deployment.usdc.toLowerCase() ? 2 : t.address.toLowerCase() === deployment.weth.toLowerCase() ? 1 : 0;
    const pools = new Map<string, PoolPricing>();
    for (const { poolId, key, snap, token0, token1 } of priced) {
      const usdPerToken0 = usd.get(token0.address.toLowerCase()) ?? 0;
      const usdPerToken1 = usd.get(token1.address.toLowerCase()) ?? 0;
      const baseIs0 = quoteRank(token1) >= quoteRank(token0);
      const baseToken = baseIs0 ? token0 : token1;
      const quoteToken = baseIs0 ? token1 : token0;
      const partial = { key, token0, token1, sqrtPriceX96: snap.sqrtPriceX96, tick: snap.tick, liquidity: snap.liquidity, usdPerToken0, usdPerToken1 };
      pools.set(poolId, {
        ...partial,
        baseToken,
        quoteToken,
        basePriceUsd: basePriceAtTick(snap.tick, partial, baseIs0),
        pairLabel: `${baseToken.symbol} / ${quoteToken.symbol}`,
      });
    }

    const rows: SyndicateRow[] = [];
    for (const s of parsed.syndicates) {
      if (!s.data || !s.record) continue;
      const pool = pools.get(poolIdOf(s.data.key));
      if (!pool) continue;
      const d = s.data;
      const { amount0, amount1 } = amountsForLiquidity(
        pool.sqrtPriceX96,
        sqrtPriceAtTick(d.tickLower),
        sqrtPriceAtTick(d.tickUpper),
        d.liquidity,
      );
      const total0 = amount0 + d.idle0;
      const total1 = amount1 + d.idle1;
      const sizeUsd =
        Number(formatUnits(total0, pool.token0.decimals)) * pool.usdPerToken0 +
        Number(formatUnits(total1, pool.token1.decimals)) * pool.usdPerToken1;
      const totalShares = d.totalShares > 0n ? d.totalShares : 1n;
      const perShareUsd = sizeUsd / Number(totalShares);
      const toUsd1 = (raw: bigint) => Number(formatUnits(raw, pool.token1.decimals)) * pool.usdPerToken1;
      const stats = statsByLeader.get(d.leader.toLowerCase());
      const baseIs0 = pool.baseToken.address.toLowerCase() === pool.key.currency0.toLowerCase();
      const lo = basePriceAtTick(d.tickLower, pool, baseIs0);
      const hi = basePriceAtTick(d.tickUpper, pool, baseIs0);
      const roomUsd = Number(s.capacityShares) * perShareUsd;
      rows.push({
        id: s.id,
        leader: d.leader,
        open: d.open,
        inRange: pool.tick >= d.tickLower && pool.tick < d.tickUpper,
        feeBps: d.publicTerms.cutBps,
        minJoinUsd: toUsd1(d.publicTerms.minJoinValue),
        managerPct: (Number(d.leaderShares) / Number(totalShares)) * 100,
        floorPct: (d.minSkinBps / BPS) * 100,
        sizeUsd,
        managerUsd: (sizeUsd * Number(d.leaderShares)) / Number(totalShares),
        roomUsd,
        roomPct: sizeUsd + roomUsd > 0 ? (roomUsd / (sizeUsd + roomUsd)) * 100 : 0,
        followerJoins: s.record.followerJoins,
        rangeLowUsd: Math.min(lo, hi),
        rangeHighUsd: Math.max(lo, hi),
        pool,
        tickLower: d.tickLower,
        tickUpper: d.tickUpper,
        totalShares: d.totalShares,
        leaderShares: d.leaderShares,
        liquidity: d.liquidity,
        idle0: d.idle0,
        idle1: d.idle1,
        feesUsd:
          Number(formatUnits(s.record.fees0, pool.token0.decimals)) * pool.usdPerToken0 +
          Number(formatUnits(s.record.fees1, pool.token1.decimals)) * pool.usdPerToken1,
        openedAt: Number(s.record.openedAt),
        closedAt: Number(s.record.closedAt),
        rebalanceCount: s.record.rebalanceCount,
        exitReason: s.record.exitReason,
        netVsHodlUsd: toUsd1(s.record.netVsHodl),
        hookOut: { amount0Out: s.record.amount0Out, amount1Out: s.record.amount1Out, fees0: s.record.fees0, fees1: s.record.fees1 },
        leaderStats: {
          opened: stats?.syndicatesOpened ?? 0,
          closed: stats?.syndicatesClosed ?? 0,
          autoExits: stats?.autoExits ?? 0,
          followerJoins: stats?.followerJoins ?? 0,
          netVsHodlUsd: stats ? toUsd1(stats.sumNetVsHodl) : 0,
        },
      });
    }

    const orderRows: OrderRow[] = [];
    parsed.orders.forEach((o, i) => {
      if (!o) return;
      const pool = pools.get(poolIdOf(o.key));
      const tokenAddress = o.deposit0 ? o.key.currency0 : o.key.currency1;
      const token = tokenInfo.get(tokenAddress.toLowerCase());
      const usdPerToken = pool ? (o.deposit0 ? pool.usdPerToken0 : pool.usdPerToken1) : 0;
      const usdPerToken1 = pool?.usdPerToken1 ?? 0;
      const decimals1 = pool?.token1.decimals ?? 18;
      orderRows.push({
        id: orderIds[i],
        owner: o.owner,
        status: o.status,
        version: o.version,
        syndicateId: o.syndicateId,
        key: o.key,
        pool,
        token,
        amount: o.amount,
        amountUsd: token ? Number(formatUnits(o.amount, token.decimals)) * usdPerToken : 0,
        feeBps: o.terms.cutBps,
        minSkinPct: (o.terms.minSkinBps / BPS) * 100,
        minManagerUsd: Number(formatUnits(o.terms.minManagerValue, decimals1)) * usdPerToken1,
        minPoolLiquidity: o.terms.minPoolLiquidity,
      });
    });

    const open = rows.filter((r) => r.open);
    return {
      status: "ready",
      deployment,
      syndicates: rows,
      orders: orderRows,
      pools: [...pools.values()],
      recordsLoading: false,
      openOrders: parsed.orders.filter((o) => o?.status === ORDER_STATUS_OPEN).length,
      totals: {
        openSyndicates: open.length,
        capitalUsd: open.reduce((sum, r) => sum + r.sizeUsd, 0),
        managersUsd: open.reduce((sum, r) => sum + r.managerUsd, 0),
      },
    };
  }, [deployment, chainId, counts.error, details.error, extras.error, extrasData, parsed, leaders, poolEntries, currencies, orderIds]);

  // When a new Syndicate or order appears, the reads for it start from scratch and the state would drop back to
  // "loading" for a moment: pages would flash their skeletons and unmount forms (and a running transaction
  // dialog with them). Keep showing the last complete state for this chain until the new one is ready.
  const [lastReady, setLastReady] = useState<{ chainId: number; state: MarketState } | null>(null);
  if (state.status === "ready" && (lastReady?.state !== state || lastReady.chainId !== chainId)) setLastReady({ chainId, state });
  const base = state.status === "loading" && lastReady?.chainId === chainId ? lastReady.state : state;

  // Net vs holding: the app's own calculation for closed Syndicates, in place of the hook's record (see
  // lib/net-vs-hodl.ts for why). A manager's total is the sum over their closed Syndicates.
  const closedRows = useMemo<ClosedSyndicate[]>(
    () => (base.status === "ready" ? base.syndicates.filter((r) => !r.open).map((r) => ({ id: r.id, key: r.pool.key, hookOut: r.hookOut })) : []),
    [base],
  );
  const records = useNetVsHodl(closedRows);
  const corrected = records.data;
  const recordsLoading = closedRows.length > 0 && records.isPending;
  return useMemo<MarketState>(() => {
    if (base.status !== "ready") return base;
    const usd = new Map<bigint, number>();
    for (const r of base.syndicates) {
      if (r.open) continue;
      const raw = corrected?.get(r.id);
      usd.set(r.id, raw === undefined ? Number.NaN : Number(formatUnits(raw, r.pool.token1.decimals)) * r.pool.usdPerToken1);
    }
    const byLeader = new Map<string, number>();
    for (const r of base.syndicates) {
      if (r.open) continue;
      const k = r.leader.toLowerCase();
      byLeader.set(k, (byLeader.get(k) ?? 0) + (usd.get(r.id) ?? Number.NaN));
    }
    return {
      ...base,
      recordsLoading,
      syndicates: base.syndicates.map((r) => ({
        ...r,
        netVsHodlUsd: r.open ? 0 : (usd.get(r.id) ?? Number.NaN),
        leaderStats: { ...r.leaderStats, netVsHodlUsd: byLeader.get(r.leader.toLowerCase()) ?? 0 },
      })),
    };
  }, [base, corrected, recordsLoading]);
}

/** One Syndicate from the market data, by id. */
export function useSyndicate(id: bigint | undefined) {
  const market = useMarket();
  const row = market.status === "ready" && id !== undefined ? market.syndicates.find((r) => r.id === id) : undefined;
  return { market, row };
}
