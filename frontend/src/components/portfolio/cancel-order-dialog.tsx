"use client";

import { useState } from "react";
import { useChainId } from "wagmi";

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
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { getDeployment } from "@/config/deployments";
import { syndicateOrderBookAbi } from "@/generated/contracts";
import type { OrderRow } from "@/hooks/use-market";
import { useTx } from "@/hooks/use-tx";
import { useWriteContract } from "@/hooks/use-write-contract";
import { formatToken } from "@/lib/format";

/** Confirms, then cancels an open order. The escrow goes straight back to the wallet (not a claimable balance). */
export function CancelOrderDialog({ order }: { order: OrderRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const { writeContractAsync } = useWriteContract();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const amount = order.token ? formatToken(order.amount, order.token.decimals, order.token.symbol) : "Your deposit";

  async function cancel() {
    if (!deployment) return;
    const ok = await tx.run({ pending: "Cancelling…", done: `Order ${order.id} cancelled`, doneDetail: `${amount} is back in your wallet.` }, () =>
      writeContractAsync({ address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "cancelOrder", args: [order.id], chainId }),
    );
    if (ok) setOpen(false);
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="destructive" size="sm" />}>Cancel and refund</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-xl">Cancel order {order.id.toString()}?</AlertDialogTitle>
          <AlertDialogDescription>
            {amount} goes straight back to your wallet, and managers can no longer fill it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel render={<Button variant="outline" />}>Keep order</AlertDialogCancel>
          <Button variant="destructive" disabled={tx.busy} onClick={cancel}>
            {tx.busy && <Spinner data-icon="inline-start" />}
            {tx.status === "wallet" ? "Confirm in your wallet" : tx.status === "pending" ? "Cancelling…" : "Cancel and refund"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
