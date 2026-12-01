"use client";

import { formatUnits } from "viem";

import { LiquidityChart } from "@/components/liquidity-chart";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PoolPricing } from "@/hooks/use-market";
import { formatUsd } from "@/lib/format";
import { parseAmount, toInput, type DerivedSetup, type SetupState } from "@/lib/setup";

type Balance = { balance: bigint };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border bg-card p-6">
      <h2 className="text-[22px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function PercentInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <InputGroup>
      <InputGroupInput id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      <InputGroupAddon align="inline-end">
        <InputGroupText>%</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}

/**
 * The fields to open a Syndicate (capital, range, floor, public terms, slippage). Used by "Open a Syndicate" and
 * by filling an order. The parent owns the state and the submit button; `derived` comes from `deriveSetup`.
 */
export function SetupFields({
  pool,
  state,
  setState,
  derived,
  balances,
  numbered = true,
  floorHint,
}: {
  pool: PoolPricing;
  state: SetupState;
  setState: (next: SetupState) => void;
  derived: DerivedSetup;
  balances: [Balance, Balance] | undefined;
  numbered?: boolean;
  floorHint?: string;
}) {
  const { token0, token1 } = pool;
  const set = (patch: Partial<SetupState>) => setState({ ...state, ...patch });
  const n = (i: number, title: string) => (numbered ? `${i}. ${title}` : title);
  const mix = derived.mix;
  const mixPct0 = mix && mix.unitUsd > 0 ? (mix.usd0 / mix.unitUsd) * 100 : 50;

  function onAmount0(value: string) {
    const patch: Partial<SetupState> = { input0: value };
    if (state.pay === "both" && state.matchMix && mix) {
      const a = parseAmount(value, token0.decimals);
      if (a === 0n) patch.input1 = "";
      else if (a > 0n && mix.amount0 > 0n) patch.input1 = toInput((a * mix.amount1) / mix.amount0, token1.decimals, token1.decimals > 6 ? 6 : 2);
    }
    set(patch);
  }
  function onAmount1(value: string) {
    const patch: Partial<SetupState> = { input1: value };
    if (state.pay === "both" && state.matchMix && mix) {
      const a = parseAmount(value, token1.decimals);
      if (a === 0n) patch.input0 = "";
      else if (a > 0n && mix.amount1 > 0n) patch.input0 = toInput((a * mix.amount0) / mix.amount1, token0.decimals, token0.decimals > 6 ? 6 : 2);
    }
    set(patch);
  }

  const amountField = (which: 0 | 1, label: string) => {
    const token = which === 0 ? token0 : token1;
    const raw = which === 0 ? derived.a0 : derived.a1;
    const usd = which === 0 ? derived.usd0 : derived.usd1;
    const balance = balances?.[which].balance;
    const over = balance !== undefined && raw > balance;
    return (
      <Field data-invalid={over || undefined} className="min-w-0 flex-[1_1_220px]">
        <FieldLabel htmlFor={`setup-amount${which}`}>{label}</FieldLabel>
        <InputGroup className="h-14">
          <InputGroupInput
            id={`setup-amount${which}`}
            inputMode="decimal"
            placeholder="0.0"
            className="font-heading text-2xl"
            value={which === 0 ? state.input0 : state.input1}
            onChange={(e) => (which === 0 ? onAmount0(e.target.value) : onAmount1(e.target.value))}
            aria-invalid={over || undefined}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>{token.symbol}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <FieldDescription>
          {raw > 0n && <span className="text-foreground">≈ {formatUsd(usd)}. </span>}
          {balance !== undefined &&
            `Wallet: ${Number(formatUnits(balance, token.decimals)).toLocaleString("en-US", { maximumFractionDigits: token.decimals > 6 ? 4 : 2 })} ${token.symbol}`}
          {over && <span className="text-destructive"> Not enough.</span>}
        </FieldDescription>
      </Field>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <Section title={n(1, "Your capital")}>
        <ToggleGroup aria-label="Pay with" value={[state.pay]} onValueChange={(v) => v[0] && set({ pay: v[0] as SetupState["pay"] })}>
          <ToggleGroupItem value="0" variant="chip" size="sm" className="h-9 px-4">
            {token0.symbol}
          </ToggleGroupItem>
          <ToggleGroupItem value="1" variant="chip" size="sm" className="h-9 px-4">
            {token1.symbol}
          </ToggleGroupItem>
          <ToggleGroupItem value="both" variant="chip" size="sm" className="h-9 px-4">
            Both
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="flex flex-wrap gap-3">
          {state.pay !== "1" && amountField(0, state.pay === "both" ? token0.symbol : "Amount")}
          {state.pay !== "0" && amountField(1, state.pay === "both" ? token1.symbol : "Amount")}
        </div>
        {state.pay === "both" ? (
          <Field orientation="horizontal" className="items-start gap-3">
            <Switch id="setup-match" checked={state.matchMix} onCheckedChange={(v) => set({ matchMix: v })} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="setup-match" className="font-normal">
                Match the range&apos;s mix
              </FieldLabel>
              <FieldDescription>
                Your range needs about {Math.round(mixPct0)}% {token0.symbol} and {Math.round(100 - mixPct0)}% {token1.symbol} by value
                today. In that mix nothing is swapped; otherwise the difference is swapped in the pool (0.3% fee).
              </FieldDescription>
            </div>
          </Field>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            Part of it is swapped in the pool to fit your range ({Math.round(mixPct0)}% {token0.symbol} today). You pay the 0.3% pool fee on that part.
          </p>
        )}
        {derived.capitalUsd > 0 && <p className="text-sm">Worth about {formatUsd(derived.capitalUsd)}.</p>}
      </Section>

      <Section title={n(2, "Range")}>
        <ToggleGroup
          aria-label="Range"
          value={[state.preset]}
          onValueChange={(v) => {
            const preset = v[0] as SetupState["preset"] | undefined;
            if (!preset) return;
            if (preset === "custom") {
              set({ preset, low: String(Math.round(derived.low || pool.basePriceUsd * 0.9)), high: String(Math.round(derived.high || pool.basePriceUsd * 1.1)) });
            } else set({ preset });
          }}
          className="flex-wrap"
        >
          {(["5", "10", "20"] as const).map((p) => (
            <ToggleGroupItem key={p} value={p} variant="chip" size="sm" className="h-9 px-4">
              ±{p}%
            </ToggleGroupItem>
          ))}
          <ToggleGroupItem value="custom" variant="chip" size="sm" className="h-9 px-4">
            Custom
          </ToggleGroupItem>
        </ToggleGroup>
        {state.preset === "custom" && (
          <div className="grid grid-cols-2 items-end gap-3">
            <Field>
              <FieldLabel htmlFor="setup-low">Low ($ per {pool.baseToken.symbol})</FieldLabel>
              <InputGroupInputDollar id="setup-low" value={state.low} onChange={(low) => set({ low })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="setup-high">High ($ per {pool.baseToken.symbol})</FieldLabel>
              <InputGroupInputDollar id="setup-high" value={state.high} onChange={(high) => set({ high })} />
            </Field>
          </div>
        )}
        {derived.low > 0 && derived.high > derived.low && (
          <LiquidityChart pool={pool} tickLower={derived.params.tickLower} tickUpper={derived.params.tickUpper} rangeLabel="Your range" />
        )}
        {derived.efficiency > 0 && (
          <p className="text-[13px] text-muted-foreground">
            About {Math.round(derived.efficiency)}× as fee-efficient as a full-range position while the price stays inside. Narrower
            earns more but needs rebalancing more often.
          </p>
        )}
      </Section>

      <Section title={n(3, "Your floor")}>
        <FieldGroup className="gap-3">
          <Field className="max-w-[50%]">
            <FieldLabel htmlFor="setup-floor">The least share you&apos;ll ever hold</FieldLabel>
            <PercentInput id="setup-floor" value={state.floorPct} onChange={(floorPct) => set({ floorPct })} />
          </Field>
          <FieldDescription>
            {floorHint ? `${floorHint} ` : ""}Fixed for the Syndicate&apos;s life. A higher floor means less room for followers but more trust.
            Withdrawing below it closes the Syndicate and records an auto-exit.
          </FieldDescription>
        </FieldGroup>
      </Section>

      <Section title={n(4, "Public terms")}>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field>
            <FieldLabel htmlFor="setup-fee">Fee for followers</FieldLabel>
            <PercentInput id="setup-fee" value={state.feePct} onChange={(feePct) => set({ feePct })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="setup-minjoin">Minimum join</FieldLabel>
            <InputGroupInputDollar id="setup-minjoin" value={state.minJoinUsd} onChange={(minJoinUsd) => set({ minJoinUsd })} />
          </Field>
        </div>
        <p className="text-[13px] text-muted-foreground">
          You can change these any time. Each follower keeps the fee they joined with.
        </p>
        <Field className="max-w-[50%]">
          <FieldLabel htmlFor="setup-slippage">Max slippage</FieldLabel>
          <PercentInput id="setup-slippage" value={state.slippagePct} onChange={(slippagePct) => set({ slippagePct })} />
        </Field>
      </Section>
    </div>
  );
}

function InputGroupInputDollar({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <InputGroup>
      <InputGroupAddon>
        <InputGroupText>$</InputGroupText>
      </InputGroupAddon>
      <InputGroupInput id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </InputGroup>
  );
}
