"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Hash } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { toast } from "@/components/ui/toast";
import { describeError } from "@/lib/errors";
import { explorerTxUrl } from "@/lib/wagmi";

/** "View transaction" in a toast, on chains with a block explorer (the testnets; not Anvil). */
function withTxLink(text: string | undefined, url: string | undefined) {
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
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction failed on-chain.");
      toast.update(toastId, { title: label.done, description: withTxLink(label.doneDetail, url), type: "success", timeout: 6000 });
      await queryClient.invalidateQueries();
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
