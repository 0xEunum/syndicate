"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { LockIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useAccount } from "wagmi";

import { OrderForm } from "@/components/orders/order-form";
import { PoolSelect, sortPools } from "@/components/pool-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { demoPoolKey } from "@/config/deployments";
import { useMarket } from "@/hooks/use-market";
import { poolIdOf } from "@/lib/uniswap";

function Frame({ back, title, intro, children }: { back: { href: string; label: string }; title: React.ReactNode; intro: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-10 sm:py-10">
      <div className="flex flex-col gap-3">
        <Link href={back.href} className="text-[13px] text-muted-foreground hover:text-foreground">
          {back.label}
        </Link>
        {title}
        <p className="max-w-[60ch] text-muted-foreground sm:text-[17px]">{intro}</p>
      </div>
      {children}
    </main>
  );
}

/** /orders/new: post your own terms. */
export function NewOrderPage() {
  const market = useMarket();
  const pools = market.status === "ready" ? sortPools(market.pools, poolIdOf(demoPoolKey(market.deployment))) : [];
  const [selected, setSelected] = useState<string | undefined>();
  const pool = pools.find((p) => poolIdOf(p.key) === selected) ?? pools[0];
  return (
    <Frame
      back={{ href: "/orders", label: "Back to the order book" }}
      title={<h1 className="text-[40px] font-semibold sm:text-[54px]">Post an order</h1>}
      intro="No Syndicate suits you? Set your own terms. A manager who accepts opens a new Syndicate with you as its first follower, on exactly these terms."
    >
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
            description="The pool your money will sit in. A manager who fills your order opens their Syndicate in this pool."
          />
          <OrderForm key={poolIdOf(pool.key)} pool={pool} />
        </>
      ) : (
        market.status !== "no-deployment" && <Skeleton className="h-96 w-full rounded-2xl" />
      )}
    </Frame>
  );
}

/** /orders/[id]/edit: change an open order's terms (owner only). */
export function EditOrderPage() {
  const params = useParams<{ id: string }>();
  const market = useMarket();
  const { address } = useAccount();
  const id = /^\d+$/.test(params.id ?? "") ? BigInt(params.id) : undefined;
  const order = market.status === "ready" ? market.orders.find((o) => o.id === id) : undefined;
  const pool = market.status === "ready" && order ? market.pools.find((p) => poolIdOf(p.key) === poolIdOf(order.key)) : undefined;

  const title = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h1 className="text-[40px] font-semibold sm:text-[54px]">Edit order {params.id}</h1>
      {order && <Badge variant="outline">Version {order.version}</Badge>}
    </div>
  );
  const frame = (children: React.ReactNode) => (
    <Frame back={{ href: "/portfolio", label: "Back to Portfolio" }} title={title} intro="Change your terms until a manager fills the order. The deposit stays as it is.">
      {children}
    </Frame>
  );

  if (market.status !== "ready") return frame(<Skeleton className="h-96 w-full rounded-2xl" />);
  if (!order || !pool) return frame(<p className="text-muted-foreground">There&apos;s no order {params.id} on this network.</p>);
  if (!address)
    return frame(
      <ConnectButton.Custom>{({ openConnectModal }) => <Button onClick={openConnectModal}>Connect wallet to edit</Button>}</ConnectButton.Custom>,
    );
  if (order.owner.toLowerCase() !== address.toLowerCase() || order.status !== 1) {
    return frame(
      <Empty className="rounded-2xl border bg-card">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LockIcon />
          </EmptyMedia>
          <EmptyTitle>{order.status !== 1 ? "This order can't be edited any more" : "Only the order's owner can edit it"}</EmptyTitle>
          <EmptyDescription>{order.status === 2 ? "It was filled." : order.status === 3 ? "It was cancelled." : "Connect the wallet that posted it."}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href={`/orders/${order.id}`} />}>See the order</Button>
        </EmptyContent>
      </Empty>,
    );
  }
  return frame(<OrderForm pool={pool} existing={order} />);
}
