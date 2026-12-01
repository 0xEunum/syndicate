"use client";

import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Address } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { getDeployment } from "@/config/deployments";
import { eventLogs } from "@/lib/indexer";
import { scanLogs } from "@/lib/logs";
import { syndicateRouterAbi } from "@/generated/contracts";

/**
 * Current followers of every Syndicate, rebuilt from the router's Joined and Left events: everyone who joined
 * (other than the manager, whose top-ups also emit Joined) and still holds shares. One source for every screen,
 * so Explore, the Syndicate page and the Desk always agree. An indexer replaces this at scale.
 */
export function useFollowers(leaders: Map<bigint, Address>) {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const deployment = getDeployment(chainId);
  const key = [...leaders.entries()].map(([id, a]) => `${id}:${a}`).join(",");

  return useQuery({
    queryKey: ["followers", chainId, key],
    enabled: Boolean(client && deployment && leaders.size > 0),
    refetchInterval: 4_000,
    queryFn: async () => {
      if (!client || !deployment) throw new Error("not ready");
      const common = { chainId, fromBlock: deployment.fromBlock, latestBlock: () => client.getBlockNumber() };
      const [joined, left] = await Promise.all([
        eventLogs({
          chainId,
          contract: "SyndicateRouter",
          name: "Joined",
          scan: () =>
            scanLogs({
              ...common,
              key: `${chainId}:${deployment.router}:Joined`,
              fetch: (fromBlock, toBlock) =>
                client.getLogs({ address: deployment.router, event: getAbiItem({ abi: syndicateRouterAbi, name: "Joined" }), fromBlock, toBlock }),
            }),
        }),
        eventLogs({
          chainId,
          contract: "SyndicateRouter",
          name: "Left",
          scan: () =>
            scanLogs({
              ...common,
              key: `${chainId}:${deployment.router}:Left`,
              fetch: (fromBlock, toBlock) =>
                client.getLogs({ address: deployment.router, event: getAbiItem({ abi: syndicateRouterAbi, name: "Left" }), fromBlock, toBlock }),
            }),
        }),
      ]);
      // syndicateId → follower → net shares
      const net = new Map<bigint, Map<Address, bigint>>();
      const add = (id: bigint | undefined, user: Address | undefined, delta: bigint) => {
        if (id === undefined || !user) return;
        if (leaders.get(id)?.toLowerCase() === user.toLowerCase()) return;
        const m = net.get(id) ?? new Map<Address, bigint>();
        const k = user.toLowerCase() as Address;
        m.set(k, (m.get(k) ?? 0n) + delta);
        net.set(id, m);
      };
      for (const l of joined) add(l.args.syndicateId, l.args.user, l.args.shares ?? 0n);
      for (const l of left) add(l.args.syndicateId, l.args.user, -(l.args.shares ?? 0n));

      const followers = new Map<bigint, Address[]>();
      for (const [id, m] of net) followers.set(id, [...m.entries()].filter(([, s]) => s > 0n).map(([a]) => a));
      return followers;
    },
  });
}
