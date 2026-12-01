"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { DropletIcon } from "lucide-react";
import { useState } from "react";
import { parseUnits } from "viem";
import { useAccount, useChainId, useReadContracts, useWriteContract } from "wagmi";

import { poolName, sortPools } from "@/components/pool-select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { mockErc20Abi } from "@/config/tokens";
import { demoPoolKey } from "@/config/deployments";
import { useMarket, type TokenInfo } from "@/hooks/use-market";
import { useTx } from "@/hooks/use-tx";
import { formatToken, formatUsd } from "@/lib/format";
import { poolIdOf } from "@/lib/uniswap";

const USD_PER_TOKEN = 100_000;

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
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | undefined>();
  const [step, setStep] = useState<string | null>(null);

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

  async function mintBoth() {
    if (!address) return;
    for (const [i, t] of pair.entries()) {
      setStep(`${i + 1} of ${pair.length}: ${t.token.symbol}`);
      const ok = await tx.run({ pending: `Minting ${t.token.symbol}…`, done: `${t.token.symbol} added to your wallet` }, () =>
        writeContractAsync({ address: t.token.address, abi: mockErc20Abi, functionName: "mint", args: [address, t.amount.raw], chainId }),
      );
      if (!ok) break;
    }
    setStep(null);
  }

  const items = Object.fromEntries(pools.map((p) => [poolIdOf(p.key), poolName(p)]));

  return (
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
              {pair.map((t, i) => {
                const balance = balances.data?.[i]?.result as bigint | undefined;
                return (
                  <div key={t.token.address} className="flex items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-heading text-lg font-medium">{formatToken(t.amount.raw, t.token.decimals, t.token.symbol)}</span>
                      <span className="text-[13px] text-muted-foreground">about {formatUsd(t.amount.human * t.usd)}</span>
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

            <DialogFooter>
              <Button size="lg" className="w-full" disabled={tx.busy} onClick={mintBoth}>
                {tx.busy && <Spinner data-icon="inline-start" />}
                {tx.status === "wallet"
                  ? `Confirm in your wallet (${step})`
                  : tx.status === "pending"
                    ? `Minting ${step}…`
                    : `Mint ${pair.map((t) => t.token.symbol).join(" and ")}`}
              </Button>
            </DialogFooter>
            <p className="text-[13px] text-muted-foreground">Two quick transactions, one per token.</p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
