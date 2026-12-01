"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useChainId, usePublicClient } from "wagmi";

import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { getDeployment } from "@/config/deployments";
import { syndicateRouterAbi } from "@/generated/contracts";
import type { SyndicateRow } from "@/hooks/use-market";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { useWriteContract } from "@/hooks/use-write-contract";
import { approvalStep } from "@/lib/flow-steps";
import { formatUsd } from "@/lib/format";
import { parseAmount, toInput, unitMix } from "@/lib/setup";

/**
 * The manager tops up their own Syndicate. Same `join` as followers, but exempt from fees and the minimum.
 * Amounts are entered in the range's exact mix (typing one fills the other), so nothing needs swapping.
 */
export function AddCapitalDialog({ row }: { row: SyndicateRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const client = usePublicClient({ chainId });
  const { address: account } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  const [open, setOpen] = useState(false);
  const [input0, setInput0] = useState("");
  const [input1, setInput1] = useState("");
  const { pool } = row;
  const { token0, token1 } = pool;
  const mix = unitMix(pool, row.tickLower, row.tickUpper);
  const wallet = useWalletTokens([token0, token1], deployment?.router);

  const p0 = parseAmount(input0, token0.decimals);
  const p1 = parseAmount(input1, token1.decimals);
  const a0 = p0 > 0n ? p0 : 0n;
  const a1 = p1 > 0n ? p1 : 0n;
  const usd = Number(formatUnits(a0, token0.decimals)) * pool.usdPerToken0 + Number(formatUnits(a1, token1.decimals)) * pool.usdPerToken1;
  const managerAfter = row.managerUsd + usd;
  const sizeAfter = row.sizeUsd + usd;
  const roomAfter = row.floorPct > 0 ? managerAfter / (row.floorPct / 100) - sizeAfter : 0;
  const problem = a0 > wallet[0].balance || a1 > wallet[1].balance ? "Not enough tokens in your wallet." : null;
  const needs0 = a0 > 0n && wallet[0].allowance < a0;
  const needs1 = a1 > 0n && wallet[1].allowance < a1;

  function on0(v: string) {
    setInput0(v);
    const a = parseAmount(v, token0.decimals);
    if (a > 0n && mix.amount0 > 0n) setInput1(toInput((a * mix.amount1) / mix.amount0, token1.decimals, token1.decimals > 6 ? 6 : 2));
    else if (a === 0n) setInput1("");
  }
  function on1(v: string) {
    setInput1(v);
    const a = parseAmount(v, token1.decimals);
    if (a > 0n && mix.amount1 > 0n) setInput0(toInput((a * mix.amount0) / mix.amount1, token0.decimals, token0.decimals > 6 ? 6 : 2));
    else if (a === 0n) setInput0("");
  }

  const plan = [needs0 && `allow ${token0.symbol}`, needs1 && `allow ${token1.symbol}`, "add the capital"].filter((s): s is string => Boolean(s));

  function submit() {
    if (!deployment || !client || !account) return;
    const [amount0, amount1, room] = [a0, a1, roomAfter];
    const spender = { spender: deployment.router, spenderName: "the Syndicate router", chainId, write: writeContractAsync };
    const steps: FlowStep[] = [];
    if (needs0) steps.push(approvalStep({ token: token0, amount: amount0, ...spender }));
    if (needs1) steps.push(approvalStep({ token: token1, amount: amount1, ...spender }));
    steps.push({
      label: "Add capital",
      detail: `Adds ${formatUsd(usd)} of your own to Syndicate ${row.id}, in the range's mix. Room for followers grows to about ${formatUsd(Math.max(0, room))}.`,
      pending: "Adding capital…",
      send: async () => {
        const { result } = await client.simulateContract({
          account,
          address: deployment.router,
          abi: syndicateRouterAbi,
          functionName: "join",
          args: [row.id, { amount0, amount1, minShares: 0n, maxCutBps: 10_000 }],
        });
        return writeContractAsync({
          address: deployment.router,
          abi: syndicateRouterAbi,
          functionName: "join",
          args: [row.id, { amount0, amount1, minShares: (result * 995n) / 1000n, maxCutBps: 10_000 }],
          chainId,
        });
      },
    });
    // Several transactions: this form hands over to the steps dialog. One: it stays open with the button's state.
    if (steps.length > 1) setOpen(false);
    void flow.start({
      title: "Add capital",
      done: "Capital added",
      doneDetail: `Room for followers is now about ${formatUsd(Math.max(0, room))}.`,
      steps,
      onDone: () => {
        setOpen(false);
        setInput0("");
        setInput1("");
      },
    });
  }

  const field = (which: 0 | 1) => {
    const t = which === 0 ? token0 : token1;
    return (
      <Field>
        <FieldLabel htmlFor={`add-${which}`}>{t.symbol}</FieldLabel>
        <InputGroup className="h-12">
          <InputGroupInput
            id={`add-${which}`}
            inputMode="decimal"
            placeholder="0.0"
            className="font-heading text-xl"
            value={which === 0 ? input0 : input1}
            onChange={(e) => (which === 0 ? on0(e.target.value) : on1(e.target.value))}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>{t.symbol}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <FieldDescription>
          Wallet: {Number(formatUnits(wallet[which].balance, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: t.decimals > 6 ? 4 : 2 })}
        </FieldDescription>
      </Field>
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="outline" size="sm" />}>Add capital</DialogTrigger>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="text-2xl">Add capital</DialogTitle>
            <DialogDescription>More of your own money raises your share and the room for followers. No fee: it&apos;s your Syndicate.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            {field(0)}
            {field(1)}
          </div>
          <p className="text-[13px] text-muted-foreground">Typing one amount fills the other in the range&apos;s mix, so nothing is swapped.</p>
          <div className="flex flex-col gap-2 rounded-xl bg-muted p-4 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Adding</span>
              <span>{formatUsd(usd)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Your share</span>
              <span>
                {Math.round(row.managerPct)}% to about {sizeAfter > 0 ? Math.round((managerAfter / sizeAfter) * 100) : 0}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Room for followers</span>
              <span>
                {formatUsd(row.roomUsd)} to about {formatUsd(Math.max(0, roomAfter))}
              </span>
            </div>
          </div>
          {problem && <FieldError>{problem}</FieldError>}
          <DialogFooter>
            <div className="flex w-full flex-col gap-2">
              <FlowButton flow={flow} className="w-full" label="Add capital" disabled={usd <= 0 || Boolean(problem)} onClick={submit} />
              {usd > 0 && !problem && <FlowPlan steps={plan} />}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <TxFlowDialog flow={flow} />
    </>
  );
}
