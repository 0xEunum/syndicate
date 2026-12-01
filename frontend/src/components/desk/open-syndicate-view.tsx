"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { erc20Abi } from "viem";
import { useAccount, useChainId } from "wagmi";

import { SetupFields } from "@/components/setup/setup-fields";
import { SkinRing } from "@/components/skin-ring";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { PoolSelect, sortPools } from "@/components/pool-select";
import { demoPoolKey, getDeployment } from "@/config/deployments";
import { syndicateRouterAbi } from "@/generated/contracts";
import { useMarket, type PoolPricing } from "@/hooks/use-market";
import { useTx } from "@/hooks/use-tx";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { useWriteContract } from "@/hooks/use-write-contract";
import { formatUsd } from "@/lib/format";
import { deriveSetup, initialSetup, type SetupState } from "@/lib/setup";
import { poolIdOf } from "@/lib/uniswap";

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function OpenForm({ pool }: { pool: PoolPricing }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const router = useRouter();
  const { isConnected } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const [state, setState] = useState<SetupState>(() => initialSetup());
  const derived = deriveSetup(state, pool);
  const wallet = useWalletTokens([pool.token0, pool.token1], deployment?.router);

  const floor = Number(state.floorPct) || 0;
  const fee = Number(state.feePct) || 0;
  const over = derived.a0 > wallet[0].balance || derived.a1 > wallet[1].balance;
  const problem = over ? "Not enough tokens in your wallet." : derived.problem;
  const needs0 = derived.a0 > 0n && wallet[0].allowance < derived.a0;
  const needs1 = derived.a1 > 0n && wallet[1].allowance < derived.a1;
  const ready = derived.ready && !problem;

  async function submit() {
    if (!deployment) return;
    const approve = needs0 ? { t: pool.token0, a: derived.a0 } : needs1 ? { t: pool.token1, a: derived.a1 } : undefined;
    if (approve) {
      await tx.run({ pending: `Allowing ${approve.t.symbol}…`, done: `${approve.t.symbol} allowed` }, () =>
        writeContractAsync({ address: approve.t.address, abi: erc20Abi, functionName: "approve", args: [deployment.router, approve.a], chainId }),
      );
      return;
    }
    const ok = await tx.run({ pending: "Opening your Syndicate…", done: "Syndicate opened", doneDetail: "Followers can join it now." }, () =>
      writeContractAsync({
        address: deployment.router,
        abi: syndicateRouterAbi,
        functionName: "openSyndicate",
        args: [pool.key, derived.params],
        chainId,
      }),
    );
    if (ok) router.push("/desk");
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
        />
      </div>
      <aside className="flex min-w-0 flex-[1_1_340px] flex-col gap-5 rounded-2xl border bg-card p-6 lg:sticky lg:top-6">
        <h2 className="text-[24px] font-semibold">Your Syndicate</h2>
        <div className="flex justify-center">
          <SkinRing managerPct={100} floorPct={floor} size={150} thickness={13} label={`${floor || "—"}%`} sublabel="your floor" />
        </div>
        <div className="flex flex-col gap-2.5">
          <Summary label="Your capital" value={formatUsd(derived.capitalUsd)} />
          <Summary label="Room for followers" value={derived.capitalUsd > 0 && floor > 0 ? `up to ${formatUsd(derived.roomUsd)}` : "—"} />
          <Summary label="Largest size" value={derived.capitalUsd > 0 && floor > 0 ? formatUsd(derived.capitalUsd / (floor / 100)) : "—"} />
          <Summary label="Break-even fee" value={derived.breakEvenPct > 0 ? `about ${derived.breakEvenPct.toFixed(1)}%` : "—"} />
        </div>
        {derived.breakEvenPct > 0 && (
          <p className="text-[13px] text-muted-foreground">
            {fee > derived.breakEvenPct
              ? `Followers pay you ${fee}% of their fees. That's above your break-even, so every follower adds to your income.`
              : `At ${fee}%, followers cost you more in shared fees than they pay. Set the fee above ${derived.breakEvenPct.toFixed(1)}%.`}
          </p>
        )}
        {problem && <FieldError>{problem}</FieldError>}
        {!isConnected ? (
          <ConnectButton.Custom>
            {({ openConnectModal }) => (
              <Button size="lg" className="w-full" onClick={openConnectModal}>
                Connect wallet to open
              </Button>
            )}
          </ConnectButton.Custom>
        ) : (
          <Button size="lg" className="w-full" disabled={!ready || tx.busy} onClick={submit}>
            {tx.busy && <Spinner data-icon="inline-start" />}
            {tx.status === "wallet"
              ? "Confirm in your wallet"
              : tx.status === "pending"
                ? "Waiting for the network…"
                : needs0
                  ? `Allow Syndicate to use ${pool.token0.symbol}`
                  : needs1
                    ? `Allow Syndicate to use ${pool.token1.symbol}`
                    : "Open Syndicate"}
          </Button>
        )}
      </aside>
    </div>
  );
}

export function OpenSyndicateView() {
  const market = useMarket();
  const pools = market.status === "ready" ? sortPools(market.pools, poolIdOf(demoPoolKey(market.deployment))) : [];
  const [selected, setSelected] = useState<string | undefined>();
  const pool = pools.find((p) => poolIdOf(p.key) === selected) ?? pools[0];
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-10 sm:py-10">
      <div className="flex flex-col gap-3">
        <Link href="/desk" className="text-[13px] text-muted-foreground hover:text-foreground">
          Back to your desk
        </Link>
        <h1 className="text-[40px] font-semibold sm:text-[54px]">Open a Syndicate</h1>
        <p className="max-w-[60ch] text-muted-foreground sm:text-[17px]">
          Put in your own capital, choose a range, and set the floor you&apos;ll never go below. Followers can join as soon as it&apos;s open.
        </p>
      </div>
      {market.status === "no-deployment" && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>Syndicate isn&apos;t on this network yet</AlertTitle>
          <AlertDescription>Switch to Unichain Sepolia or Base Sepolia from the network menu at the top.</AlertDescription>
        </Alert>
      )}
      {pool ? (
        <>
          <PoolSelect
            pools={pools}
            value={poolIdOf(pool.key)}
            onChange={setSelected}
            description="Every pool here uses the Syndicate hook. Your Syndicate lives in one pool for its whole life."
          />
          <OpenForm key={poolIdOf(pool.key)} pool={pool} />
        </>
      ) : (
        market.status !== "no-deployment" && <Skeleton className="h-96 w-full rounded-2xl" />
      )}
    </main>
  );
}
