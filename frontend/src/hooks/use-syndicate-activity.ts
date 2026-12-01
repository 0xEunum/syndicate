"use client";

import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Address } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { getDeployment } from "@/config/deployments";
import { eventLogs } from "@/lib/indexer";
import { scanLogs } from "@/lib/logs";
import { syndicateOrderBookAbi, syndicateRouterAbi } from "@/generated/contracts";

export type ActivityItem =
  | { kind: "opened"; block: bigint; time: number; viaOrder?: bigint }
  | { kind: "joined"; block: bigint; time: number; user: Address; shares: bigint; cutBps: number }
  | { kind: "left"; block: bigint; time: number; user: Address; shares: bigint }
  | { kind: "rebalanced"; block: bigint; time: number; tickLower: number; tickUpper: number }
  | { kind: "fees"; block: bigint; time: number; fees0: bigint; fees1: bigint }
  | { kind: "closed"; block: bigint; time: number; autoExit: boolean };

export type FollowerSummary = { address: Address; shares: bigint; cutBps: number };

const CLOSE_AUTO_EXIT = 9; // SyndicateTypes.Action.CLOSE_AUTO_EXIT

/** Block timestamps already looked up ("chainId:block" → seconds). */
const blockTimes = new Map<string, number>();

/**
 * A Syndicate's history from the router's events, plus its current followers (addresses that joined and still
 * hold shares). Nothing on-chain lists followers, so events are the source; an indexer replaces this later.
 */
export function useSyndicateActivity(id: bigint | undefined, leader: Address | undefined) {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const deployment = getDeployment(chainId);

  return useQuery({
    queryKey: ["syndicate-activity", chainId, id?.toString()],
    enabled: Boolean(client && deployment && id !== undefined && leader),
    refetchInterval: 6_000,
    queryFn: async () => {
      if (!client || !deployment || id === undefined || !leader) throw new Error("not ready");
      const scan = <T,>(
        name: string,
        fetch: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
        contract: "SyndicateRouter" | "SyndicateOrderBook" = "SyndicateRouter",
      ) =>
        eventLogs({
          chainId,
          contract,
          name,
          syndicateId: id,
          scan: () =>
            scanLogs({ key: `${chainId}:${id}:${name}`, chainId, fromBlock: deployment.fromBlock, latestBlock: () => client.getBlockNumber(), fetch }),
        });
      const router = { address: deployment.router, args: { syndicateId: id } } as const;
      const [opened, joined, left, rebalanced, fees, closed, filled] = await Promise.all([
        scan("SyndicateOpened", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "SyndicateOpened" }) }),
        ),
        scan("Joined", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "Joined" }) }),
        ),
        scan("Left", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "Left" }) }),
        ),
        scan("Rebalanced", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "Rebalanced" }) }),
        ),
        scan("FeesDistributed", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "FeesDistributed" }) }),
        ),
        scan("SyndicateClosed", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "SyndicateClosed" }) }),
        ),
        scan("OrderFilled", (fromBlock, toBlock) =>
          client.getLogs({
            address: deployment.orderBook,
            fromBlock,
            toBlock,
            event: getAbiItem({ abi: syndicateOrderBookAbi, name: "OrderFilled" }),
            args: { syndicateId: id },
          }),
          "SyndicateOrderBook",
        ),
      ]);

      // Event times: indexed events carry their block's timestamp; RPC logs (local Anvil) need one getBlock per
      // block, cached across refreshes since a block's time never changes.
      const all = [...opened, ...joined, ...left, ...rebalanced, ...fees, ...closed] as { blockNumber: bigint; timestamp?: bigint }[];
      const times = new Map<bigint, number>();
      for (const l of all) if (typeof l.timestamp === "bigint") times.set(l.blockNumber, Number(l.timestamp));
      const missing = [...new Set(all.map((l) => l.blockNumber))].filter((b) => !times.has(b));
      await Promise.all(
        missing.map(async (b) => {
          const known = blockTimes.get(`${chainId}:${b}`);
          const time = known ?? Number((await client.getBlock({ blockNumber: b })).timestamp);
          blockTimes.set(`${chainId}:${b}`, time);
          times.set(b, time);
        }),
      );
      const t = (b: bigint) => times.get(b) ?? 0;
      const viaOrder = filled[0]?.args.orderId;

      const items: ActivityItem[] = [
        ...opened.map((l) => ({ kind: "opened" as const, block: l.blockNumber, time: t(l.blockNumber), viaOrder })),
        // The manager's own top-ups also emit Joined; only followers count as joins here.
        ...joined
          .filter((l) => l.args.user && l.args.user.toLowerCase() !== leader.toLowerCase())
          .map((l) => ({
            kind: "joined" as const,
            block: l.blockNumber,
            time: t(l.blockNumber),
            user: l.args.user as Address,
            shares: l.args.shares ?? 0n,
            cutBps: l.args.cutBps ?? 0,
          })),
        ...left
          .filter((l) => l.args.user && l.args.user.toLowerCase() !== leader.toLowerCase())
          .map((l) => ({ kind: "left" as const, block: l.blockNumber, time: t(l.blockNumber), user: l.args.user as Address, shares: l.args.shares ?? 0n })),
        ...rebalanced.map((l) => ({
          kind: "rebalanced" as const,
          block: l.blockNumber,
          time: t(l.blockNumber),
          tickLower: l.args.tickLower ?? 0,
          tickUpper: l.args.tickUpper ?? 0,
        })),
        ...fees.map((l) => ({ kind: "fees" as const, block: l.blockNumber, time: t(l.blockNumber), fees0: l.args.fees0 ?? 0n, fees1: l.args.fees1 ?? 0n })),
        ...closed.map((l) => ({ kind: "closed" as const, block: l.blockNumber, time: t(l.blockNumber), autoExit: l.args.reason === CLOSE_AUTO_EXIT })),
      ].sort((a, b) => (a.block === b.block ? 0 : a.block > b.block ? -1 : 1));

      // Current followers: everyone who joined, minus those who've fully left (net shares from the events).
      const net = new Map<string, { address: Address; shares: bigint; cutBps: number }>();
      for (const item of [...items].reverse()) {
        if (item.kind === "joined") {
          const prev = net.get(item.user.toLowerCase());
          net.set(item.user.toLowerCase(), {
            address: item.user,
            shares: (prev?.shares ?? 0n) + item.shares,
            cutBps: prev?.cutBps ?? item.cutBps,
          });
        } else if (item.kind === "left") {
          const prev = net.get(item.user.toLowerCase());
          if (prev) prev.shares -= item.shares;
        }
      }
      const followers: FollowerSummary[] = [...net.values()].filter((f) => f.shares > 0n);

      return { items, followers };
    },
  });
}
