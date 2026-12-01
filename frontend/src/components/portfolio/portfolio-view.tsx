"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { TriangleAlertIcon, WalletIcon } from "lucide-react";
import Link from "next/link";
import { useChainId } from "wagmi";

import { CancelOrderDialog } from "@/components/portfolio/cancel-order-dialog";
import { LeaveDialog } from "@/components/portfolio/leave-dialog";
import { SkinRing, SkinRingLegend } from "@/components/skin-ring";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Paged } from "@/components/show-more";
import { FlowButton, TxFlowDialog } from "@/components/tx-flow";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDeployment } from "@/config/deployments";
import { syndicateRouterAbi } from "@/generated/contracts";
import { usePortfolio, type Position, type TokenAmount } from "@/hooks/use-portfolio";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useTx } from "@/hooks/use-tx";
import { useWriteContract } from "@/hooks/use-write-contract";
import { DUST_USD, formatBps, formatToken, formatUsd, shortAddress } from "@/lib/format";

function tokens(amounts: TokenAmount[]) {
  const parts = amounts.filter((a) => a.raw > 0n);
  return parts.length ? parts.map((a) => formatToken(a.raw, a.token.decimals, a.token.symbol)).join(" and ") : "nothing yet";
}

function status(p: Position) {
  if (!p.row.open) return <Badge variant="warn">{p.row.exitReason === 2 ? "Auto-exited" : "Closed by manager"}</Badge>;
  return <Badge variant={p.row.inRange ? "soft" : "warn"}>{p.row.inRange ? "Open, in range" : "Open, out of range"}</Badge>;
}

/**
 * Collects a follower's own fees without leaving: their net to them, the manager's fee to the manager. When new
 * fees are waiting in the pool, they're pulled out first (collectFees), then split (settleFor): two transactions.
 */
function CollectFeesButton({ position, account }: { position: Position; account: `0x${string}` }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  if (!position.row.open) return null;
  const pullFromPool = position.poolWaitingUsd >= DUST_USD;

  function collect() {
    if (!deployment) return;
    const id = position.row.id;
    const steps: FlowStep[] = [];
    if (pullFromPool) {
      steps.push({
        label: "Collect from the pool",
        detail: `Pulls Syndicate ${id}'s ${formatUsd(position.poolWaitingUsd)} of new fees out of the Uniswap position and splits them by shares.`,
        pending: "Collecting from the pool…",
        send: () => writeContractAsync({ address: deployment.router, abi: syndicateRouterAbi, functionName: "collectFees", args: [id], chainId }),
      });
    }
    steps.push({
      label: "Collect your fees",
      detail: `Your share, about ${formatUsd(position.feesUsd)} after the manager's ${formatBps(position.cutBps)} fee, to your balance; the fee to the manager.`,
      pending: "Collecting your fees…",
      send: () => writeContractAsync({ address: deployment.router, abi: syndicateRouterAbi, functionName: "settleFor", args: [id, account], chainId }),
    });
    void flow.start({ title: "Collect your fees", done: "Fees collected", doneDetail: "They're in your balance. Withdraw with Claim all.", steps });
  }

  return (
    <>
      <FlowButton flow={flow} size="sm" variant="outline" label="Collect fees" disabled={position.feesUsd < DUST_USD} onClick={collect} />
      <TxFlowDialog flow={flow} />
    </>
  );
}

/**
 * Everything the router owes this wallet (payouts, withdrawals, collected fees), claimed in one transaction.
 * It's one balance per wallet, whatever the role: Portfolio shows it as a card, the Desk as a slim line.
 */
export function ClaimAll({ claimables, variant = "card" }: { claimables: TokenAmount[]; variant?: "card" | "line" }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const total = claimables.reduce((s, c) => s + c.usd, 0);

  const claim = () =>
    deployment &&
    tx.run({ pending: "Withdrawing…", done: "Sent to your wallet", doneDetail: tokens(claimables) }, () =>
      writeContractAsync({
        address: deployment.router,
        abi: syndicateRouterAbi,
        functionName: "claimMany",
        args: [claimables.map((c) => c.token.address)],
        chainId,
      }),
    );
  const label = (
    <>
      {tx.busy && <Spinner data-icon="inline-start" />}
      {tx.status === "wallet" ? "Confirm in your wallet" : "Claim all"}
    </>
  );

  if (variant === "line") {
    if (claimables.length === 0) return null;
    return (
      <section
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-primary/40 bg-primary/10 px-5 py-4"
        aria-label="Ready to withdraw"
      >
        <p className="text-[15px]">
          Ready to withdraw: <strong className="font-heading text-base font-medium">{tokens(claimables)}</strong>
          <span className="text-muted-foreground">, about {formatUsd(total)} from fees and money you took out. Same balance as in your Portfolio.</span>
        </p>
        <Button size="sm" disabled={tx.busy} onClick={claim}>
          {label}
        </Button>
      </section>
    );
  }

  return (
    <section className="flex min-w-0 flex-[1_1_320px] flex-col gap-2.5 rounded-2xl bg-warn p-6 text-white" aria-labelledby="claim-heading">
      <span id="claim-heading" className="text-sm">
        Ready to withdraw
      </span>
      <span className="font-heading text-[28px] leading-tight font-medium">{claimables.length ? tokens(claimables) : "Nothing yet"}</span>
      <span className="text-sm text-white/80">
        {claimables.length ? `About ${formatUsd(total)}, from fees and money you took out.` : "Fees you collect and money you take out land here first."}
      </span>
      <Button className="self-start bg-white text-warn hover:bg-white/90" disabled={tx.busy || claimables.length === 0} onClick={claim}>
        {label}
      </Button>
      {claimables.length > 1 && <span className="text-[13px] text-white/80">Both tokens in one transaction.</span>}
    </section>
  );
}

function PositionsTable({ positions, account }: { positions: Position[]; account: `0x${string}` }) {
  return (
    <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
      <Table className="min-w-[900px]">
        <TableHeader>
          <TableRow>
            <TableHead>Syndicate</TableHead>
            <TableHead>Your money</TableHead>
            <TableHead>Your share</TableHead>
            <TableHead>Your fee</TableHead>
            <TableHead>Fees to collect</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map((p) => (
            <TableRow key={p.row.id.toString()}>
              <TableCell>
                <div className="flex items-center gap-3">
                  {p.row.open ? (
                    <SkinRing managerPct={p.row.managerPct} floorPct={p.row.floorPct} size={40} />
                  ) : (
                    <div className="size-10 rounded-full border-2 border-dashed" aria-hidden="true" />
                  )}
                  <div className="flex flex-col gap-0.5">
                    <Link href={`/syndicate/${p.row.id}`} className="font-medium hover:underline">
                      Syndicate {p.row.id.toString()}
                    </Link>
                    <span className="text-[13px] text-muted-foreground">
                      {p.row.pool.pairLabel} {p.row.pool.key.fee / 10_000}%, managed by {shortAddress(p.row.leader)}
                    </span>
                  </div>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="font-heading text-[17px] font-medium">{formatUsd(p.valueUsd)}</span>
                  <span className="text-[13px] text-muted-foreground">{tokens(p.principal)}</span>
                </div>
              </TableCell>
              <TableCell className="font-heading font-medium">{p.row.open ? `${p.sharePct.toFixed(1)}%` : "Paid out"}</TableCell>
              <TableCell className="font-heading font-medium">{formatBps(p.cutBps)}</TableCell>
              <TableCell>
                <span className="font-heading font-medium text-highlight">{p.row.open ? formatUsd(p.feesUsd) : "In payout"}</span>
              </TableCell>
              <TableCell>{status(p)}</TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  <CollectFeesButton position={p} account={account} />
                  <LeaveDialog position={p} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function PositionCards({ positions, account }: { positions: Position[]; account: `0x${string}` }) {
  return (
    <ul className="flex flex-col gap-3 md:hidden">
      {positions.map((p) => (
        <li key={p.row.id.toString()} className="flex flex-col gap-4 rounded-2xl border bg-card p-5 transition-colors hover:border-follower">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <Link href={`/syndicate/${p.row.id}`} className="font-medium hover:underline">
                Syndicate {p.row.id.toString()}
              </Link>
              <span className="text-[13px] text-muted-foreground">
                      {p.row.pool.pairLabel} {p.row.pool.key.fee / 10_000}%, managed by {shortAddress(p.row.leader)}
                    </span>
            </div>
            {status(p)}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Your money</dt>
            <dd className="text-right font-heading font-medium">{formatUsd(p.valueUsd)}</dd>
            <dt className="text-muted-foreground">Your fee</dt>
            <dd className="text-right font-heading font-medium">{formatBps(p.cutBps)}</dd>
            {p.row.open && (
              <>
                <dt className="text-muted-foreground">Your share</dt>
                <dd className="text-right font-heading font-medium">{p.sharePct.toFixed(1)}%</dd>
                <dt className="text-muted-foreground">Fees to collect</dt>
                <dd className="text-right font-heading font-medium text-highlight">{formatUsd(p.feesUsd)}</dd>
              </>
            )}
          </dl>
          <div className="flex gap-2 [&>*]:flex-1">
            <CollectFeesButton position={p} account={account} />
            <LeaveDialog position={p} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PortfolioView() {
  const { market, account, positions, claimables, orders, loading } = usePortfolio();

  if (!account) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-7 px-4 py-8 sm:px-10 sm:py-10">
        <h1 className="text-[40px] font-semibold sm:text-[54px]">Portfolio</h1>
        <Empty className="rounded-2xl border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WalletIcon />
            </EmptyMedia>
            <EmptyTitle>Connect a wallet to see your portfolio</EmptyTitle>
            <EmptyDescription>Your Syndicates, fees, payouts and orders show up here.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <ConnectButton.Custom>{({ openConnectModal }) => <Button onClick={openConnectModal}>Connect wallet</Button>}</ConnectButton.Custom>
          </EmptyContent>
        </Empty>
      </main>
    );
  }

  if (market.status === "no-deployment") {
    return (
      <main className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-10">
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Syndicate isn&apos;t on this network yet</AlertTitle>
          <AlertDescription>Switch to Unichain Sepolia or Base Sepolia from the network menu at the top.</AlertDescription>
        </Alert>
      </main>
    );
  }

  const openPositions = positions.filter((p) => p.row.open);
  const inSyndicates = openPositions.reduce((s, p) => s + p.valueUsd, 0);
  const feesWaiting = openPositions.reduce((s, p) => s + p.feesUsd, 0);
  const inOrders = orders.reduce((s, o) => s + o.amountUsd, 0);
  const closedWaiting = positions.filter((p) => !p.row.open);

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-9 px-4 py-8 sm:px-10 sm:py-10">
      <h1 className="text-[40px] font-semibold sm:text-[54px]">Portfolio</h1>

      {loading ? (
        <Skeleton className="h-36 w-full rounded-2xl" />
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          <dl className="grid min-w-0 flex-[999_1_520px] grid-cols-1 gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-3">
            {[
              ["In Syndicates", formatUsd(inSyndicates), `across ${openPositions.length}`],
              ["Fees to collect", formatUsd(feesWaiting), "after managers' fees"],
              ["Waiting in orders", formatUsd(inOrders), `${orders.length} open order${orders.length === 1 ? "" : "s"}`],
            ].map(([label, value, sub], i) => (
              <div key={label} className="flex flex-col justify-center gap-1 bg-card px-6 py-5">
                <dt className="text-[13px] text-muted-foreground">{label}</dt>
                <dd className={`font-heading text-[28px] font-medium ${i === 1 && feesWaiting > 0 ? "text-highlight" : ""}`}>{value}</dd>
                <dd className="text-[13px] text-muted-foreground">{sub}</dd>
              </div>
            ))}
          </dl>
          <ClaimAll claimables={claimables} />
        </div>
      )}

      <section className="flex flex-col gap-4" aria-labelledby="positions-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="positions-heading" className="text-[28px] font-semibold">
            Syndicates you follow
          </h2>
          <SkinRingLegend />
        </div>
        {loading && <Skeleton className="h-40 w-full rounded-2xl" />}
        {!loading && positions.length === 0 && (
          <Empty className="rounded-2xl border bg-card">
            <EmptyHeader>
              <EmptyTitle>You don&apos;t follow any Syndicates yet</EmptyTitle>
              <EmptyDescription>Find a manager whose own money is in the position, or post your own terms.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row justify-center">
              <Button render={<Link href="/app" />}>Browse Syndicates</Button>
              <Button variant="outline" render={<Link href="/orders/new" />}>
                Post an order
              </Button>
            </EmptyContent>
          </Empty>
        )}
        {positions.length > 0 && (
          <>
            <Paged items={positions}>
              {(visible) => (
                <>
                  <PositionsTable positions={visible} account={account} />
                  <PositionCards positions={visible} account={account} />
                </>
              )}
            </Paged>
            <p className="text-[13px] text-muted-foreground">
              {closedWaiting.length > 0 &&
                `${closedWaiting.length === 1 ? "One Syndicate you followed has" : `${closedWaiting.length} Syndicates you followed have`} closed; your payout is waiting. `}
              Fees include your share of new fees still in the pool; collecting pulls those out first.
            </p>
          </>
        )}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="orders-heading">
        <h2 id="orders-heading" className="text-[28px] font-semibold">
          Your open orders
        </h2>
        {!loading && orders.length === 0 && (
          <p className="text-muted-foreground">
            No open orders.{" "}
            <Link href="/orders/new" className="text-foreground underline underline-offset-2">
              Post your own terms
            </Link>{" "}
            and let managers come to you.
          </p>
        )}
        <Paged items={orders}>
          {(visible) => visible.map((o) => (
          <div key={o.id.toString()} className="flex flex-wrap items-center gap-x-9 gap-y-4 rounded-2xl border bg-card p-6 transition-colors hover:border-follower">
            <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-0.5">
              <span className="font-heading text-2xl font-medium">
                {o.token ? formatToken(o.amount, o.token.decimals, o.token.symbol) : "—"}
              </span>
              <span className="text-[13px] text-muted-foreground">
                Order {o.id.toString()}, version {o.version}, in the {o.pool?.pairLabel ?? "—"} {o.key.fee / 10_000}% pool, about{" "}
                {formatUsd(o.amountUsd)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-heading font-medium">{formatBps(o.feeBps)}</span>
              <span className="text-[13px] text-muted-foreground">fee you&apos;ll pay</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-heading font-medium">{formatUsd(o.minManagerUsd)}</span>
              <span className="text-[13px] text-muted-foreground">manager invests at least</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-heading font-medium">{Math.round(o.minSkinPct)}%</span>
              <span className="text-[13px] text-muted-foreground">manager keeps at least</span>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" render={<Link href={`/orders/${o.id}/edit`} />}>
                Edit terms
              </Button>
              <CancelOrderDialog order={o} />
            </div>
          </div>
          ))}
        </Paged>
      </section>
    </main>
  );
}
