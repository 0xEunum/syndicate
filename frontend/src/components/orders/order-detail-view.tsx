"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { CheckIcon, SearchXIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useAccount, useChainId } from "wagmi";

import { depthLabel } from "@/components/orders/orders-view";
import { SetupFields } from "@/components/setup/setup-fields";
import { SkinRing } from "@/components/skin-ring";
import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { FieldError } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { getDeployment } from "@/config/deployments";
import { syndicateOrderBookAbi } from "@/generated/contracts";
import { useMarket, type OrderRow, type PoolPricing } from "@/hooks/use-market";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { useWriteContract } from "@/hooks/use-write-contract";
import { approvalStep } from "@/lib/flow-steps";
import { formatBps, formatToken, formatUsd, shortAddress } from "@/lib/format";
import { deriveSetup, initialSetup, type SetupState } from "@/lib/setup";
import { cn } from "@/lib/utils";

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm">
      <span
        className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-white", ok ? "bg-primary" : "bg-warn")}
        role="img"
        aria-label={ok ? "Met" : "Not met"}
      >
        {ok ? <CheckIcon className="size-3" /> : <XIcon className="size-3" />}
      </span>
      <span>{children}</span>
    </li>
  );
}

function FillForm({ order, pool }: { order: OrderRow; pool: PoolPricing }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const router = useRouter();
  const { isConnected } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  // The version this manager is looking at; a fill against it is rejected if the owner edits in the meantime.
  const [seenVersion, setSeenVersion] = useState(order.version);
  const [state, setState] = useState<SetupState>(() => ({
    ...initialSetup(),
    floorPct: String(order.minSkinPct),
    feePct: String(Math.max(order.feeBps / 100, 15)),
  }));
  const derived = deriveSetup(state, pool, { minCapitalUsd: order.minManagerUsd, minFloorPct: order.minSkinPct });
  const wallet = useWalletTokens([pool.token0, pool.token1], deployment?.orderBook);
  const termsChanged = order.version !== seenVersion;

  const over0 = derived.a0 > wallet[0].balance;
  const over1 = derived.a1 > wallet[1].balance;
  const needs0 = derived.a0 > 0n && wallet[0].allowance < derived.a0;
  const needs1 = derived.a1 > 0n && wallet[1].allowance < derived.a1;
  const problem = termsChanged
    ? "The owner changed this order while you were filling it. Review the new terms above."
    : over0 || over1
      ? "Not enough tokens in your wallet."
      : derived.problem;
  const ready = derived.ready && !problem;

  // Follower's share after the fill: the order's deposit next to the manager's capital.
  const totalUsd = derived.capitalUsd + order.amountUsd;
  const managerPct = totalUsd > 0 ? (derived.capitalUsd / totalUsd) * 100 : 100;
  const floor = Number(state.floorPct) || order.minSkinPct;
  const roomAfter = floor > 0 ? derived.capitalUsd / (floor / 100) - totalUsd : 0;

  function acceptNewTerms() {
    setSeenVersion(order.version);
    setState((prev) => ({ ...prev, floorPct: String(Math.max(Number(prev.floorPct) || 0, order.minSkinPct)) }));
  }

  const plan = [needs0 && `allow ${pool.token0.symbol}`, needs1 && `allow ${pool.token1.symbol}`, `fill order ${order.id}`].filter(
    (s): s is string => Boolean(s),
  );

  function submit() {
    if (!deployment) return;
    const params = derived.params;
    const version = seenVersion;
    const spender = { spender: deployment.orderBook, spenderName: "the order book", chainId, write: writeContractAsync };
    const steps: FlowStep[] = [];
    if (needs0) steps.push(approvalStep({ token: pool.token0, amount: derived.a0, ...spender }));
    if (needs1) steps.push(approvalStep({ token: pool.token1, amount: derived.a1, ...spender }));
    steps.push({
      label: `Fill order ${order.id}`,
      detail: `Opens your Syndicate with your ${formatUsd(derived.capitalUsd)}. The order's ${formatUsd(order.amountUsd)} joins as your first follower, paying you ${formatBps(order.feeBps)}.`,
      pending: "Opening your Syndicate…",
      send: () =>
        writeContractAsync({ address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "fillOrder", args: [order.id, version, params], chainId }),
    });
    void flow.start({
      title: `Fill order ${order.id}`,
      done: `Order ${order.id} filled`,
      doneDetail: "Your new Syndicate is open, with its first follower. Manage it from the Desk.",
      steps,
      doneAction: { label: "Go to the Desk", onClick: () => router.push("/desk") },
    });
  }

  return (
    <div className="flex flex-wrap items-start gap-7">
      <div className="min-w-0 flex-[999_1_600px]">
        <SetupFields
          pool={pool}
          state={state}
          setState={setState}
          derived={derived}
          balances={isConnected ? [wallet[0], wallet[1]] : undefined}
          floorHint={`At least ${Math.round(order.minSkinPct)}% for this order.`}
        />
      </div>
      <aside className="flex min-w-0 flex-[1_1_340px] flex-col gap-5 rounded-2xl border bg-card p-6 lg:sticky lg:top-6">
        <h2 className="text-[22px] font-semibold">Does your fill meet the terms?</h2>
        <ul className="flex flex-col gap-3">
          <Check ok={derived.capitalUsd >= order.minManagerUsd && derived.capitalUsd > 0}>
            Your capital, <strong>{formatUsd(derived.capitalUsd)}</strong>, is at least {formatUsd(order.minManagerUsd)}.
          </Check>
          <Check ok={Number(state.floorPct) >= order.minSkinPct}>
            Your floor, <strong>{state.floorPct || "—"}%</strong>, is at least the order&apos;s {Math.round(order.minSkinPct)}%.
          </Check>
          <Check ok={pool.liquidity >= order.minPoolLiquidity}>
            Pool depth:{" "}
            {order.minPoolLiquidity === 0n
              ? "no minimum on this order."
              : pool.liquidity >= order.minPoolLiquidity
                ? "today's pool is deep enough."
                : "today's pool is shallower than this order asks for."}
          </Check>
          <Check ok={!termsChanged}>You&apos;re filling version {seenVersion}, the current terms.</Check>
          <Check ok={derived.breakEvenPct === 0 || order.feeBps / 100 > derived.breakEvenPct}>
            Your break-even fee in this pool is about <strong>{derived.breakEvenPct.toFixed(1)}%</strong>. The order pays{" "}
            {formatBps(order.feeBps)}
            {order.feeBps / 100 > derived.breakEvenPct ? ", so the follower is worth it to you." : ", below it: this follower costs you fees."}
          </Check>
        </ul>
        {derived.capitalUsd > 0 && (
          <div className="flex items-center gap-4 rounded-xl bg-muted p-4">
            <SkinRing managerPct={managerPct} floorPct={floor} size={84} thickness={13} label={`${Math.round(managerPct)}%`} sublabel="yours" />
            <div className="flex flex-col gap-1 text-sm">
              <span>
                You {formatUsd(derived.capitalUsd)}, first follower {formatUsd(order.amountUsd)} at {formatBps(order.feeBps)}.
              </span>
              <span className="text-muted-foreground">Room for later followers: {formatUsd(Math.max(0, roomAfter))}.</span>
            </div>
          </div>
        )}
        {problem && <FieldError>{problem}</FieldError>}
        {!isConnected ? (
          <ConnectButton.Custom>
            {({ openConnectModal }) => (
              <Button size="lg" className="w-full" onClick={openConnectModal}>
                Connect wallet to fill
              </Button>
            )}
          </ConnectButton.Custom>
        ) : termsChanged ? (
          <Button size="lg" className="w-full" onClick={acceptNewTerms}>
            Use the new terms
          </Button>
        ) : (
          <>
            <FlowButton flow={flow} className="w-full" label={`Fill order ${order.id}`} disabled={!ready} onClick={submit} />
            {ready && <FlowPlan steps={plan} />}
          </>
        )}
        <TxFlowDialog flow={flow} />
        <p className="text-[13px] text-muted-foreground">
          This opens a new Syndicate in the {pool.pairLabel} pool with your capital and the order&apos;s deposit in one position. The order&apos;s owner pays{" "}
          {formatBps(order.feeBps)}; your public fee applies to everyone who joins later.
        </p>
      </aside>
    </div>
  );
}

export function OrderDetailView() {
  const params = useParams<{ id: string }>();
  const id = /^\d+$/.test(params.id ?? "") ? BigInt(params.id) : undefined;
  const market = useMarket();
  const { address } = useAccount();
  const order = market.status === "ready" ? market.orders.find((o) => o.id === id) : undefined;
  const pool = order?.pool;

  if (market.status === "ready" && !order) {
    return (
      <main className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-10">
        <Empty className="rounded-2xl border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon />
            </EmptyMedia>
            <EmptyTitle>There&apos;s no order {params.id}</EmptyTitle>
            <EmptyDescription>It may be on another network.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button render={<Link href="/orders" />}>See the order book</Button>
          </EmptyContent>
        </Empty>
      </main>
    );
  }
  if (!order || !pool) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-10 sm:px-10">
        <Skeleton className="h-14 w-72 rounded-xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </main>
    );
  }

  const isOwner = address?.toLowerCase() === order.owner.toLowerCase();
  const amount = order.token ? formatToken(order.amount, order.token.decimals, order.token.symbol) : "—";
  const statusBadge =
    order.status === 1 ? <Badge variant="soft">Open</Badge> : order.status === 2 ? <Badge variant="outline">Filled</Badge> : <Badge variant="outline">Cancelled</Badge>;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-10 sm:py-10">
      <div className="flex flex-col gap-3">
        <Link href="/orders" className="text-[13px] text-muted-foreground hover:text-foreground">
          Back to the order book
        </Link>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-[40px] font-semibold sm:text-[54px]">Order {order.id.toString()}</h1>
          {statusBadge}
          <Badge variant="outline">Version {order.version}</Badge>
        </div>
        <p className="text-muted-foreground">
          Posted by {shortAddress(order.owner)} for the {pool.pairLabel} pool ({order.key.fee / 10_000}% fee). The Syndicate that fills
          it lives in this pool.
        </p>
      </div>

      <section className="flex flex-col gap-5 rounded-2xl border bg-card p-6 sm:p-8">
        <p className="font-heading text-2xl leading-snug font-medium sm:text-[30px]">
          {amount}, paying <span className="text-highlight">{formatBps(order.feeBps)}</span> of its fees, for a manager who invests{" "}
          <span className="text-highlight">{formatUsd(order.minManagerUsd)}</span> or more and keeps at least{" "}
          <span className="text-highlight">{Math.round(order.minSkinPct)}%</span>.
        </p>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border bg-border lg:grid-cols-4">
          {[
            ["Deposit", `${amount}`, `about ${formatUsd(order.amountUsd)}`],
            ["Pays you", formatBps(order.feeBps), "of its fees, locked"],
            ["You invest at least", formatUsd(order.minManagerUsd), "valued at the fill"],
            ["You keep at least", `${Math.round(order.minSkinPct)}%`, `pool depth: ${depthLabel(order)}`],
          ].map(([label, value, sub]) => (
            <div key={label} className="flex flex-col gap-1 bg-card px-5 py-4">
              <dt className="text-[13px] text-muted-foreground">{label}</dt>
              <dd className="font-heading text-xl font-medium">{value}</dd>
              <dd className="text-[13px] text-muted-foreground">{sub}</dd>
            </div>
          ))}
        </dl>
      </section>

      {order.status === 2 && (
        <p>
          This order was filled.{" "}
          <Link href={`/syndicate/${order.syndicateId}`} className="text-highlight underline underline-offset-2">
            See Syndicate {order.syndicateId.toString()}
          </Link>
          .
        </p>
      )}
      {order.status === 3 && <p className="text-muted-foreground">This order was cancelled and its deposit refunded.</p>}
      {order.status === 1 && isOwner && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-6">
          <p className="flex-1">This is your order. Managers see it in the order book.</p>
          <Button variant="outline" render={<Link href={`/orders/${order.id}/edit`} />}>
            Edit terms
          </Button>
          <Button variant="outline" render={<Link href="/portfolio" />}>
            Manage in Portfolio
          </Button>
        </div>
      )}
      {order.status === 1 && !isOwner && (
        <section className="flex flex-col gap-5" aria-labelledby="fill-heading">
          <h2 id="fill-heading" className="text-[30px] font-semibold">
            Fill it with a new Syndicate in {pool.pairLabel}
          </h2>
          <FillForm order={order} pool={pool} />
        </section>
      )}
    </main>
  );
}
