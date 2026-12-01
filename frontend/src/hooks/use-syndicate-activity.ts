"use client";

import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Address, type Hex } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { getDeployment } from "@/config/deployments";
import { eventLogs } from "@/lib/indexer";
import { scanLogs } from "@/lib/logs";
import { syndicateOrderBookAbi, syndicateRouterAbi } from "@/generated/contracts";

/** Fees collected from the pool (and split) in the same transaction as the row's action. */
export type CollectedFees = { fees0: bigint; fees1: bigint };

type Base = { block: bigint; logIndex: number; time: number; tx: Hex; fees?: CollectedFees };

/**
 * One row of a Syndicate's history. Every change to the position collects the fees waiting in the pool first
 * (FeesDistributed in the same transaction); those are folded into the action's row as `fees`, so "fees" rows are
 * only standalone collections.
 */
export type ActivityItem = Base &
  (
    | { kind: "opened"; viaOrder?: bigint }
    | { kind: "joined"; user: Address; shares: bigint; cutBps: number }
    | { kind: "left"; user: Address; shares: bigint }
    | { kind: "manager-added"; shares: bigint }
    | { kind: "manager-withdrew"; shares: bigint }
    | { kind: "rebalanced"; tickLower: number; tickUpper: number }
    | { kind: "terms"; cutBps: number; minJoinValue: bigint }
    | { kind: "fees"; fees0: bigint; fees1: bigint }
    | { kind: "closed"; autoExit: boolean }
  );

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
      const [opened, joined, left, rebalanced, fees, closed, filled, terms] = await Promise.all([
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
        scan("PublicTermsUpdated", (fromBlock, toBlock) =>
          client.getLogs({ ...router, fromBlock, toBlock, event: getAbiItem({ abi: syndicateRouterAbi, name: "PublicTermsUpdated" }) }),
        ),
      ]);

      // Event times: indexed events carry their block's timestamp; RPC logs (local Anvil) need one getBlock per
      // block, cached across refreshes since a block's time never changes.
      const all = [...opened, ...joined, ...left, ...rebalanced, ...fees, ...closed, ...terms] as { blockNumber: bigint; timestamp?: bigint }[];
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

      const isLeader = (user: Address | undefined) => Boolean(user && user.toLowerCase() === leader.toLowerCase());
      type Log = { blockNumber: bigint; logIndex: number | null; transactionHash: Hex | null };
      const base = (l: Log): Base => ({ block: l.blockNumber, logIndex: l.logIndex ?? 0, time: t(l.blockNumber), tx: (l.transactionHash ?? "0x") as Hex });
      const openTxs = new Set(opened.map((l) => l.transactionHash));

      const actions: ActivityItem[] = [
        ...opened.map((l) => ({ ...base(l), kind: "opened" as const, viaOrder })),
        // The manager's own top-ups and withdrawals also emit Joined and Left: shown as the manager's rows.
        ...joined.map((l) =>
          isLeader(l.args.user)
            ? { ...base(l), kind: "manager-added" as const, shares: l.args.shares ?? 0n }
            : { ...base(l), kind: "joined" as const, user: l.args.user as Address, shares: l.args.shares ?? 0n, cutBps: l.args.cutBps ?? 0 },
        ),
        ...left.map((l) =>
          isLeader(l.args.user)
            ? { ...base(l), kind: "manager-withdrew" as const, shares: l.args.shares ?? 0n }
            : { ...base(l), kind: "left" as const, user: l.args.user as Address, shares: l.args.shares ?? 0n },
        ),
        ...rebalanced.map((l) => ({ ...base(l), kind: "rebalanced" as const, tickLower: l.args.tickLower ?? 0, tickUpper: l.args.tickUpper ?? 0 })),
        // Opening also sets the first terms: only later changes are news.
        ...terms
          .filter((l) => !openTxs.has(l.transactionHash))
          .map((l) => ({ ...base(l), kind: "terms" as const, cutBps: l.args.cutBps ?? 0, minJoinValue: l.args.minJoinValue ?? 0n })),
        ...closed.map((l) => ({ ...base(l), kind: "closed" as const, autoExit: l.args.reason === CLOSE_AUTO_EXIT })),
      ];

      // Fold each fee collection into the action that triggered it: the router collects first, then acts, so it's
      // the next action in the same transaction (or, failing that, the one just before). A collection on its own
      // (collectFees) keeps its own row.
      const claimed = new Set<ActivityItem>();
      const standalone: ActivityItem[] = [];
      for (const l of fees) {
        const f = { fees0: l.args.fees0 ?? 0n, fees1: l.args.fees1 ?? 0n };
        const at = l.logIndex ?? 0;
        const sameTx = actions.filter((a) => a.tx === l.transactionHash && !claimed.has(a));
        const after = sameTx.filter((a) => a.logIndex > at).sort((x, y) => x.logIndex - y.logIndex)[0];
        const before = sameTx.filter((a) => a.logIndex < at).sort((x, y) => y.logIndex - x.logIndex)[0];
        const target = after ?? before;
        if (target) {
          target.fees = f;
          claimed.add(target);
        } else {
          standalone.push({ ...base(l), kind: "fees" as const, ...f });
        }
      }

      // Newest first; within a transaction, in event order reversed (so it reads top-down like the rest).
      const items: ActivityItem[] = [...actions, ...standalone].sort((a, b) =>
        a.block === b.block ? b.logIndex - a.logIndex : a.block > b.block ? -1 : 1,
      );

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
