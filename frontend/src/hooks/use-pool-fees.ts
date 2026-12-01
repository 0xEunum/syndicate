"use client";

import { useQuery } from "@tanstack/react-query";
import { formatUnits, pad, toHex } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { getDeployment } from "@/config/deployments";
import type { SyndicateRow } from "@/hooks/use-market";
import { extsloadAbi, uncollectedFeeSlots, uncollectedFees } from "@/lib/liquidity";
import { poolIdOf } from "@/lib/uniswap";

export type PoolFees = { fees0: bigint; fees1: bigint; usd: number };

/**
 * Fees each open Syndicate has earned that are still inside its Uniswap position. They reach the Syndicate's
 * books only when something collects them (a join, leave, add, rebalance, close, or `collectFees`), so the app
 * shows them as "waiting in the pool" and collects them first when you collect.
 *
 * Read straight from the PoolManager's storage (extsload, on every chain): the position is owned by the router,
 * with the Syndicate id as its salt.
 */
export function usePoolFees(rows: SyndicateRow[]) {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const deployment = getDeployment(chainId);
  const open = rows.filter((r) => r.open && r.liquidity > 0n);
  const key = open.map((r) => `${r.id}:${r.tickLower}:${r.tickUpper}`).join(",");

  return useQuery({
    queryKey: ["pool-fees", chainId, key],
    enabled: Boolean(client && deployment && open.length),
    refetchInterval: 8_000,
    queryFn: async () => {
      const map = new Map<bigint, PoolFees>();
      if (!client || !deployment) return map;
      const reads = open.map(
        (r) =>
          ({
            address: deployment.poolManager,
            abi: extsloadAbi,
            functionName: "extsload",
            args: [uncollectedFeeSlots(poolIdOf(r.pool.key), deployment.router, r.tickLower, r.tickUpper, pad(toHex(r.id), { size: 32 }))],
          }) as const,
      );
      // One Multicall3 round trip where the chain has it (the testnets); one read each on local Anvil, which doesn't.
      const results = client.chain?.contracts?.multicall3
        ? await client.multicall({ allowFailure: false, contracts: reads })
        : await Promise.all(reads.map((read) => client.readContract(read)));
      open.forEach((r, i) => {
        const { fees0, fees1 } = uncollectedFees(results[i], r.tickLower, r.tickUpper);
        const usd =
          Number(formatUnits(fees0, r.pool.token0.decimals)) * r.pool.usdPerToken0 +
          Number(formatUnits(fees1, r.pool.token1.decimals)) * r.pool.usdPerToken1;
        map.set(r.id, { fees0, fees1, usd });
      });
      return map;
    },
  });
}
