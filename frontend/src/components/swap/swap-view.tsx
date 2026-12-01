"use client";

import { useQuery } from "@tanstack/react-query";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { ArrowDownUpIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useChainId, usePublicClient } from "wagmi";

import { LiquidityChart } from "@/components/liquidity-chart";
import { PoolSelect, sortPools } from "@/components/pool-select";
import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { demoPoolKey, getDeployment } from "@/config/deployments";
import { poolSwapTestAbi } from "@/generated/contracts";
import { useMarket, type PoolPricing, type SyndicateRow } from "@/hooks/use-market";
import { usePoolReader } from "@/hooks/use-pool-reader";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { useWriteContract } from "@/hooks/use-write-contract";
import { approvalStep } from "@/lib/flow-steps";
import { formatPrice, formatToken, formatUsd } from "@/lib/format";
import { parseAmount } from "@/lib/setup";
import { estimateSwap, poolIdOf, splitBalanceDelta, token0PriceInToken1 } from "@/lib/uniswap";

const MIN_SQRT_LIMIT = 4295128740n; // TickMath.MIN_SQRT_PRICE + 1
const MAX_SQRT_LIMIT = 1461446703485210103287273052203988822378723970341n; // TickMath.MAX_SQRT_PRICE − 1

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

function SwapCard({ pool }: { pool: PoolPricing }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const client = usePublicClient({ chainId });
  const reader = usePoolReader();
  const { address: account, isConnected } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  const [sellBase, setSellBase] = useState(false);
  const [input, setInput] = useState("");
  const [slippage, setSlippage] = useState("0.5");

  const poolId = poolIdOf(pool.key);
  // The live price and liquidity (not the block-start snapshot): this is what the swap will actually meet.
  const live = useQuery({
    queryKey: ["pool-live", chainId, poolId],
    enabled: Boolean(reader),
    refetchInterval: 4_000,
    queryFn: () => reader!.state(poolId),
  });

  const tokenIn = sellBase ? pool.baseToken : pool.quoteToken;
  const tokenOut = sellBase ? pool.quoteToken : pool.baseToken;
  const zeroForOne = tokenIn.address.toLowerCase() === pool.key.currency0.toLowerCase();
  const usdIn = zeroForOne ? pool.usdPerToken0 : pool.usdPerToken1;
  const usdOut = zeroForOne ? pool.usdPerToken1 : pool.usdPerToken0;
  const [wallet] = useWalletTokens([tokenIn], deployment?.swapRouter);
  const raw = parseAmount(input, tokenIn.decimals);
  const amountIn = raw > 0n ? raw : 0n;
  const slip = Number(slippage);

  const estimate = live.data ? estimateSwap({ sqrtPriceX96: live.data.sqrtPriceX96, liquidity: live.data.liquidity, fee: pool.key.fee }, zeroForOne, amountIn) : undefined;
  // Slippage as Uniswap's price limit: the swap stops at this price instead of filling worse.
  const sqrtLimit = live.data
    ? (() => {
        const factor = Math.sqrt(zeroForOne ? 1 - slip / 100 : 1 + slip / 100);
        const limit = (live.data.sqrtPriceX96 * BigInt(Math.round(factor * 1e9))) / 1_000_000_000n;
        return zeroForOne ? (limit > MIN_SQRT_LIMIT ? limit : MIN_SQRT_LIMIT) : limit < MAX_SQRT_LIMIT ? limit : MAX_SQRT_LIMIT;
      })()
    : undefined;

  const approved = amountIn > 0n && wallet.allowance >= amountIn;
  // Once approved, quote exactly by simulating the real swap.
  const exact = useQuery({
    queryKey: ["swap-quote", chainId, poolId, zeroForOne, amountIn.toString(), sqrtLimit?.toString()],
    enabled: Boolean(client && deployment && account && approved && sqrtLimit && amountIn <= wallet.balance),
    queryFn: async () => {
      const { result } = await client!.simulateContract({
        account: account!,
        address: deployment!.swapRouter,
        abi: poolSwapTestAbi,
        functionName: "swap",
        args: [pool.key, { zeroForOne, amountSpecified: -amountIn, sqrtPriceLimitX96: sqrtLimit! }, { takeClaims: false, settleUsingBurn: false }, "0x"],
      });
      const d = splitBalanceDelta(result);
      return { out: zeroForOne ? d.amount1 : d.amount0, spent: -(zeroForOne ? d.amount0 : d.amount1) };
    },
  });

  const amountOut = exact.data?.out ?? estimate?.amountOut ?? 0n;
  const partial = exact.data && exact.data.spent < amountIn;
  const priceNow = live.data ? token0PriceInToken1(live.data.sqrtPriceX96, pool.token0.decimals, pool.token1.decimals) : 0;
  const priceAfter = estimate ? token0PriceInToken1(estimate.sqrtPriceAfter, pool.token0.decimals, pool.token1.decimals) : 0;
  const impactPct = priceNow > 0 && amountIn > 0n ? ((priceAfter - priceNow) / priceNow) * 100 : 0;
  const feeIn = (amountIn * BigInt(pool.key.fee)) / 1_000_000n;
  const valueIn = Number(formatUnits(amountIn, tokenIn.decimals)) * usdIn;

  let problem: string | null = null;
  if (raw < 0n) problem = "Enter a number.";
  else if (isConnected && amountIn > wallet.balance) problem = `Not enough ${tokenIn.symbol} in your wallet.`;
  else if (!(slip > 0 && slip <= 50)) problem = "Slippage must be above 0% and at most 50%.";
  else if (Math.abs(impactPct) > slip) problem = `This would move the price about ${Math.abs(impactPct).toFixed(2)}%, more than your ${slip}% limit, so only part would fill. Raise the limit or swap less.`;

  function swap() {
    if (!deployment || !sqrtLimit) return;
    const [amount, limit, outText] = [amountIn, sqrtLimit, formatToken(amountOut, tokenOut.decimals, tokenOut.symbol)];
    const inText = formatToken(amount, tokenIn.decimals, tokenIn.symbol);
    const steps: FlowStep[] = [];
    if (!approved) {
      steps.push(
        approvalStep({ token: tokenIn, amount, spender: deployment.swapRouter, spenderName: "Uniswap's swap router", chainId, write: writeContractAsync }),
      );
    }
    steps.push({
      label: "Swap",
      detail: `${inText} for about ${outText}. Stops at your ${slip}% price limit instead of filling worse.`,
      pending: "Swapping…",
      send: () =>
        writeContractAsync({
          address: deployment.swapRouter,
          abi: poolSwapTestAbi,
          functionName: "swap",
          args: [pool.key, { zeroForOne, amountSpecified: -amount, sqrtPriceLimitX96: limit }, { takeClaims: false, settleUsingBurn: false }, "0x"],
          chainId,
        }),
    });
    void flow.start({ title: `Swap ${tokenIn.symbol} for ${tokenOut.symbol}`, done: "Swapped", doneDetail: `${inText} for about ${outText}.`, steps, onDone: () => setInput("") });
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-card p-6" aria-labelledby="swap-heading">
      <h2 id="swap-heading" className="sr-only">
        Swap
      </h2>
      <Field className="rounded-xl bg-muted p-4">
        <FieldLabel htmlFor="swap-in" className="text-muted-foreground">
          You pay
        </FieldLabel>
        <InputGroup className="h-14 border-0 bg-transparent shadow-none dark:bg-transparent">
          <InputGroupInput id="swap-in" inputMode="decimal" placeholder="0.0" value={input} onChange={(e) => setInput(e.target.value)} className="px-0 font-heading text-3xl md:text-3xl" />
          <InputGroupAddon align="inline-end">
            <InputGroupText className="font-medium text-foreground">{tokenIn.symbol}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <FieldDescription>
          {amountIn > 0n && <span className="text-foreground">≈ {formatUsd(valueIn)}. </span>}
          {isConnected && `Wallet: ${formatToken(wallet.balance, tokenIn.decimals, tokenIn.symbol)}`}
        </FieldDescription>
      </Field>
      <div className="-my-1 flex justify-center">
        <Button variant="outline" size="icon-sm" aria-label="Switch tokens" onClick={() => setSellBase((v) => !v)}>
          <ArrowDownUpIcon />
        </Button>
      </div>
      <div className="flex flex-col gap-1 rounded-xl bg-muted p-4">
        <span className="text-sm text-muted-foreground">You receive{exact.data ? "" : ", about"}</span>
        <div className="flex items-center justify-between gap-3">
          <span className="font-heading text-3xl font-medium">
            {amountOut > 0n ? Number(formatUnits(amountOut, tokenOut.decimals)).toLocaleString("en-US", { maximumFractionDigits: tokenOut.decimals > 6 ? 6 : 2 }) : "0.0"}
          </span>
          <span className="font-medium">{tokenOut.symbol}</span>
        </div>
        {amountOut > 0n && <span className="text-[13px] text-muted-foreground">≈ {formatUsd(Number(formatUnits(amountOut, tokenOut.decimals)) * usdOut)}</span>}
      </div>

      <div className="flex flex-col gap-2 px-1 py-2">
        <Row label="Price" value={`1 ${pool.baseToken.symbol} = ${formatPrice(pool.basePriceUsd)}`} />
        <Row label="Moves the price" value={amountIn > 0n ? `${impactPct >= 0 ? "+" : "−"}${Math.abs(impactPct).toFixed(3)}%` : "—"} />
        <Row
          label={`Pool fee, ${pool.key.fee / 10_000}%`}
          value={amountIn > 0n ? `${formatToken(feeIn, tokenIn.decimals, tokenIn.symbol)}, to LPs in range` : "—"}
        />
        <div className="flex items-center justify-between gap-3 text-sm">
          <label htmlFor="swap-slippage" className="text-muted-foreground">
            Max slippage
          </label>
          <InputGroup className="h-9 w-24">
            <InputGroupInput id="swap-slippage" inputMode="decimal" value={slippage} onChange={(e) => setSlippage(e.target.value)} className="text-right" />
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </div>
      </div>

      {partial && <p className="text-[13px] text-muted-foreground">Only part fills before the price reaches your limit.</p>}
      {problem && amountIn > 0n && <FieldError>{problem}</FieldError>}
      {!isConnected ? (
        <ConnectButton.Custom>
          {({ openConnectModal }) => (
            <Button size="lg" className="w-full" onClick={openConnectModal}>
              Connect wallet to swap
            </Button>
          )}
        </ConnectButton.Custom>
      ) : (
        <>
          <FlowButton flow={flow} className="w-full" label="Swap" disabled={amountIn === 0n || Boolean(problem) || !live.data} onClick={swap} />
          {amountIn > 0n && !problem && <FlowPlan steps={approved ? [] : [`allow ${tokenIn.symbol}`, "swap"]} />}
        </>
      )}
      <p className="text-[13px] text-muted-foreground">
        {exact.data ? "Exact quote from simulating your swap." : "Estimated from the pool's current liquidity; exact once the token is allowed."}
      </p>
      <TxFlowDialog flow={flow} />
    </section>
  );
}

function PoolInfo({ pool, syndicates }: { pool: PoolPricing; syndicates: SyndicateRow[] }) {
  const here = syndicates.filter((r) => r.open && poolIdOf(r.pool.key) === poolIdOf(pool.key));
  const capital = here.reduce((s, r) => s + r.sizeUsd, 0);
  // Highlight the span every open Syndicate in this pool covers.
  const lower = here.length ? Math.min(...here.map((r) => r.tickLower)) : 0;
  const upper = here.length ? Math.max(...here.map((r) => r.tickUpper)) : 0;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl border bg-border">
        {[
          ["Price", `${formatPrice(pool.basePriceUsd)}`],
          ["Syndicates here", String(here.length)],
          ["Their capital", formatUsd(capital, { compactAbove: 1e6 })],
        ].map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1 bg-card px-5 py-4 max-sm:px-3.5">
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className="font-heading text-2xl font-medium max-sm:text-lg">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-6" aria-labelledby="depth-heading">
        <h2 id="depth-heading" className="text-[22px] font-semibold">
          Liquidity in the pool
        </h2>
        <LiquidityChart pool={pool} tickLower={lower} tickUpper={upper} rangeLabel="Syndicates' ranges" />
        <p className="text-[13px] text-muted-foreground">
          {here.length
            ? "Magenta is where this pool's Syndicates provide liquidity: your swap pays them fees while the price is there."
            : "No Syndicates in this pool yet."}{" "}
          Test tokens only; get some from Get test tokens at the top.
        </p>
      </section>
    </div>
  );
}

export function SwapView() {
  const market = useMarket();
  const pools = market.status === "ready" ? sortPools(market.pools, poolIdOf(demoPoolKey(market.deployment))) : [];
  const [selected, setSelected] = useState<string | undefined>();
  const pool = pools.find((p) => poolIdOf(p.key) === selected) ?? pools[0];

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-7 px-4 py-8 sm:px-10 sm:py-10">
      <div className="flex flex-col gap-3">
        <h1 className="text-[40px] font-semibold sm:text-[54px]">Swap</h1>
        <p className="max-w-[62ch] text-muted-foreground sm:text-[17px]">
          Trade in the demo pools. Every swap pays fees to the Syndicates in range, and big ones move the price, which is how a
          Syndicate goes out of range and needs a rebalance.
        </p>
      </div>
      {market.status === "no-deployment" && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Syndicate isn&apos;t on this network yet</AlertTitle>
          <AlertDescription>Switch to Unichain Sepolia or Base Sepolia from the network menu at the top.</AlertDescription>
        </Alert>
      )}
      {!pool ? (
        market.status !== "no-deployment" && <Skeleton className="h-96 w-full rounded-2xl" />
      ) : (
        <>
          <PoolSelect pools={pools} value={poolIdOf(pool.key)} onChange={setSelected} />
          <div className="flex flex-wrap items-start gap-7">
            <div className="min-w-0 flex-[1_1_380px] lg:max-w-[480px]">
              <SwapCard key={poolIdOf(pool.key)} pool={pool} />
            </div>
            <div className="min-w-0 flex-[999_1_420px]">
              <PoolInfo pool={pool} syndicates={market.status === "ready" ? market.syndicates : []} />
            </div>
          </div>
        </>
      )}
    </main>
  );
}
