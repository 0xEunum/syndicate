"use client";

import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Hash } from "viem";
import { useChainId, usePublicClient } from "wagmi";
import { foundry } from "wagmi/chains";

import { getDeployment } from "@/config/deployments";
import { syndicateOrderBookAbi, syndicateRouterAbi } from "@/generated/contracts";
import { eventLogs } from "@/lib/indexer";
import { scanLogs } from "@/lib/logs";
import { netVsHodlRaw, type NetVsHodlClient } from "@/lib/net-vs-hodl";
import { poolIdOf, type PoolKey } from "@/lib/uniswap";

/** What the calculation needs from each closed Syndicate's row. */
export type ClosedSyndicate = {
  id: bigint;
  key: PoolKey;
  hookOut: { amount0Out: bigint; amount1Out: bigint; fees0: bigint; fees1: bigint };
};

type Log = { blockNumber: bigint; logIndex: number; transactionHash: Hash; args: Record<string, unknown> };

/**
 * Results already worked out, kept in the browser: a closed Syndicate never changes, so after the first visit its
 * result loads instantly. Keyed by chain, router and Syndicate id. Storage can be unavailable (private windows),
 * so every access is guarded and the app simply recalculates.
 */
const STORE_KEY = "syndicate:net-vs-hodl:v1";
function stored(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
function store(entries: Record<string, string>) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...stored(), ...entries }));
  } catch {
    // Not stored: it's recalculated next time.
  }
}

/**
 * Each closed Syndicate's result vs holding, in raw token1 units, worked out from what actually moved
 * (lib/net-vs-hodl.ts). A closed Syndicate never changes, so each result is computed once and kept.
 */
export function useNetVsHodl(closed: ClosedSyndicate[]) {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const deployment = getDeployment(chainId);
  const ids = closed.map((c) => c.id.toString()).join(",");

  return useQuery({
    queryKey: ["net-vs-hodl", chainId, ids],
    enabled: Boolean(client && deployment && closed.length),
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () => {
      const result = new Map<bigint, bigint>();
      if (!client || !deployment) return result;
      const latestBlock = () => client.getBlockNumber();

      const events = (contract: "SyndicateRouter" | "SyndicateOrderBook", name: string, id: bigint) =>
        eventLogs<Log>({
          chainId,
          contract,
          name,
          syndicateId: id,
          scan: () =>
            scanLogs({
              key: `${chainId}:nvh:${contract}:${name}:${id}`,
              chainId,
              fromBlock: deployment.fromBlock,
              latestBlock,
              fetch: (fromBlock, toBlock) =>
                client.getLogs({
                  address: contract === "SyndicateRouter" ? deployment.router : deployment.orderBook,
                  event:
                    contract === "SyndicateRouter"
                      ? getAbiItem({ abi: syndicateRouterAbi, name: name as "Joined" })
                      : getAbiItem({ abi: syndicateOrderBookAbi, name: "OrderFilled" }),
                  args: { syndicateId: id },
                  fromBlock,
                  toBlock,
                }) as unknown as Promise<Log[]>,
            }),
        });

      const keyOf = (id: bigint) => `${chainId}:${deployment.router.toLowerCase()}:${id}`;
      // Not on local Anvil: a fresh chain reuses the same addresses and ids, so a stored result could be stale.
      const persist = chainId !== foundry.id;
      const cache = persist ? stored() : {};
      const fresh: Record<string, string> = {};
      // Every Syndicate at once; ones already worked out come from the browser's store.
      await Promise.all(
        closed.map(async (s) => {
          const known = cache[keyOf(s.id)];
          if (known !== undefined) {
            result.set(s.id, BigInt(known));
            return;
          }
          try {
            const [opened, joined, left, closes, filled] = await Promise.all([
              events("SyndicateRouter", "SyndicateOpened", s.id),
              events("SyndicateRouter", "Joined", s.id),
              events("SyndicateRouter", "Left", s.id),
              events("SyndicateRouter", "SyndicateClosed", s.id),
              events("SyndicateOrderBook", "OrderFilled", s.id),
            ]);
            const close = closes[0];
            if (!close) return;
            // Leaves after the close collect from the closing payout, which the close already counts.
            const before = (e: Log) =>
              e.blockNumber < close.blockNumber || (e.blockNumber === close.blockNumber && e.logIndex < close.logIndex);
            const { net } = await netVsHodlRaw(client as unknown as NetVsHodlClient, {
              syndicateId: s.id,
              poolId: poolIdOf(s.key),
              token0: s.key.currency0,
              token1: s.key.currency1,
              router: deployment.router,
              poolManager: deployment.poolManager,
              record: s.hookOut,
              depositTxs: [...opened, ...joined, ...filled].map((e) => e.transactionHash),
              leavesBeforeClose: left.filter(before).map((e) => ({ ...e, shares: e.args.shares as bigint })),
              close,
            });
            result.set(s.id, net);
            fresh[keyOf(s.id)] = net.toString();
          } catch {
            // Leave it out: the app shows "—" rather than a wrong number.
          }
        }),
      );
      if (persist && Object.keys(fresh).length) store(fresh);
      return result;
    },
  });
}
