"use client";

import { useEffect, useState } from "react";
import { formatUnits, type Address } from "viem";
import { useChainId, useReadContracts } from "wagmi";

import { RangeBar } from "@/components/range-bar";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Paged } from "@/components/show-more";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDeployment } from "@/config/deployments";
import { syndicateHookAbi, syndicateRouterAbi } from "@/generated/contracts";
import type { SyndicateRow } from "@/hooks/use-market";
import { useTx } from "@/hooks/use-tx";
import { useWriteContract } from "@/hooks/use-write-contract";
import { DUST_USD, formatBps, formatUsd, shortAddress } from "@/lib/format";
import { rangeTicks, unitMix, usdToToken1 } from "@/lib/setup";
import { cn } from "@/lib/utils";

function Card({ title, children, className, id }: { title: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn("flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-6", className)}>
      <h2 className="text-[22px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function TxButton({ tx, label, ...props }: { tx: ReturnType<typeof useTx>; label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button {...props} disabled={props.disabled || tx.busy}>
      {tx.busy && <Spinner data-icon="inline-start" />}
      {tx.status === "wallet" ? "Confirm in your wallet" : tx.status === "pending" ? "Waiting for the network…" : label}
    </Button>
  );
}

/** Rebalance: move everyone to a new range. The hook enforces: range contains the price, cooldown, price cap. */
export function RebalanceCard({ row }: { row: SyndicateRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const { pool } = row;
  const [preset, setPreset] = useState<"5" | "10" | "20" | "custom">("10");
  const [low, setLow] = useState("");
  const [high, setHigh] = useState("");
  const [slippage, setSlippage] = useState("1");

  const hook = useReadContracts({
    contracts: deployment
      ? [
          { address: deployment.hook, abi: syndicateHookAbi, functionName: "getRebalanceCooldown", chainId },
          { address: deployment.hook, abi: syndicateHookAbi, functionName: "getSyndicateRecord", args: [row.id], chainId },
        ]
      : [],
    query: { enabled: Boolean(deployment), refetchInterval: 5_000 },
  });
  const cooldown = Number((hook.data?.[0]?.result as number | undefined) ?? 0);
  const last = Number((hook.data?.[1]?.result as { lastRebalanceAt: bigint } | undefined)?.lastRebalanceAt ?? 0n);
  const readyAt = last > 0 ? last + cooldown : 0;
  // The next transaction's block gets the current time (Anvil only mines on demand, so the latest block can be
  // old), so the cooldown is compared with the clock, ticking every second.
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    const timer = setInterval(tick, 1000);
    const first = setTimeout(tick, 0);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
    };
  }, []);
  const waitSeconds = now > 0 ? Math.max(0, readyAt - now) : 0;

  const pct = preset === "custom" ? 0 : Number(preset) / 100;
  const lo = preset === "custom" ? Number(low) : pool.basePriceUsd * (1 - pct);
  const hi = preset === "custom" ? Number(high) : pool.basePriceUsd * (1 + pct);
  const rangeOk = lo > 0 && hi > lo;
  const ticks = rangeOk ? rangeTicks(lo, hi, pool) : undefined;
  const slip = Number(slippage);
  const containsPrice = rangeOk && pool.basePriceUsd >= lo && pool.basePriceUsd < hi;
  const same = ticks && ticks.tickLower === row.tickLower && ticks.tickUpper === row.tickUpper;

  let problem: string | null = null;
  if (!rangeOk) problem = "Set a range: the low price must be below the high price.";
  else if (!containsPrice) problem = "The new range has to include today's price.";
  else if (same) problem = "That's the range you already have.";
  else if (!(slip >= 0 && slip <= 50)) problem = "Slippage must be between 0% and 50%.";
  else if (waitSeconds > 0) problem = `Cooldown: you can rebalance again in ${Math.ceil(waitSeconds / 60)} min.`;

  async function rebalance() {
    if (!deployment || !ticks) return;
    const mix = unitMix(pool, ticks.tickLower, ticks.tickUpper);
    const expected = mix.unitUsd > 0 ? BigInt(Math.floor((row.sizeUsd / mix.unitUsd) * 1e18)) : 0n;
    const minLiquidity = (expected * BigInt(Math.round((100 - slip) * 100))) / 10_000n;
    await tx.run({ pending: "Rebalancing everyone…", done: "Rebalanced", doneDetail: `New range ${formatUsd(lo)} to ${formatUsd(hi)}.` }, () =>
      writeContractAsync({
        address: deployment.router,
        abi: syndicateRouterAbi,
        functionName: "rebalance",
        args: [row.id, ticks.tickLower, ticks.tickUpper, minLiquidity],
        chainId,
      }),
    );
  }

  return (
    <Card title="Rebalance everyone" id="rebalance">
      <ToggleGroup
        aria-label="New range"
        value={[preset]}
        onValueChange={(v) => {
          const p = v[0] as typeof preset | undefined;
          if (!p) return;
          if (p === "custom" && !low) {
            setLow(String(Math.round(pool.basePriceUsd * 0.9)));
            setHigh(String(Math.round(pool.basePriceUsd * 1.1)));
          }
          setPreset(p);
        }}
        className="flex-wrap"
      >
        {(["5", "10", "20"] as const).map((p) => (
          <ToggleGroupItem key={p} value={p} variant="chip" size="sm" className="h-9 px-4">
            ±{p}%
          </ToggleGroupItem>
        ))}
        <ToggleGroupItem value="custom" variant="chip" size="sm" className="h-9 px-4">
          Custom
        </ToggleGroupItem>
      </ToggleGroup>
      {preset === "custom" && (
        <div className="grid grid-cols-2 items-end gap-3">
          {[
            ["rb-low", "New low", low, setLow],
            ["rb-high", "New high", high, setHigh],
          ].map(([id, label, value, set]) => (
            <Field key={id as string}>
              <FieldLabel htmlFor={id as string}>{label as string}</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>$</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput id={id as string} inputMode="decimal" value={value as string} onChange={(e) => (set as (v: string) => void)(e.target.value)} />
              </InputGroup>
            </Field>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className="text-[13px] text-muted-foreground">Now</span>
        <RangeBar low={row.rangeLowUsd} high={row.rangeHighUsd} price={pool.basePriceUsd} symbol={pool.baseToken.symbol} />
      </div>
      {rangeOk && (
        <div className="flex flex-col gap-1">
          <span className="text-[13px] text-muted-foreground">After</span>
          <RangeBar low={lo} high={hi} price={pool.basePriceUsd} symbol={pool.baseToken.symbol} />
        </div>
      )}
      <Field className="max-w-[50%]">
        <FieldLabel htmlFor="rb-slippage">Max slippage</FieldLabel>
        <InputGroup>
          <InputGroupInput id="rb-slippage" inputMode="decimal" value={slippage} onChange={(e) => setSlippage(e.target.value)} />
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </Field>
      <p className="text-[13px] text-muted-foreground">
        Allowed when the new range includes today&apos;s price, {Math.round(cooldown / 60)} {Math.round(cooldown / 60) === 1 ? "minute has" : "minutes have"} passed since the last rebalance, and the
        price is within 2% of where this block began. Shares don&apos;t change: every follower moves with you.
      </p>
      {problem && <FieldError>{problem}</FieldError>}
      <TxButton tx={tx} label="Rebalance" disabled={Boolean(problem)} onClick={rebalance} />
    </Card>
  );
}

/** Public terms for followers who join from now on; existing followers keep their fee. */
export function TermsCard({ row }: { row: SyndicateRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const [fee, setFee] = useState(String(row.feeBps / 100));
  const [minJoin, setMinJoin] = useState(String(Math.round(row.minJoinUsd)));
  const feeN = Number(fee);
  const minN = Number(minJoin.replaceAll(",", ""));
  const problem = !(feeN >= 0 && feeN <= 100) ? "The fee must be between 0% and 100%." : !(minN >= 0) ? "Set a minimum (0 for none)." : null;
  const unchanged = Math.round(feeN * 100) === row.feeBps && Math.abs(minN - row.minJoinUsd) < 1;

  return (
    <Card title="Public terms">
      <div className="grid grid-cols-2 items-end gap-3">
        <Field>
          <FieldLabel htmlFor="terms-fee">Fee for new followers</FieldLabel>
          <InputGroup>
            <InputGroupInput id="terms-fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="terms-min">Minimum join</FieldLabel>
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText>$</InputGroupText>
            </InputGroupAddon>
            <InputGroupInput id="terms-min" inputMode="decimal" value={minJoin} onChange={(e) => setMinJoin(e.target.value)} />
          </InputGroup>
        </Field>
      </div>
      <p className="text-[13px] text-muted-foreground">Followers already in keep the fee they joined with.</p>
      {problem && <FieldError>{problem}</FieldError>}
      <TxButton
        tx={tx}
        variant="outline"
        label="Update terms"
        disabled={Boolean(problem) || unchanged}
        onClick={() =>
          deployment &&
          tx.run({ pending: "Updating your terms…", done: "Terms updated", doneDetail: `New followers pay ${feeN}%.` }, () =>
            writeContractAsync({
              address: deployment.router,
              abi: syndicateRouterAbi,
              functionName: "setPublicTerms",
              args: [row.id, { cutBps: Math.round(feeN * 100), minJoinValue: usdToToken1(minN, row.pool) }],
              chainId,
            }),
          )
        }
      />
    </Card>
  );
}

/** The manager's fee from each follower, collected from all of them in one transaction (settleMany). */
export function FeesCard({ row, followers }: { row: SyndicateRow; followers: Address[] }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const { pool } = row;
  const reads = useReadContracts({
    contracts: deployment
      ? followers.flatMap((f) => [
          { address: deployment.router, abi: syndicateRouterAbi, functionName: "getPendingLeaderCut", args: [row.id, f], chainId } as const,
          { address: deployment.router, abi: syndicateRouterAbi, functionName: "getFollower", args: [row.id, f], chainId } as const,
        ])
      : [],
    query: { enabled: Boolean(deployment && followers.length), refetchInterval: 5_000 },
  });
  const perShareUsd = row.totalShares > 0n ? row.sizeUsd / Number(row.totalShares) : 0;
  const rows = followers.map((address, i) => {
    const cut = reads.data?.[i * 2]?.result as readonly [bigint, bigint] | undefined;
    const f = reads.data?.[i * 2 + 1]?.result as { shares: bigint; cutBps: number } | undefined;
    const cutUsd = cut
      ? Number(formatUnits(cut[0], pool.token0.decimals)) * pool.usdPerToken0 + Number(formatUnits(cut[1], pool.token1.decimals)) * pool.usdPerToken1
      : 0;
    return { address, cutUsd, feeBps: f?.cutBps ?? 0, stakeUsd: f ? Number(f.shares) * perShareUsd : 0 };
  });
  const total = rows.reduce((s, r) => s + r.cutUsd, 0);

  return (
    <Card title={<span className="flex items-center justify-between gap-3">Fees from followers <span className="font-heading text-xl font-medium text-highlight">{formatUsd(total)}</span></span>}>
      {followers.length === 0 ? (
        <p className="text-muted-foreground">No followers yet. When people join, your fee from each of them shows up here.</p>
      ) : (
        <>
          <Paged items={rows}>
          {(visible) => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Follower</TableHead>
                <TableHead>Fee</TableHead>
                <TableHead>Stake</TableHead>
                <TableHead className="text-right">Your cut</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.address}>
                  <TableCell>{shortAddress(r.address)}</TableCell>
                  <TableCell className="text-muted-foreground">{formatBps(r.feeBps)}</TableCell>
                  <TableCell>{formatUsd(r.stakeUsd)}</TableCell>
                  <TableCell className={cn("text-right font-heading font-medium", r.cutUsd >= 0.005 ? "text-highlight" : "text-muted-foreground")}>
                    {formatUsd(r.cutUsd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          )}
          </Paged>
          <TxButton
            tx={tx}
            label={`Collect all ${formatUsd(total)}`}
            disabled={total < DUST_USD}
            onClick={() =>
              deployment &&
              tx.run({ pending: "Collecting your fees…", done: "Fees collected", doneDetail: "They're in your balance. Withdraw with Claim all." }, () =>
                writeContractAsync({ address: deployment.router, abi: syndicateRouterAbi, functionName: "settleMany", args: [row.id, followers], chainId }),
              )
            }
          />
          <p className="text-[13px] text-muted-foreground">
            One transaction for all {followers.length} followers. Also collected automatically whenever a follower adds more or leaves. Fees still
            in the pool appear after anyone collects them.
          </p>
        </>
      )}
    </Card>
  );
}

/** Close the Syndicate: the manager is paid now; followers collect whenever they like. */
export function CloseCard({ row }: { row: SyndicateRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 border-t pt-6">
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">Close Syndicate {row.id.toString()}</span>
        <span className="text-[13px] text-muted-foreground">You&apos;re paid out now. Followers collect theirs whenever they like.</span>
      </div>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger render={<Button variant="destructive" />}>Close Syndicate</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl">Close Syndicate {row.id.toString()}?</AlertDialogTitle>
            <AlertDialogDescription>
              You&apos;re paid out now, about {formatUsd(row.managerUsd)} for your {Math.round(row.managerPct)}%. Every follower collects their share
              whenever they like. Your profile records it as closed by you, with its result against holding. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel render={<Button variant="outline" />}>Keep it open</AlertDialogCancel>
            <TxButton
              tx={tx}
              variant="destructive"
              label="Close Syndicate"
              onClick={async () => {
                if (!deployment) return;
                const ok = await tx.run({ pending: "Closing…", done: `Syndicate ${row.id} closed`, doneDetail: "Your payout is in your balance." }, () =>
                  writeContractAsync({ address: deployment.router, abi: syndicateRouterAbi, functionName: "leaderClose", args: [row.id], chainId }),
                );
                if (ok) setOpen(false);
              }}
            />
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
