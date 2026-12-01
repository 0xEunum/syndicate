"use client";

import { CheckIcon, XIcon } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { StepState, TxFlowState } from "@/hooks/use-tx-flow";
import { cn } from "@/lib/utils";

function StepIcon({ state, index }: { state: StepState; index: number }) {
  const base = "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full font-heading text-sm font-medium";
  if (state.status === "done") {
    return (
      <span className={cn(base, "bg-primary text-primary-foreground")}>
        <CheckIcon className="size-4" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  if (state.status === "failed") {
    return (
      <span className={cn(base, "border border-destructive/40 bg-destructive/10 text-destructive")}>
        <XIcon className="size-4" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  if (state.status === "wallet" || state.status === "pending") {
    return (
      <span className={cn(base, "border-2 border-primary bg-popover text-primary")}>
        <Spinner className="size-4" />
      </span>
    );
  }
  return <span className={cn(base, "border bg-popover text-muted-foreground")}>{index + 1}</span>;
}

function TxLink({ url }: { url?: string }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="font-medium text-foreground underline underline-offset-2">
      View transaction
    </a>
  );
}

function StepStatusLine({ state }: { state: StepState }) {
  switch (state.status) {
    case "wallet":
      return <span className="font-medium text-primary">Confirm in your wallet</span>;
    case "pending":
      return (
        <span className="flex flex-wrap gap-x-2">
          <span className="text-primary">Waiting for the network…</span>
          <TxLink url={state.url} />
        </span>
      );
    case "done":
      return (
        <span className="flex flex-wrap gap-x-2">
          <span className="text-muted-foreground">Done</span>
          <TxLink url={state.url} />
        </span>
      );
    case "failed":
      return (
        <span className="flex flex-wrap gap-x-2">
          <span className="font-medium text-destructive">Failed</span>
          <TxLink url={state.url} />
        </span>
      );
    default:
      return null;
  }
}

/**
 * The steps of a multi-transaction action (allow, allow, act) with each one's reason and live state. Opened by
 * `useTxFlow().start` when an action needs more than one transaction; render it once next to the action's button.
 */
export function TxFlowDialog({ flow }: { flow: TxFlowState }) {
  // Focus lands on the step list when the dialog opens: screen readers start at the steps, and no link starts
  // out highlighted.
  const listRef = useRef<HTMLOListElement>(null);
  const f = flow.flow;
  if (!f) return null;
  const n = f.steps.length;
  const walletStep = flow.states.some((s) => s.status === "wallet");

  const title = flow.finished ? f.done : flow.failed ? "Didn't go through" : f.title;
  const description = flow.finished
    ? (f.doneDetail ?? "Every step went through.")
    : flow.failed
      ? flow.states[0]?.status === "failed"
        ? "Nothing was sent. Try again to start over."
        : "The steps before it went through and stay done. Nothing after it was sent. Try again to continue from the failed step."
      : `${n} transactions, one after another. Your wallet asks you to confirm each one.`;

  return (
    <Dialog open={flow.open} onOpenChange={flow.setOpen}>
      <DialogContent className="gap-5 sm:max-w-[460px]" initialFocus={listRef}>
        <DialogHeader>
          <DialogTitle className="pr-8 text-2xl">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <ol ref={listRef} tabIndex={-1} className="flex flex-col outline-none" aria-label="Steps" aria-live="polite">
          {f.steps.map((step, i) => {
            const state = flow.states[i] ?? { status: "waiting" };
            const active = state.status === "wallet" || state.status === "pending";
            return (
              <li key={i} className="relative flex gap-3.5 pb-5 last:pb-0" aria-current={active ? "step" : undefined}>
                {i < n - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-8 bottom-0 left-[15px] w-0.5 rounded-full transition-colors",
                      state.status === "done" ? "bg-primary/70" : "bg-border",
                    )}
                  />
                )}
                <StepIcon state={state} index={i} />
                <div className="flex min-w-0 flex-col gap-0.5 pt-1 text-sm">
                  <span className={cn("font-medium", state.status === "waiting" && "text-muted-foreground")}>{step.label}</span>
                  <span className="text-[13px] text-muted-foreground">{step.detail}</span>
                  <span className="text-[13px]">
                    <StepStatusLine state={state} />
                  </span>
                </div>
              </li>
            );
          })}
        </ol>

        {flow.error && (
          <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {flow.error}
          </p>
        )}

        <DialogFooter>
          {flow.running ? (
            <Button size="lg" className="w-full" disabled>
              <Spinner data-icon="inline-start" />
              {walletStep ? "Confirm in your wallet" : "Waiting for the network…"}
            </Button>
          ) : flow.failed ? (
            <>
              <Button size="lg" variant="outline" onClick={() => flow.setOpen(false)}>
                Close
              </Button>
              <Button size="lg" className="sm:flex-1" onClick={() => flow.retry()}>
                Try again
              </Button>
            </>
          ) : flow.finished && f.doneAction ? (
            <>
              <Button size="lg" variant="outline" onClick={() => flow.setOpen(false)}>
                Close
              </Button>
              <Button
                size="lg"
                className="sm:flex-1"
                onClick={() => {
                  flow.setOpen(false);
                  f.doneAction?.onClick();
                }}
              >
                {f.doneAction.label}
              </Button>
            </>
          ) : (
            <Button size="lg" className="w-full" onClick={() => flow.setOpen(false)}>
              Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The action's button, aware of the flow: its label when idle, the single transaction's state, or, while a
 * multi-step flow runs with its dialog closed, "Step 2 of 3 · view progress" (reopens the dialog).
 */
export function FlowButton({
  flow,
  label,
  disabled,
  onClick,
  className,
  size = "lg",
  variant,
}: {
  flow: TxFlowState;
  label: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  size?: React.ComponentProps<typeof Button>["size"];
  variant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const total = flow.flow?.steps.length ?? 0;
  if (flow.running) {
    return (
      <Button size={size} variant={variant} className={className} onClick={flow.show}>
        <Spinner data-icon="inline-start" />
        Step {flow.currentStep} of {total}
        {!flow.open && <span className="opacity-80">· view progress</span>}
      </Button>
    );
  }
  if (flow.busy) {
    return (
      <Button size={size} variant={variant} className={className} disabled>
        <Spinner data-icon="inline-start" />
        {flow.singleStatus === "wallet" ? "Confirm in your wallet" : "Waiting for the network…"}
      </Button>
    );
  }
  return (
    <Button size={size} variant={variant} className={className} disabled={disabled} onClick={onClick}>
      {label}
    </Button>
  );
}

/**
 * Under a button: what one click will ask the wallet for, when it's more than one transaction.
 * `steps` are lowercase phrases: ["allow mUSDC", "allow mWETH", "open your Syndicate"].
 */
export function FlowPlan({ steps, className }: { steps: string[]; className?: string }) {
  if (steps.length < 2) return null;
  const list = `${steps.slice(0, -1).join(", ")}, then ${steps[steps.length - 1]}`;
  return (
    <p className={cn("text-[13px] text-muted-foreground", className)}>
      One click, {steps.length} transactions: {list}. Your wallet asks you to confirm each.
    </p>
  );
}
