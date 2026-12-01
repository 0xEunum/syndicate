"use client";

import { useMemo } from "react";
import { formatUnits } from "viem";
import { useAccount, useReadContracts } from "wagmi";

import { hydratedAddress, useHydrated } from "@/hooks/use-hydrated";
import { syndicateRouterAbi } from "@/generated/contracts";
import { DUST_USD } from "@/lib/format";
import { usePoolFees } from "@/hooks/use-pool-fees";
import { useMarket, type OrderRow, type SyndicateRow, type TokenInfo } from "@/hooks/use-market";
import { amountsForLiquidity, sqrtPriceAtTick } from "@/lib/uniswap";

export type TokenAmount = { token: TokenInfo; raw: bigint; usd: number };

export type Position = {
  row: SyndicateRow;
  shares: bigint;
  cutBps: number;
  sharePct: number;
  /** Open Syndicates: the stake's current value. Closed: the payout waiting. */
  valueUsd: number;
  /** What `leave` would return for the whole stake: principal (open) or payout (closed). */
  principal: [TokenAmount, TokenAmount];
  /** Net fees waiting (after the manager's fee), collectable with settleFor without leaving. */
  fees: [TokenAmount, TokenAmount];
  /** All net fees: collected ones (`fees`) plus this stake's net share of those still in the pool. */
  feesUsd: number;
  /** This stake's net share of fees still inside the Uniswap position (in `feesUsd`; not in `fees` yet). */
  fromPoolUsd: number;
  /** The whole Syndicate's fees still in the pool: collecting pulls them out first when worth it. */
  poolWaitingUsd: number;
};

export type Claimable = TokenAmount;

function amount(token: TokenInfo, raw: bigint, usdPerToken: number): TokenAmount {
  return { token, raw, usd: Number(formatUnits(raw, token.decimals)) * usdPerToken };
}

/** A stable empty result, for reads wagmi skips because they have no contracts. */
const NO_RESULTS: never[] = [];

/** The connected wallet's Syndicate stakes, fees, claimable balances and orders. */
export function usePortfolio() {
  const market = useMarket();
  const { address: connected } = useAccount();
  const account = hydratedAddress(useHydrated(), connected);
  const ready = market.status === "ready";
  const syndicates = useMemo(() => (market.status === "ready" ? market.syndicates : []), [market]);
  const router = market.status === "ready" ? market.deployment.router : undefined;

  const currencies = useMemo(() => {
    const map = new Map<string, TokenInfo>();
    for (const r of syndicates) {
      map.set(r.pool.token0.address.toLowerCase(), r.pool.token0);
      map.set(r.pool.token1.address.toLowerCase(), r.pool.token1);
    }
    return [...map.values()];
  }, [syndicates]);

  const reads = useReadContracts({
    contracts:
      account && router
        ? [
            ...syndicates.flatMap((r) => [
              { address: router, abi: syndicateRouterAbi, functionName: "getFollower", args: [r.id, account] } as const,
              { address: router, abi: syndicateRouterAbi, functionName: "getFollowerOwed", args: [r.id, account] } as const,
            ]),
            ...currencies.map(
              (t) => ({ address: router, abi: syndicateRouterAbi, functionName: "getClaimable", args: [account, t.address] }) as const,
            ),
          ]
        : [],
    query: { enabled: Boolean(account && router && ready), refetchInterval: 4_000 },
  });
  // wagmi never runs an empty read, so with no Syndicates yet there's nothing to wait for.
  const data = syndicates.length === 0 ? NO_RESULTS : reads.data;

  const poolFees = usePoolFees(syndicates).data;

  return useMemo(() => {
    if (market.status !== "ready" || !account) return { market, account, positions: [], claimables: [], orders: [] as OrderRow[], loading: !account ? false : true };
    if (!data) return { market, account, positions: [], claimables: [], orders: [] as OrderRow[], loading: true };

    const positions: Position[] = [];
    syndicates.forEach((row, i) => {
      const f = data[i * 2]?.result as { shares: bigint; cutBps: number } | undefined;
      const owed = data[i * 2 + 1]?.result as readonly [bigint, bigint] | undefined;
      if (!f || f.shares === 0n) return;
      const { pool } = row;
      const owed0 = owed?.[0] ?? 0n;
      const owed1 = owed?.[1] ?? 0n;
      let principal0 = 0n;
      let principal1 = 0n;
      let fees0 = owed0;
      let fees1 = owed1;
      if (row.open && row.totalShares > 0n) {
        // Their slice of the position at today's price, plus their slice of the idle dust.
        const liquidity = (row.liquidity * f.shares) / row.totalShares;
        const a = amountsForLiquidity(pool.sqrtPriceX96, sqrtPriceAtTick(row.tickLower), sqrtPriceAtTick(row.tickUpper), liquidity);
        principal0 = a.amount0 + (row.idle0 * f.shares) / row.totalShares;
        principal1 = a.amount1 + (row.idle1 * f.shares) / row.totalShares;
      } else if (!row.open) {
        // Closed: getFollowerOwed already includes the payout; there are no separate fees to collect.
        principal0 = owed0;
        principal1 = owed1;
        fees0 = 0n;
        fees1 = 0n;
      }
      const p: [TokenAmount, TokenAmount] = [amount(pool.token0, principal0, pool.usdPerToken0), amount(pool.token1, principal1, pool.usdPerToken1)];
      const fees: [TokenAmount, TokenAmount] = [amount(pool.token0, fees0, pool.usdPerToken0), amount(pool.token1, fees1, pool.usdPerToken1)];
      const sharePct = row.totalShares > 0n ? (Number(f.shares) / Number(row.totalShares)) * 100 : 0;
      const poolWaitingUsd = row.open ? (poolFees?.get(row.id)?.usd ?? 0) : 0;
      const fromPoolUsd = poolWaitingUsd * (sharePct / 100) * (1 - f.cutBps / 10_000);
      positions.push({
        row,
        shares: f.shares,
        cutBps: f.cutBps,
        sharePct,
        valueUsd: p[0].usd + p[1].usd,
        principal: p,
        fees,
        feesUsd: fees[0].usd + fees[1].usd + fromPoolUsd,
        fromPoolUsd,
        poolWaitingUsd,
      });
    });

    const base = syndicates.length * 2;
    const usdOf = (t: TokenInfo) => {
      const r = syndicates.find((s) => s.pool.token0.address === t.address || s.pool.token1.address === t.address);
      if (!r) return 0;
      return r.pool.token0.address === t.address ? r.pool.usdPerToken0 : r.pool.usdPerToken1;
    };
    const claimables: Claimable[] = currencies
      .map((t, i) => amount(t, (data[base + i]?.result as bigint | undefined) ?? 0n, usdOf(t)))
      // Dust (under a cent, at a known price) isn't worth a transaction: no "Claim all $0.00".
      .filter((c) => c.raw > 0n && !(c.usd > 0 && c.usd < DUST_USD));

    const orders = market.orders.filter((o) => o.owner.toLowerCase() === account.toLowerCase() && o.status === 1);
    return { market, account, positions, claimables, orders, loading: false };
  }, [market, account, data, syndicates, currencies, poolFees]);
}

