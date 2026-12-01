"use client";

import { InboxIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatUnits } from "viem";
import { useAccount } from "wagmi";

import { ClickableRow } from "@/components/clickable-row";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Paged } from "@/components/show-more";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMarket, type OrderRow, type PoolPricing } from "@/hooks/use-market";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { formatBps, formatToken, formatUsd, shortAddress } from "@/lib/format";

type Sort = "newest" | "fee" | "size";

/** Pool depth term in words: the contract stores Uniswap active liquidity, shown relative to today. */
export function depthLabel(order: OrderRow) {
  if (order.minPoolLiquidity === 0n) return "Any";
  const pool = order.pool;
  if (!pool || pool.liquidity === 0n) return "Set";
  const ratio = Number(order.minPoolLiquidity) / Number(pool.liquidity);
  return ratio <= 1.05 ? "Today's depth" : `${ratio.toFixed(1)}× today`;
}

export function OrdersView() {
  const market = useMarket();
  const { address } = useAccount();
  const [sort, setSort] = useState<Sort>("newest");
  const [canFill, setCanFill] = useState(false);
  const pools = useMemo(() => (market.status === "ready" ? market.pools : []), [market]);
  // Every token across the pools, so "I can fill" checks each order against its own pool's two tokens.
  const tokens = useMemo(() => {
    const m = new Map<string, PoolPricing["token0"]>();
    for (const p of pools) {
      m.set(p.token0.address.toLowerCase(), p.token0);
      m.set(p.token1.address.toLowerCase(), p.token1);
    }
    return [...m.values()];
  }, [pools]);
  const wallet = useWalletTokens(tokens, market.status === "ready" ? market.deployment.orderBook : undefined);
  const usdByToken = new Map(
    wallet.map((w) => {
      const p = pools.find((x) => x.token0.address === w.token.address || x.token1.address === w.token.address);
      const price = p ? (p.token0.address === w.token.address ? p.usdPerToken0 : p.usdPerToken1) : 0;
      return [w.token.address.toLowerCase(), Number(formatUnits(w.balance, w.token.decimals)) * price] as const;
    }),
  );
  const walletUsdIn = (pool: PoolPricing | undefined) =>
    pool ? (usdByToken.get(pool.token0.address.toLowerCase()) ?? 0) + (usdByToken.get(pool.token1.address.toLowerCase()) ?? 0) : 0;
  const walletKey = [...usdByToken.values()].map((v) => Math.round(v)).join(",");

  const open = useMemo(() => {
    if (market.status !== "ready") return [];
    let rows = market.orders.filter((o) => o.status === 1);
    if (canFill && address) rows = rows.filter((o) => o.minManagerUsd <= walletUsdIn(o.pool) && o.owner.toLowerCase() !== address.toLowerCase());
    const sorted = [...rows];
    if (sort === "fee") sorted.sort((a, b) => b.feeBps - a.feeBps);
    else if (sort === "size") sorted.sort((a, b) => b.amountUsd - a.amountUsd);
    else sorted.sort((a, b) => (a.id > b.id ? -1 : 1));
    return sorted;
    // walletKey changes whenever a balance does; walletUsdIn reads the same balances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market, sort, canFill, address, walletKey]);

  const all = market.status === "ready" ? market.orders : [];
  const openAll = all.filter((o) => o.status === 1);
  const stats = [
    ["Open orders", String(openAll.length)],
    ["Waiting for a manager", formatUsd(openAll.reduce((s, o) => s + o.amountUsd, 0))],
    ["Average fee offered", openAll.length ? formatBps(openAll.reduce((s, o) => s + o.feeBps, 0) / openAll.length) : "—"],
    ["Filled so far", String(all.filter((o) => o.status === 2).length)],
  ];

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-10 sm:py-10">
      <section className="flex flex-wrap items-end justify-between gap-5">
        <div className="flex max-w-3xl flex-col gap-3">
          <h1 className="text-[40px] font-semibold sm:text-[54px]">Order book</h1>
          <p className="max-w-[58ch] text-muted-foreground sm:text-[17px]">
            Passive LPs waiting for a manager. Meet an order&apos;s terms with your own capital and its owner becomes the first follower of
            your new Syndicate, at the fee they offered.
          </p>
        </div>
        <Button render={<Link href="/orders/new" />}>Post an order</Button>
      </section>

      {market.status === "no-deployment" && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Syndicate isn&apos;t on this network yet</AlertTitle>
          <AlertDescription>Switch to Unichain Sepolia or Base Sepolia from the network menu at the top.</AlertDescription>
        </Alert>
      )}

      {market.status === "ready" ? (
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-border lg:grid-cols-4">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-1 bg-card px-5 py-4 sm:px-6">
              <dt className="text-[13px] text-muted-foreground">{label}</dt>
              <dd className="font-heading text-2xl font-medium sm:text-[28px]">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <Skeleton className="h-[98px] w-full rounded-2xl" />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup aria-label="Filter" value={canFill ? ["can-fill"] : []} onValueChange={(v) => setCanFill(v.includes("can-fill"))}>
          <ToggleGroupItem value="can-fill" variant="chip" size="sm" className="h-9 px-4" disabled={!address}>
            I can fill
          </ToggleGroupItem>
          {!address && <span className="ml-3 self-center text-[13px] text-muted-foreground">Connect a wallet to see the orders you can fill</span>}
        </ToggleGroup>
        <ToggleGroup aria-label="Sort" value={[sort]} onValueChange={(v) => v[0] && setSort(v[0] as Sort)}>
          <ToggleGroupItem value="newest" variant="chip" size="sm" className="h-9 px-4">
            Newest
          </ToggleGroupItem>
          <ToggleGroupItem value="fee" variant="chip" size="sm" className="h-9 px-4">
            Highest fee
          </ToggleGroupItem>
          <ToggleGroupItem value="size" variant="chip" size="sm" className="h-9 px-4">
            Largest
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {market.status === "loading" && <Skeleton className="h-48 w-full rounded-2xl" />}
      {market.status === "ready" && open.length === 0 && (
        <Empty className="rounded-2xl border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>{canFill ? "No orders you can fill right now" : "No open orders"}</EmptyTitle>
            <EmptyDescription>
              {canFill ? "Every open order asks for more capital than your wallet holds." : "Post your own terms and let managers come to you."}
            </EmptyDescription>
          </EmptyHeader>
          {!canFill && (
            <EmptyContent>
              <Button render={<Link href="/orders/new" />}>Post an order</Button>
            </EmptyContent>
          )}
        </Empty>
      )}

      {open.length > 0 && (
        <Paged items={open}>
          {(visible) => (
        <>
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <Table className="min-w-[820px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Deposit</TableHead>
                  <TableHead>Pool</TableHead>
                  <TableHead>Pays you</TableHead>
                  <TableHead>You invest at least</TableHead>
                  <TableHead>You keep at least</TableHead>
                  <TableHead>Pool depth at least</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((o) => (
                  <ClickableRow key={o.id.toString()} href={`/orders/${o.id}`}>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-heading text-lg font-medium">
                          {o.token ? formatToken(o.amount, o.token.decimals, o.token.symbol) : "—"}
                        </span>
                        <span className="text-[13px] text-muted-foreground">
                          Order {o.id.toString()} from {shortAddress(o.owner)}, about {formatUsd(o.amountUsd)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span>{o.pool?.pairLabel ?? "—"}</span>
                        <span className="text-[13px] text-muted-foreground">{o.key.fee / 10_000}% fee</span>
                      </div>
                    </TableCell>
                    <TableCell className="font-heading text-[17px] font-medium text-highlight">{formatBps(o.feeBps)}</TableCell>
                    <TableCell className="font-heading font-medium">{formatUsd(o.minManagerUsd)}</TableCell>
                    <TableCell className="font-heading font-medium">{Math.round(o.minSkinPct)}%</TableCell>
                    <TableCell>{depthLabel(o)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" render={<Link href={`/orders/${o.id}`} />}>
                        Review
                      </Button>
                    </TableCell>
                  </ClickableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="flex flex-col gap-3 md:hidden">
            {visible.map((o) => (
              <li key={o.id.toString()} className="flex flex-col gap-4 rounded-2xl border bg-card p-5 transition-colors hover:border-follower">
                <div className="flex flex-col gap-0.5">
                  <span className="font-heading text-xl font-medium">{o.token ? formatToken(o.amount, o.token.decimals, o.token.symbol) : "—"}</span>
                  <span className="text-[13px] text-muted-foreground">
                    Order {o.id.toString()} from {shortAddress(o.owner)}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Pool</dt>
                  <dd className="text-right">
                    {o.pool?.pairLabel ?? "—"}, {o.key.fee / 10_000}%
                  </dd>
                  <dt className="text-muted-foreground">Pays you</dt>
                  <dd className="text-right font-heading font-medium text-highlight">{formatBps(o.feeBps)}</dd>
                  <dt className="text-muted-foreground">You invest at least</dt>
                  <dd className="text-right font-heading font-medium">{formatUsd(o.minManagerUsd)}</dd>
                  <dt className="text-muted-foreground">You keep at least</dt>
                  <dd className="text-right font-heading font-medium">{Math.round(o.minSkinPct)}%</dd>
                  <dt className="text-muted-foreground">Pool depth</dt>
                  <dd className="text-right">{depthLabel(o)}</dd>
                </dl>
                <Button variant="outline" className="w-full" render={<Link href={`/orders/${o.id}`} />}>
                  Review order
                </Button>
              </li>
            ))}
          </ul>
        </>
          )}
        </Paged>
      )}
    </main>
  );
}
