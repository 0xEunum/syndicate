"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { DropletIcon } from "lucide-react";
import { useState } from "react";
import { formatUnits, parseUnits } from "viem";
import { useAccount, useChainId, useReadContracts } from "wagmi";

import { poolName, sortPools } from "@/components/pool-select";
import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { mockErc20Abi } from "@/config/tokens";
import { demoPoolKey } from "@/config/deployments";
import { useMarket, type TokenInfo } from "@/hooks/use-market";
import { useTxFlow } from "@/hooks/use-tx-flow";
import { useWriteContract } from "@/hooks/use-write-contract";
import { formatToken, formatUsd } from "@/lib/format";
import { poolIdOf } from "@/lib/uniswap";
import { cn } from "@/lib/utils";

const USD_PER_TOKEN = 100_000;
/** Holding at least this much of a token (in USD) counts as enough: the faucet skips it. */
const ENOUGH_USD = 1_000;

/** A round amount worth about $100k: 40 mWETH, 100,000 mUSDC, 1.7 mWBTC. */
function mintAmount(token: TokenInfo, usdPrice: number) {
  const exact = USD_PER_TOKEN / usdPrice;
  const step = 10 ** Math.floor(Math.log10(exact)) / 10;
  const human = Math.max(step, Math.round(exact / step) * step);
  return { human, raw: parseUnits(human.toFixed(Math.min(token.decimals, 6)), token.decimals) };
}

/**
 * "Get test tokens": pick a pool and mint both of its tokens (free demo tokens, no value), so anyone can try
 * joining, posting orders, opening Syndicates and swapping in that pool.
 */
export function FaucetDialog() {
  const market = useMarket();
  const chainId = useChainId();
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | undefined>();

  const pools = market.status === "ready" ? sortPools(market.pools, poolIdOf(demoPoolKey(market.deployment))) : [];
  const pool = pools.find((p) => poolIdOf(p.key) === selected) ?? pools[0];
  // Base token first ("mWETH and mUSDC"), each about $100k.
  const pair = pool
    ? [
        { token: pool.baseToken, usd: pool.baseToken.address === pool.token0.address ? pool.usdPerToken0 : pool.usdPerToken1 },
        { token: pool.quoteToken, usd: pool.quoteToken.address === pool.token0.address ? pool.usdPerToken0 : pool.usdPerToken1 },
      ].map((t) => ({ ...t, amount: mintAmount(t.token, t.usd) }))
    : [];

  const balances = useReadContracts({
    contracts:
      address && pair.length
        ? pair.map((t) => ({ address: t.token.address, abi: mockErc20Abi, functionName: "balanceOf", args: [address], chainId }) as const)
        : [],
    query: { enabled: Boolean(address && pair.length), refetchInterval: 5_000 },
  });

  // Only the tokens this wallet is low on (under ENOUGH_USD) get minted; re-checked for each pool.
  const held = pair.map((t, i) => {
    const balance = balances.data?.[i]?.result as bigint | undefined;
    const usd = balance === undefined ? undefined : Number(formatUnits(balance, t.token.decimals)) * t.usd;
    return { ...t, balance, enough: usd !== undefined && usd >= ENOUGH_USD };
  });
  // If balances can't be read, don't block: offer both.
  const checking = !balances.isError && held.some((t) => t.balance === undefined);
  const toMint = held.filter((t) => !t.enough);

  function mintBoth() {
    if (!address) return;
    const to = address;
    const steps = toMint.map((t) => {
      const amount = formatToken(t.amount.raw, t.token.decimals, t.token.symbol);
      return {
        label: `Mint ${t.token.symbol}`,
        detail: `${amount}, about ${formatUsd(t.amount.human * t.usd)}, to your wallet. Free test tokens with no value.`,
        pending: `Minting ${t.token.symbol}…`,
        send: () => writeContractAsync({ address: t.token.address, abi: mockErc20Abi, functionName: "mint", args: [to, t.amount.raw], chainId }),
      };
    });
    // Two mints: hand over to the steps dialog. One: stay here with the button's state.
    if (steps.length > 1) setOpen(false);
    void flow.start({
      title: "Get test tokens",
      done: steps.length > 1 ? "Test tokens added" : `${toMint[0].token.symbol} added to your wallet`,
      doneDetail: "You can join, post an order, open a Syndicate or swap in this pool now.",
      steps,
    });
  }

  const items = Object.fromEntries(pools.map((p) => [poolIdOf(p.key), poolName(p)]));

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="outline" size="sm" />}>
          <DropletIcon data-icon="inline-start" />
          Get test tokens
        </DialogTrigger>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="text-2xl">Get test tokens</DialogTitle>
            <DialogDescription>
              Pick a pool and get both of its tokens: enough to join, post an order, open a Syndicate or swap there. Free test tokens with
              no value. You also need a little of the network&apos;s ETH for gas.
            </DialogDescription>
          </DialogHeader>

          {!address ? (
            <ConnectButton.Custom>{({ openConnectModal }) => <Button onClick={openConnectModal}>Connect wallet</Button>}</ConnectButton.Custom>
          ) : market.status === "loading" ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Spinner /> Loading pools…
            </p>
          ) : market.status === "error" ? (
            <p className="text-destructive" role="alert">
              Couldn&apos;t read this network. Check its RPC URL and try again.
            </p>
          ) : !pool ? (
            <p className="text-muted-foreground">No demo pools on this network yet.</p>
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor="faucet-pool">Pool</FieldLabel>
                <Select items={items} value={poolIdOf(pool.key)} onValueChange={(v) => v && setSelected(v as string)}>
                  <SelectTrigger id="faucet-pool" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {pools.map((p) => (
                        <SelectItem key={poolIdOf(p.key)} value={poolIdOf(p.key)}>
                          {poolName(p)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <div className="flex flex-col gap-2.5">
                {held.map((t) => {
                  const { balance } = t;
                  return (
                    <div key={t.token.address} className="flex items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3">
                      <div className={cn("flex min-w-0 flex-col gap-0.5", t.enough && "text-muted-foreground")}>
                        <span className={cn("font-heading text-lg font-medium", t.enough && "line-through")}>
                          {formatToken(t.amount.raw, t.token.decimals, t.token.symbol)}
                        </span>
                        <span className="text-[13px] text-muted-foreground">
                          {t.enough ? "You have enough already" : `about ${formatUsd(t.amount.human * t.usd)}`}
                        </span>
                      </div>
                      {balance !== undefined && (
                        <span className="text-right text-[13px] text-muted-foreground">
                          You have
                          <br />
                          {formatToken(balance, t.token.decimals, t.token.symbol)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {!checking && toMint.length === 0 && (
                <p className="text-sm">
                  You already have {held.map((t) => formatToken(t.balance ?? 0n, t.token.decimals, t.token.symbol)).join(" and ")}, enough to
                  try everything in this pool. Come back if either drops below {formatUsd(ENOUGH_USD)}.
                </p>
              )}
              <DialogFooter>
                <FlowButton
                  flow={flow}
                  className="w-full"
                  label={checking ? "Checking your balances…" : toMint.length === 0 ? "You have enough of both" : `Mint ${toMint.map((t) => t.token.symbol).join(" and ")}`}
                  disabled={checking || toMint.length === 0}
                  onClick={mintBoth}
                />
              </DialogFooter>
              <FlowPlan steps={toMint.map((t) => `mint ${t.token.symbol}`)} />
            </>
          )}
        </DialogContent>
      </Dialog>
      <TxFlowDialog flow={flow} />
    </>
  );
}
