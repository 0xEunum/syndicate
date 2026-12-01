"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useMemo, useState } from "react";
import { erc20Abi, formatUnits, parseUnits } from "viem";
import { useAccount, useChainId, usePublicClient, useReadContracts } from "wagmi";

import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDeployment } from "@/config/deployments";
import { syndicateRouterAbi } from "@/generated/contracts";
import type { SyndicateRow } from "@/hooks/use-market";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useWriteContract } from "@/hooks/use-write-contract";
import { approvalStep } from "@/lib/flow-steps";
import { formatBps, formatUsd } from "@/lib/format";
import { amountsForLiquidity, sqrtPriceAtTick } from "@/lib/uniswap";

type Pay = "0" | "1" | "both";
const BPS = 10_000n;

function parseAmount(value: string, decimals: number): bigint {
  if (!value.trim()) return 0n;
  try {
    return parseUnits(value.replaceAll(",", "").trim() as `${number}`, decimals);
  } catch {
    return -1n; // not a number
  }
}

/** Token amount for an input field: at most `places` decimals, no trailing zeros. */
function toInput(raw: bigint, decimals: number, places: number) {
  const [whole, frac = ""] = formatUnits(raw, decimals).split(".");
  const cut = frac.slice(0, places).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

export function JoinPanel({ row }: { row: SyndicateRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const client = usePublicClient({ chainId });
  const { address: account, isConnected } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();

  const { token0, token1, usdPerToken0, usdPerToken1 } = row.pool;
  const [pay, setPay] = useState<Pay>(token1.symbol.toUpperCase().includes("USD") ? "1" : "0");
  const [input0, setInput0] = useState("");
  const [input1, setInput1] = useState("");
  // In "Both" mode, typing one amount fills the other with the range's exact mix (no swap needed, cheapest).
  const [matchMix, setMatchMix] = useState(true);

  // The range's token mix at today's price: amounts held by one unit of liquidity.
  const unit = useMemo(
    () =>
      amountsForLiquidity(row.pool.sqrtPriceX96, sqrtPriceAtTick(row.tickLower), sqrtPriceAtTick(row.tickUpper), 10n ** 18n),
    [row.pool.sqrtPriceX96, row.tickLower, row.tickUpper],
  );
  const unitUsd0 = Number(formatUnits(unit.amount0, row.pool.token0.decimals)) * row.pool.usdPerToken0;
  const unitUsd1 = Number(formatUnits(unit.amount1, row.pool.token1.decimals)) * row.pool.usdPerToken1;
  const mixPct0 = unitUsd0 + unitUsd1 > 0 ? (unitUsd0 / (unitUsd0 + unitUsd1)) * 100 : 50;

  function onAmount0(value: string) {
    setInput0(value);
    if (pay !== "both" || !matchMix) return;
    const a = parseAmount(value, row.pool.token0.decimals);
    if (a <= 0n || unit.amount0 === 0n) return setInput1(a === 0n ? "" : input1);
    setInput1(toInput((a * unit.amount1) / unit.amount0, row.pool.token1.decimals, row.pool.token1.decimals > 6 ? 6 : 2));
  }

  function onAmount1(value: string) {
    setInput1(value);
    if (pay !== "both" || !matchMix) return;
    const a = parseAmount(value, row.pool.token1.decimals);
    if (a <= 0n || unit.amount1 === 0n) return setInput0(a === 0n ? "" : input0);
    setInput0(toInput((a * unit.amount0) / unit.amount1, row.pool.token0.decimals, row.pool.token0.decimals > 6 ? 6 : 2));
  }
  const [slippage, setSlippage] = useState("0.5");

  const router = deployment?.router;
  const reads = useReadContracts({
    contracts:
      account && router
        ? [
            { address: token0.address, abi: erc20Abi, functionName: "balanceOf", args: [account], chainId },
            { address: token1.address, abi: erc20Abi, functionName: "balanceOf", args: [account], chainId },
            { address: token0.address, abi: erc20Abi, functionName: "allowance", args: [account, router], chainId },
            { address: token1.address, abi: erc20Abi, functionName: "allowance", args: [account, router], chainId },
            { address: router, abi: syndicateRouterAbi, functionName: "getFollower", args: [row.id, account], chainId },
          ]
        : [],
    query: { enabled: Boolean(account && router), refetchInterval: 4_000 },
  });
  const balance0 = (reads.data?.[0]?.result as bigint | undefined) ?? 0n;
  const balance1 = (reads.data?.[1]?.result as bigint | undefined) ?? 0n;
  const allowance0 = (reads.data?.[2]?.result as bigint | undefined) ?? 0n;
  const allowance1 = (reads.data?.[3]?.result as bigint | undefined) ?? 0n;
  const follower = reads.data?.[4]?.result as { shares: bigint; cutBps: number } | undefined;
  const isFollower = Boolean(follower && follower.shares > 0n);

  const amount0 = pay === "1" ? 0n : parseAmount(input0, token0.decimals);
  const amount1 = pay === "0" ? 0n : parseAmount(input1, token1.decimals);
  const invalidNumber = amount0 < 0n || amount1 < 0n;
  const a0 = amount0 > 0n ? amount0 : 0n;
  const a1 = amount1 > 0n ? amount1 : 0n;
  const usd0 = Number(formatUnits(a0, token0.decimals)) * usdPerToken0;
  const usd1 = Number(formatUnits(a1, token1.decimals)) * usdPerToken1;
  const depositUsd = usd0 + usd1;
  const sharePct = depositUsd > 0 ? (depositUsd / (row.sizeUsd + depositUsd)) * 100 : 0;
  const slippageBps = BigInt(Math.round(Number(slippage) * 100));

  const problem = useMemo(() => {
    if (invalidNumber) return "Enter a number.";
    if (a0 === 0n && a1 === 0n) return null;
    if (isConnected && a0 > balance0) return `Not enough ${token0.symbol} in your wallet.`;
    if (isConnected && a1 > balance1) return `Not enough ${token1.symbol} in your wallet.`;
    if (depositUsd < row.minJoinUsd) return `The minimum to join is ${formatUsd(row.minJoinUsd)}.`;
    if (depositUsd > row.roomUsd) return `Only ${formatUsd(row.roomUsd)} of room is left in this Syndicate.`;
    if (!(Number(slippage) >= 0 && Number(slippage) <= 50)) return "Slippage must be between 0% and 50%.";
    return null;
  }, [invalidNumber, a0, a1, isConnected, balance0, balance1, token0, token1, depositUsd, row, slippage]);

  const needsApproval0 = a0 > 0n && allowance0 < a0;
  const needsApproval1 = a1 > 0n && allowance1 < a1;
  const ready = (a0 > 0n || a1 > 0n) && !problem;

  const plan = [needsApproval0 && `allow ${token0.symbol}`, needsApproval1 && `allow ${token1.symbol}`, isFollower ? "add to your stake" : "join"].filter(
    (s): s is string => Boolean(s),
  );

  function join() {
    if (!router || !client || !account) return;
    // A follower's fee is locked at their first join; top-ups keep it, so the limit only matters the first time.
    // New followers lock the fee they see; if the manager raises it before this lands, the join reverts.
    const maxCutBps = isFollower ? 10_000 : row.feeBps;
    const [amount0, amount1, slip] = [a0, a1, slippageBps];
    const spender = { spender: router, spenderName: "the Syndicate router", chainId, write: writeContractAsync };
    const steps: FlowStep[] = [];
    if (needsApproval0) steps.push(approvalStep({ token: token0, amount: amount0, ...spender }));
    if (needsApproval1) steps.push(approvalStep({ token: token1, amount: amount1, ...spender }));
    steps.push({
      label: isFollower ? "Add to your stake" : `Join Syndicate ${row.id}`,
      detail: isFollower
        ? `Adds about ${formatUsd(depositUsd)} to your stake. Your ${formatBps(follower?.cutBps ?? row.feeBps)} fee stays locked.`
        : `Adds about ${formatUsd(depositUsd)} for about ${sharePct.toFixed(1)}% of the position, at a ${formatBps(row.feeBps)} fee locked for you.`,
      pending: "Joining…",
      send: async () => {
        // Simulate first to learn the exact shares, then protect them with the slippage limit. Runs when this
        // step starts, so it sees the approvals above.
        const { result: expectedShares } = await client.simulateContract({
          account,
          address: router,
          abi: syndicateRouterAbi,
          functionName: "join",
          args: [row.id, { amount0, amount1, minShares: 0n, maxCutBps }],
        });
        const minShares = (expectedShares * (BPS - slip)) / BPS;
        return writeContractAsync({
          address: router,
          abi: syndicateRouterAbi,
          functionName: "join",
          args: [row.id, { amount0, amount1, minShares, maxCutBps }],
          chainId,
        });
      },
    });
    void flow.start({
      title: isFollower ? "Add to your stake" : `Join Syndicate ${row.id}`,
      done: isFollower ? "Added to your stake" : `Joined Syndicate ${row.id}`,
      doneDetail: `About ${sharePct.toFixed(1)}% share. Your fees build up from now; collect them any time in your Portfolio.`,
      steps,
      onDone: () => {
        setInput0("");
        setInput1("");
      },
    });
  }

  const stakeUsd = follower && row.totalShares > 0n ? (Number(follower.shares) / Number(row.totalShares)) * row.sizeUsd : 0;
  const showToken0 = pay !== "1";
  const showToken1 = pay !== "0";

  let action: React.ReactNode;
  if (!isConnected) {
    action = (
      <ConnectButton.Custom>
        {({ openConnectModal }) => (
          <Button size="lg" className="w-full" onClick={openConnectModal}>
            Connect wallet to join
          </Button>
        )}
      </ConnectButton.Custom>
    );
  } else {
    action = (
      <>
        <FlowButton flow={flow} className="w-full" label={isFollower ? "Add to my stake" : "Join Syndicate"} disabled={!ready} onClick={join} />
        {ready && <FlowPlan steps={plan} />}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-[28px] font-semibold">{isFollower ? "Your stake" : "Join this Syndicate"}</h2>

      {isFollower && follower ? (
        <div className="flex flex-col gap-2 rounded-xl bg-muted p-4">
          <Row label="You're in" value={`${formatUsd(stakeUsd)}, ${((Number(follower.shares) / Number(row.totalShares)) * 100).toFixed(1)}%`} />
          <Row label="Your fee" value={`${formatBps(follower.cutBps)}, locked`} />
          <p className="text-[13px] text-muted-foreground">
            Adding more keeps your {formatBps(follower.cutBps)}, whatever the public fee is now.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-muted px-4 py-3">
            <div className="text-[13px] text-muted-foreground">Fee for new followers</div>
            <div className="font-heading text-[22px] font-medium">{formatBps(row.feeBps)}</div>
          </div>
          <div className="rounded-xl bg-muted px-4 py-3">
            <div className="text-[13px] text-muted-foreground">Minimum join</div>
            <div className="font-heading text-[22px] font-medium">{formatUsd(row.minJoinUsd)}</div>
          </div>
          <p className="col-span-2 text-[13px] text-muted-foreground">
            You&apos;ll pay {formatBps(row.feeBps)} of your fees, locked for as long as you stay. Want a different fee?{" "}
            <Link href="/orders/new" className="text-foreground underline underline-offset-2">
              Post an order with your own terms
            </Link>
            .
          </p>
        </div>
      )}

      <FieldGroup className="gap-4">
        <ToggleGroup aria-label="Pay with" value={[pay]} onValueChange={(v) => v[0] && setPay(v[0] as Pay)} className="flex-wrap">
          <ToggleGroupItem value="0" variant="chip" size="sm" className="h-9 px-4">
            {token0.symbol}
          </ToggleGroupItem>
          <ToggleGroupItem value="1" variant="chip" size="sm" className="h-9 px-4">
            {token1.symbol}
          </ToggleGroupItem>
          <ToggleGroupItem value="both" variant="chip" size="sm" className="h-9 px-4">
            Both
          </ToggleGroupItem>
        </ToggleGroup>

        {showToken0 && (
          <Field data-invalid={amount0 < 0n || (isConnected && a0 > balance0) || undefined}>
            <FieldLabel htmlFor="join-amount0">You deposit</FieldLabel>
            <InputGroup className="h-14">
              <InputGroupInput
                id="join-amount0"
                inputMode="decimal"
                placeholder="0.0"
                value={input0}
                onChange={(e) => onAmount0(e.target.value)}
                className="font-heading text-2xl"
                aria-invalid={amount0 < 0n || (isConnected && a0 > balance0) || undefined}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>{token0.symbol}</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>
              {a0 > 0n && <span className="text-foreground">≈ {formatUsd(usd0)}. </span>}
              {isConnected &&
                `Wallet: ${Number(formatUnits(balance0, token0.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${token0.symbol}`}
            </FieldDescription>
          </Field>
        )}
        {showToken1 && (
          <Field data-invalid={amount1 < 0n || (isConnected && a1 > balance1) || undefined}>
            <FieldLabel htmlFor="join-amount1">{showToken0 ? "And" : "You deposit"}</FieldLabel>
            <InputGroup className="h-14">
              <InputGroupInput
                id="join-amount1"
                inputMode="decimal"
                placeholder="0.0"
                value={input1}
                onChange={(e) => onAmount1(e.target.value)}
                className="font-heading text-2xl"
                aria-invalid={amount1 < 0n || (isConnected && a1 > balance1) || undefined}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText>{token1.symbol}</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>
              {a1 > 0n && <span className="text-foreground">≈ {formatUsd(usd1)}. </span>}
              {isConnected &&
                `Wallet: ${Number(formatUnits(balance1, token1.decimals)).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${token1.symbol}`}
            </FieldDescription>
          </Field>
        )}
        {pay === "both" ? (
          <Field orientation="horizontal" className="-mt-1 items-start gap-3">
            <Switch id="join-match" checked={matchMix} onCheckedChange={setMatchMix} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="join-match" className="font-normal">
                Match the range&apos;s mix
              </FieldLabel>
              <FieldDescription>
                Right now this range holds about {Math.round(mixPct0)}% {token0.symbol} and {Math.round(100 - mixPct0)}%{" "}
                {token1.symbol} by value.{" "}
                {matchMix
                  ? "Deposit in that mix and nothing needs swapping, so you pay no swap fee."
                  : "Any mix works: the difference is swapped in the pool, and you pay the 0.3% fee on that part."}
              </FieldDescription>
            </div>
          </Field>
        ) : (
          <p className="-mt-1 text-[13px] text-muted-foreground">
            Part of it is swapped in the pool so it fits the range ({Math.round(mixPct0)}% {token0.symbol}, {Math.round(100 - mixPct0)}%{" "}
            {token1.symbol} right now). You pay the 0.3% pool fee on the swapped part.
          </p>
        )}

        <Field className="max-w-[50%]">
          <FieldLabel htmlFor="join-slippage">Max slippage</FieldLabel>
          <InputGroup>
            <InputGroupInput id="join-slippage" inputMode="decimal" value={slippage} onChange={(e) => setSlippage(e.target.value)} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        <p className="-mt-1 text-[13px] text-muted-foreground">
          {isFollower
            ? "If the price moves more than this before your deposit lands, nothing happens."
            : `You lock in today's ${formatBps(row.feeBps)}. If the manager raises it before your join lands, or the price moves more than this, nothing happens.`}
        </p>
      </FieldGroup>

      <Separator />
      <div className="flex flex-col gap-2.5">
        <Row label="Worth about" value={formatUsd(depositUsd)} />
        <Row label="Your share" value={depositUsd > 0 ? `about ${sharePct.toFixed(1)}%` : "—"} />
        <Row
          label="You keep of your fees"
          value={`${100 - (isFollower && follower ? follower.cutBps : row.feeBps) / 100}%, locked`}
        />
        <Row label="Room left after you" value={formatUsd(Math.max(0, row.roomUsd - depositUsd))} />
      </div>

      {problem && <FieldError>{problem}</FieldError>}
      {action}
      <TxFlowDialog flow={flow} />

      <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[13px] text-muted-foreground">
        <li>
          Leave any time, fully or partly, from{" "}
          <Link href="/portfolio" className="underline underline-offset-2">
            Portfolio
          </Link>
          . You get your share of the position as it is then, in both tokens, plus your fees.
        </li>
        <li>Same range, same price risk as the manager.</li>
      </ul>
    </div>
  );
}
