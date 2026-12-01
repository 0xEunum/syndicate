"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatUnits } from "viem";
import { useAccount, useChainId } from "wagmi";

import { FlowButton, FlowPlan, TxFlowDialog } from "@/components/tx-flow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDeployment } from "@/config/deployments";
import { syndicateOrderBookAbi } from "@/generated/contracts";
import type { OrderRow, PoolPricing } from "@/hooks/use-market";
import { useTxFlow, type FlowStep } from "@/hooks/use-tx-flow";
import { useWalletTokens } from "@/hooks/use-wallet-tokens";
import { useWriteContract } from "@/hooks/use-write-contract";
import { approvalStep } from "@/lib/flow-steps";
import { formatToken, formatUsd } from "@/lib/format";
import { parseAmount, usdToToken1 } from "@/lib/setup";

type Depth = "any" | "today" | "double";

function PercentOrDollar({ id, value, onChange, unit }: { id: string; value: string; onChange: (v: string) => void; unit: "%" | "$" }) {
  return (
    <InputGroup>
      {unit === "$" && (
        <InputGroupAddon>
          <InputGroupText>$</InputGroupText>
        </InputGroupAddon>
      )}
      <InputGroupInput id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      {unit === "%" && (
        <InputGroupAddon align="inline-end">
          <InputGroupText>%</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

function depthFor(order: OrderRow | undefined, pool: PoolPricing): Depth {
  if (!order || order.minPoolLiquidity === 0n || pool.liquidity === 0n) return "any";
  return Number(order.minPoolLiquidity) > Number(pool.liquidity) * 1.5 ? "double" : "today";
}

/**
 * Post an order (passive LP's own terms) or edit one. Editing changes terms only: the deposit is locked, because
 * `editOrder` can't change the amount or token. Every edit bumps the order's version.
 */
export function OrderForm({ pool, existing }: { pool: PoolPricing; existing?: OrderRow }) {
  const chainId = useChainId();
  const deployment = getDeployment(chainId);
  const router = useRouter();
  const { isConnected } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const flow = useTxFlow();
  const editing = Boolean(existing);
  const { token0, token1 } = pool;
  const usdIs1 = token1.symbol.toUpperCase().includes("USD");

  const [tokenSide, setTokenSide] = useState<"0" | "1">(
    existing ? (existing.token?.address.toLowerCase() === token0.address.toLowerCase() ? "0" : "1") : usdIs1 ? "1" : "0",
  );
  const [amount, setAmount] = useState(existing?.token ? formatUnits(existing.amount, existing.token.decimals) : "");
  const [feePct, setFeePct] = useState(existing ? String(existing.feeBps / 100) : "10");
  const [minManagerUsd, setMinManagerUsd] = useState(existing ? String(Math.round(existing.minManagerUsd)) : "100000");
  const [floorPct, setFloorPct] = useState(existing ? String(existing.minSkinPct) : "30");
  const [depth, setDepth] = useState<Depth>(depthFor(existing, pool));

  const token = tokenSide === "0" ? token0 : token1;
  const usdPerToken = tokenSide === "0" ? pool.usdPerToken0 : pool.usdPerToken1;
  const [wallet] = useWalletTokens([token], deployment?.orderBook);
  const raw = parseAmount(amount, token.decimals);
  const amountUsd = raw > 0n ? Number(formatUnits(raw, token.decimals)) * usdPerToken : 0;
  const fee = Number(feePct);
  const floor = Number(floorPct);
  const minManager = Number(minManagerUsd.replaceAll(",", ""));
  const minPoolLiquidity = depth === "any" ? 0n : depth === "today" ? pool.liquidity : pool.liquidity * 2n;

  let problem: string | null = null;
  if (!editing && raw < 0n) problem = "Enter a number for your deposit.";
  else if (!editing && isConnected && raw > wallet.balance) problem = `Not enough ${token.symbol} in your wallet.`;
  else if (!(fee >= 0 && fee <= 100)) problem = "The fee must be between 0% and 100%.";
  else if (!(minManager >= 0)) problem = "Set how much the manager must invest (0 for no minimum).";
  else if (!(floor > 0 && floor <= 100)) problem = "The manager's floor must be between 0% and 100%.";
  const ready = (editing || raw > 0n) && !problem;
  const needsApproval = !editing && raw > 0n && wallet.allowance < raw;

  const terms = {
    cutBps: Math.round(fee * 100),
    minSkinBps: Math.round(floor * 100),
    minManagerValue: usdToToken1(minManager, pool),
    minPoolLiquidity,
  };

  const plan = needsApproval ? [`allow ${token.symbol}`, "post your order"] : [];

  function submit() {
    if (!deployment) return;
    const toPortfolio = { label: "See it in your Portfolio", onClick: () => router.push("/portfolio") };
    if (existing) {
      void flow.start({
        title: `Edit order ${existing.id}`,
        done: `Order ${existing.id} updated`,
        doneDetail: `Now version ${existing.version + 1}.`,
        steps: [
          {
            label: "Save terms",
            detail: "Updates your order's terms. Managers see the new version.",
            pending: "Saving your terms…",
            send: () =>
              writeContractAsync({ address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "editOrder", args: [existing.id, terms], chainId }),
          },
        ],
        doneAction: toPortfolio,
      });
      return;
    }
    const deposit = raw;
    const side = tokenSide === "0";
    const orderTerms = terms;
    const steps: FlowStep[] = [];
    if (needsApproval) {
      steps.push(approvalStep({ token, amount: deposit, spender: deployment.orderBook, spenderName: "the order book", chainId, write: writeContractAsync }));
    }
    steps.push({
      label: "Post order",
      detail: `Moves ${formatToken(deposit, token.decimals, token.symbol)} into the order book's escrow and lists your terms. Cancel any time before a manager fills it.`,
      pending: "Posting your order…",
      send: () =>
        writeContractAsync({ address: deployment.orderBook, abi: syndicateOrderBookAbi, functionName: "createOrder", args: [pool.key, side, deposit, orderTerms], chainId }),
    });
    void flow.start({ title: "Post your order", done: "Order posted", doneDetail: "Managers can see and fill it now.", steps, doneAction: toPortfolio });
  }

  const amountText = editing && existing?.token ? formatToken(existing.amount, existing.token.decimals, existing.token.symbol) : raw > 0n ? `${amount} ${token.symbol}` : `your ${token.symbol}`;

  let action: React.ReactNode;
  if (!isConnected) {
    action = (
      <ConnectButton.Custom>
        {({ openConnectModal }) => (
          <Button size="lg" className="w-full" onClick={openConnectModal}>
            Connect wallet to {editing ? "edit" : "post"}
          </Button>
        )}
      </ConnectButton.Custom>
    );
  } else {
    action = (
      <>
        <FlowButton flow={flow} className="w-full" label={editing ? "Save terms" : "Post order"} disabled={!ready} onClick={submit} />
        {ready && <FlowPlan steps={plan} />}
      </>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-7">
      <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-5">
        <section className="flex flex-col gap-4 rounded-2xl border bg-card p-6">
          <h2 className="text-[22px] font-semibold">Your deposit</h2>
          {editing ? (
            <>
              <Field>
                <FieldLabel htmlFor="order-pool">Pool, locked</FieldLabel>
                <InputGroup className="h-12 opacity-70">
                  <InputGroupInput
                    id="order-pool"
                    readOnly
                    aria-readonly="true"
                    value={`${pool.pairLabel}, ${pool.key.fee / 10_000}% fee`}
                    className="font-heading text-lg"
                  />
                </InputGroup>
                <FieldDescription>The pool can&apos;t change. To use another pool, cancel this order and post a new one there.</FieldDescription>
              </Field>
            <Field>
              <FieldLabel htmlFor="order-amount">Deposit, locked</FieldLabel>
              <InputGroup className="h-14 opacity-70">
                <InputGroupInput id="order-amount" readOnly aria-readonly="true" value={amountText} className="font-heading text-2xl" />
              </InputGroup>
              <FieldDescription>To change the amount or token, cancel the order and post a new one.</FieldDescription>
            </Field>
            </>
          ) : (
            <>
              <ToggleGroup aria-label="Token" value={[tokenSide]} onValueChange={(v) => v[0] && setTokenSide(v[0] as "0" | "1")}>
                <ToggleGroupItem value="0" variant="chip" size="sm" className="h-9 px-4">
                  {token0.symbol}
                </ToggleGroupItem>
                <ToggleGroupItem value="1" variant="chip" size="sm" className="h-9 px-4">
                  {token1.symbol}
                </ToggleGroupItem>
              </ToggleGroup>
              <Field data-invalid={(isConnected && raw > wallet.balance) || raw < 0n || undefined}>
                <FieldLabel htmlFor="order-amount">Amount, held by the contract until the order is filled or you cancel it</FieldLabel>
                <InputGroup className="h-14">
                  <InputGroupInput
                    id="order-amount"
                    inputMode="decimal"
                    placeholder="0.0"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="font-heading text-2xl"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{token.symbol}</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  {raw > 0n && <span className="text-foreground">≈ {formatUsd(amountUsd)}. </span>}
                  {isConnected &&
                    `Wallet: ${Number(formatUnits(wallet.balance, token.decimals)).toLocaleString("en-US", { maximumFractionDigits: token.decimals > 6 ? 4 : 2 })} ${token.symbol}. `}
                  Orders take one token; at the fill, part of it is swapped to fit the manager&apos;s range.
                </FieldDescription>
              </Field>
            </>
          )}
        </section>

        <section className="flex flex-col gap-5 rounded-2xl border bg-card p-6">
          <h2 className="text-[22px] font-semibold">Your terms</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="order-fee">Fee you&apos;ll pay the manager</FieldLabel>
              <PercentOrDollar id="order-fee" unit="%" value={feePct} onChange={setFeePct} />
              <FieldDescription>A share of the trading fees your money earns. Locked for as long as you stay.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="order-minmanager">Manager must invest at least</FieldLabel>
              <PercentOrDollar id="order-minmanager" unit="$" value={minManagerUsd} onChange={setMinManagerUsd} />
              <FieldDescription>Their own money, in the same position as yours, valued when the order is filled.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="order-floor">Manager must always keep at least</FieldLabel>
              <PercentOrDollar id="order-floor" unit="%" value={floorPct} onChange={setFloorPct} />
              <FieldDescription>If they drop below it, the Syndicate closes and everyone is paid out.</FieldDescription>
            </Field>
            <Field>
              <span className="text-sm font-medium">Pool depth at least (optional)</span>
              <ToggleGroup aria-label="Pool depth" value={[depth]} onValueChange={(v) => v[0] && setDepth(v[0] as Depth)}>
                <ToggleGroupItem value="any" variant="chip" size="sm" className="h-9 px-4">
                  Any
                </ToggleGroupItem>
                <ToggleGroupItem value="today" variant="chip" size="sm" className="h-9 px-4">
                  Today&apos;s
                </ToggleGroupItem>
                <ToggleGroupItem value="double" variant="chip" size="sm" className="h-9 px-4">
                  2× today
                </ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>Keeps your money out of thin pools. Checked against the pool&apos;s liquidity when the order is filled.</FieldDescription>
            </Field>
          </div>
        </section>
      </div>

      <aside className="flex min-w-0 flex-[1_1_340px] flex-col gap-5 rounded-2xl border bg-card p-6 lg:sticky lg:top-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[22px] font-semibold">In plain words</h2>
          {existing && <Badge variant="outline">Version {existing.version}</Badge>}
        </div>
        <p className="leading-relaxed">
          You put in <strong className="text-highlight">{amountText}</strong> and pay{" "}
          <strong className="text-highlight">{Number.isFinite(fee) ? `${fee}%` : "—"}</strong> of your fees to a manager who invests at least{" "}
          <strong className="text-highlight">{formatUsd(minManager || 0)}</strong> of their own and never holds less than{" "}
          <strong className="text-highlight">{Number.isFinite(floor) ? `${floor}%` : "—"}</strong> of the position.
        </p>
        <ol className="flex list-decimal flex-col gap-2 border-t pt-4 pl-5 text-sm">
          <li>Your deposit waits in the contract, not with anyone.</li>
          <li>A manager who meets every term fills it.</li>
          <li>You&apos;re the first follower of their new Syndicate, at your fee.</li>
        </ol>
        <p className="text-[13px] text-muted-foreground">
          {editing
            ? `Saving makes this version ${(existing?.version ?? 0) + 1}. A manager filling version ${existing?.version} is rejected and sees your new terms.`
            : "Change the terms or cancel any time before it's filled. A fill against older terms is rejected."}
        </p>
        {problem && <FieldError>{problem}</FieldError>}
        {action}
        <TxFlowDialog flow={flow} />
        {editing && (
          <Button variant="ghost" render={<Link href="/portfolio" />}>
            Back to Portfolio
          </Button>
        )}
      </aside>
    </div>
  );
}
