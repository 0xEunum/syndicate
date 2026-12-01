"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Hash } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { toast } from "@/components/ui/toast";
import { describeError } from "@/lib/errors";
import { explorerTxUrl } from "@/lib/wagmi";

/** "View transaction" in a toast, on chains with a block explorer (the testnets; not Anvil). */
export function withTxLink(text: string | undefined, url: string | undefined) {
  if (!url) return text;
  return (
    <span className="flex flex-col gap-1">
      {text && <span>{text}</span>}
      <a href={url} target="_blank" rel="noreferrer" className="w-fit font-medium text-foreground underline underline-offset-2">
        View transaction
      </a>
    </span>
  );
}

/** Waits (up to ~15 s) until the RPC's latest block is at least `target`. */
async function waitForBlock(client: { getBlockNumber: (args: { cacheTime: number }) => Promise<bigint> }, target: bigint) {
  for (let i = 0; i < 30; i++) {
    try {
      if ((await client.getBlockNumber({ cacheTime: 0 })) >= target) return;
    } catch {
      // A failed read just means another try.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** The two reads `confirmTx` needs (any viem public client has them). */
type ConfirmClient = {
  waitForTransactionReceipt: (args: { hash: Hash }) => Promise<{ status: "success" | "reverted"; blockNumber: bigint }>;
  getBlockNumber: (args: { cacheTime: number }) => Promise<bigint>;
};

/**
 * Waits for a sent transaction to succeed and become visible to reads. Throws if it reverted.
 *
 * The node that answers the next reads can be a block or two behind the one that returned the receipt (providers
 * balance requests across nodes), so this also waits until reads see the transaction's block. Then the app's
 * refresh shows the new state instead of the old one (e.g. "Allow" again right after allowing).
 */
export async function confirmTx(client: ConfirmClient, hash: Hash) {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The transaction failed on-chain.");
  await waitForBlock(client, receipt.blockNumber);
  return receipt;
}

export type TxStatus = "idle" | "wallet" | "pending";

/**
 * Runs one wallet transaction with the app's standard states and messages:
 * "Confirm in your wallet" → pending → done (or the contract's error in plain words), then refreshes all reads.
 */
export function useTx() {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<TxStatus>("idle");

  async function run(
    label: { pending: string; done: string; doneDetail?: string },
    send: () => Promise<Hash>,
  ): Promise<boolean> {
    if (!client) return false;
    setStatus("wallet");
    let toastId: string | undefined;
    let url: string | undefined;
    try {
      const hash = await send();
      url = explorerTxUrl(chainId, hash);
      setStatus("pending");
      toastId = toast.add({ title: label.pending, description: withTxLink(undefined, url), type: "loading", timeout: 0 });
      await confirmTx(client, hash);
      await queryClient.invalidateQueries();
      toast.update(toastId, { title: label.done, description: withTxLink(label.doneDetail, url), type: "success", timeout: 6000 });
      return true;
    } catch (error) {
      const message = describeError(error);
      if (toastId) toast.update(toastId, { title: "Didn't go through", description: withTxLink(message, url), type: "error", timeout: 8000 });
      else toast.add({ title: "Didn't go through", description: message, type: "error", timeout: 8000 });
      return false;
    } finally {
      setStatus("idle");
    }
  }

  return { run, status, busy: status !== "idle" };
}
