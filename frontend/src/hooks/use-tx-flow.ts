"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { Hash } from "viem";
import { useChainId, usePublicClient } from "wagmi";

import { toast } from "@/components/ui/toast";
import { confirmTx, useTx, withTxLink } from "@/hooks/use-tx";
import { describeError } from "@/lib/errors";
import { explorerTxUrl } from "@/lib/wagmi";

/** One wallet transaction in a flow. */
export type FlowStep = {
  /** Short name, e.g. "Allow mUSDC" or "Open Syndicate". */
  label: string;
  /** Why this step is needed, in a sentence. */
  detail: string;
  /** Toast text while it's pending, when the flow is a single transaction (e.g. "Opening your Syndicate…"). */
  pending: string;
  send: () => Promise<Hash>;
};

export type Flow = {
  /** Dialog title while running, e.g. "Open your Syndicate". */
  title: string;
  /** Title and line once every step is done, e.g. "Syndicate opened". */
  done: string;
  doneDetail?: string;
  steps: FlowStep[];
  /** Runs once after the last step succeeds (clear a form, redirect, close a parent dialog…). */
  onDone?: () => void;
  /**
   * The dialog's main button after success, e.g. "Go to the Desk"; without it the button just closes. A
   * single-transaction flow (no dialog) follows it automatically.
   */
  doneAction?: { label: string; onClick: () => void };
};

export type StepStatus = "waiting" | "wallet" | "pending" | "done" | "failed";
export type StepState = { status: StepStatus; url?: string };

/**
 * Runs an action that may need several wallet transactions (allow token A, allow token B, then act) from one click.
 *
 * - One step: exactly like `useTx` (button states and toasts), no dialog.
 * - Two or more: a dialog lists every step with its reason and live state, runs them in order, stops at the first
 *   failure with the reason, and "Try again" resumes from that step. Closing the dialog doesn't cancel anything;
 *   `show()` reopens it.
 */
export function useTxFlow() {
  const chainId = useChainId();
  const client = usePublicClient({ chainId });
  const queryClient = useQueryClient();
  const single = useTx();
  const [flow, setFlow] = useState<Flow | null>(null);
  const [states, setStates] = useState<StepState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const runningRef = useRef(false);

  const setStep = (i: number, state: StepState) => setStates((prev) => prev.map((s, j) => (j === i ? state : s)));

  async function runFrom(f: Flow, from: number) {
    if (!client || runningRef.current) return;
    runningRef.current = true;
    setError(null);
    try {
      for (let i = from; i < f.steps.length; i++) {
        setStep(i, { status: "wallet" });
        let url: string | undefined;
        try {
          const hash = await f.steps[i].send();
          url = explorerTxUrl(chainId, hash);
          setStep(i, { status: "pending", url });
          await confirmTx(client, hash);
          setStep(i, { status: "done", url });
          // Later steps read fresh state (allowances, balances) through the wallet's gas estimate.
          await queryClient.invalidateQueries();
        } catch (e) {
          const message = describeError(e);
          setStep(i, { status: "failed", url });
          setError(message);
          toast.add({ title: "Didn't go through", description: withTxLink(`${f.steps[i].label}: ${message}`, url), type: "error", timeout: 8000 });
          return;
        }
      }
      toast.add({ title: f.done, description: f.doneDetail, type: "success", timeout: 6000 });
      f.onDone?.();
    } finally {
      runningRef.current = false;
    }
  }

  /** Starts a flow. One step runs as a plain transaction; two or more open the dialog. */
  async function start(f: Flow): Promise<boolean> {
    if (f.steps.length === 0) return false;
    if (f.steps.length === 1) {
      const step = f.steps[0];
      const ok = await single.run({ pending: step.pending, done: f.done, doneDetail: f.doneDetail }, step.send);
      if (ok) {
        f.onDone?.();
        // No dialog to show a "Go to…" button in: follow it straight away, as single actions always have.
        f.doneAction?.onClick();
      }
      return ok;
    }
    setFlow(f);
    setStates(f.steps.map(() => ({ status: "waiting" })));
    setOpen(true);
    await runFrom(f, 0);
    return true;
  }

  const running = states.some((s) => s.status === "wallet" || s.status === "pending");
  const failedAt = states.findIndex((s) => s.status === "failed");
  const finished = states.length > 0 && states.every((s) => s.status === "done");
  const current = states.findIndex((s) => s.status === "wallet" || s.status === "pending");

  return {
    start,
    /** Resume from the failed step. */
    retry: () => flow && failedAt >= 0 && runFrom(flow, failedAt),
    show: () => setOpen(true),
    flow,
    states,
    error,
    open,
    setOpen,
    running,
    finished,
    failed: failedAt >= 0,
    /** 1-based number of the running step, for "Step 2 of 3". */
    currentStep: current >= 0 ? current + 1 : undefined,
    /** A single-transaction flow's state ("wallet" / "pending" / "idle"), for button labels. */
    singleStatus: single.status,
    /** Anything in progress (single or multi-step): disable inputs and other actions. */
    busy: single.busy || running,
  };
}

export type TxFlowState = ReturnType<typeof useTxFlow>;
