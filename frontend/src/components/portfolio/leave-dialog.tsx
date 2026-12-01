"use client";

import { useState } from "react";
import { useChainId } from "wagmi";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDeployment } from "@/config/deployments";
import { syndicateRouterAbi } from "@/generated/contracts";
import type { Position, TokenAmount } from "@/hooks/use-portfolio";
import { useTx } from "@/hooks/use-tx";
import { useWriteContract } from "@/hooks/use-write-contract";
import { formatBps, formatToken, formatUsd } from "@/lib/format";

const PARTS = [25, 50, 75, 100] as const;

function scale(a: TokenAmount, pct: number): TokenAmount {
  if (pct === 100) return a;
  return { ...a, raw: (a.raw * BigInt(pct)) / 100n, usd: (a.usd * pct) / 100 };
}

function Tokens({ amounts }: { amounts: [TokenAmount, TokenAmount] }) {
  const parts = amounts.filter((a) => a.raw > 0n);
  if (parts.length === 0) return <span className="text-muted-foreground">nothing</span>;
  return <span className="font-heading font-medium">{parts.map((a) => formatToken(a.raw, a.token.decimals, a.token.symbol)).join(" and ")}</span>;
}

/**
 * Leaving a Syndicate (open: take out part or all of the stake; closed: collect the payout).
 * Shows exactly which tokens come back, because they're the position's current mix, not what was put in.
 */
export function LeaveDialog({ position }: { position: Position }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [pct, setPct] = useState<number>(100);
  const { row } = position;
  const closed = !row.open;
  const part = closed ? 100 : pct;

  const principal: [TokenAmount, TokenAmount] = [scale(position.principal[0], part), scale(position.principal[1], part)];
  const totalUsd = principal[0].usd + principal[1].usd + position.feesUsd;
  const shares = part === 100 ? position.shares : (position.shares * BigInt(part)) / 100n;

  async function leave() {
    if (!deployment) return;
    const ok = await tx.run(
      {
        pending: closed ? "Collecting your payout…" : "Taking your money out…",
        done: closed ? "Payout collected" : part === 100 ? `Left Syndicate ${row.id}` : `Took out ${part}%`,
        doneDetail: "It's in your balance on Syndicate. Withdraw it with Claim all.",
      },
      () =>
        writeContractAsync({
          address: deployment.router,
          abi: syndicateRouterAbi,
          functionName: "leave",
          args: [row.id, shares],
          chainId,
        }),
    );
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={closed ? "default" : "outline"} size="sm" />}>
        {closed ? "Collect payout" : "Leave"}
      </DialogTrigger>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="text-2xl">{closed ? `Collect from Syndicate ${row.id}` : `Leave Syndicate ${row.id}`}</DialogTitle>
          <DialogDescription>
            {closed
              ? row.exitReason === 2
                ? "The manager went below their floor, so the Syndicate closed and your share was set aside for you."
                : "The manager closed this Syndicate and set your share aside for you."
              : `You hold ${position.sharePct.toFixed(1)}% of it, at a ${formatBps(position.cutBps)} fee.`}
          </DialogDescription>
        </DialogHeader>

        {!closed && (
          <div className="flex flex-col gap-2">
            <span className="text-[13px] text-muted-foreground">How much to take out</span>
            <ToggleGroup aria-label="How much to take out" value={[String(pct)]} onValueChange={(v) => v[0] && setPct(Number(v[0]))}>
              {PARTS.map((p) => (
                <ToggleGroupItem key={p} value={String(p)} variant="chip" size="sm" className="h-9 px-4">
                  {p === 100 ? "All" : `${p}%`}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        )}

        <div className="flex flex-col gap-3 rounded-xl bg-muted p-4 text-sm">
          <span className="text-[13px] text-muted-foreground">You receive, at today&apos;s price</span>
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-muted-foreground">{closed ? "Your payout" : "Your share of the position"}</span>
            <Tokens amounts={principal} />
          </div>
          {!closed && (
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted-foreground">Your fees, after the manager&apos;s {formatBps(position.cutBps)}</span>
              <Tokens amounts={position.fees} />
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Worth about</span>
            <span className="font-heading font-medium">{formatUsd(totalUsd)}</span>
          </div>
        </div>

        <p className="text-[13px] text-muted-foreground">
          {closed
            ? "It's paid in both tokens, in the mix the position held when it closed."
            : `You get both tokens back, in whatever mix the position holds now: all ${row.pool.token1.symbol} if the price is above the range, all ${row.pool.token0.symbol} if it's below. Swap afterwards if you want one token.`}{" "}
          It goes to your balance on Syndicate first; withdraw it with Claim all.
        </p>

        <DialogFooter>
          <Button size="lg" className="w-full" disabled={tx.busy} onClick={leave}>
            {tx.busy && <Spinner data-icon="inline-start" />}
            {tx.status === "wallet"
              ? "Confirm in your wallet"
              : tx.status === "pending"
                ? "Waiting for the network…"
                : closed
                  ? "Collect payout"
                  : part === 100
                    ? "Leave Syndicate"
                    : `Take out ${part}%`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
