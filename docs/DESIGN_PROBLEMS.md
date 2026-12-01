# Syndicate: Design Problems

Every design problem we hit while designing and building Syndicate, and how each was solved. For how Syndicate works today, see [README.md](../README.md); for the hackathon context and the full story, see [PROJECT_IDEA.md](PROJECT_IDEA.md).

**Status legend:** ✅ Solved · 🟡 Proposed (direction chosen, details open) · ❌ Open

---

## How the design evolved

| Phase                          | Date        | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Problems |
| ------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **1. Original Syndicate**      | Nov 2026    | One passive LP (Alex) posts an order with his terms; one manager (Bob) matches it by putting his own capital in the same v4 position at Alex's minimum ratio. Inspired by the only prior attempt, CoPool Hook (UHI-3), and its gaps (see "Prior art" below).                                                                                                                                                                                                   | P1–P18   |
| **2. Copy-LP**                 | 26 Nov 2026 | After Tom Wade's feedback (_"invert it [...] Bob is investing with a large amount and allow others to copy [...] take x% [...] browse peoples history"_): a manager opens a Syndicate with his own capital and **many followers** join it. Fills the slide's gap _"No multi-follower or copy-LP version exists."_ Tom confirmed on 27 Nov: _"he carries all of the others with it [...] he would effectively control all of the LP positions in a single LP."_ | P19–P24  |
| **3. Hybrid market** (current) | 27 Nov 2026 | Both sides can make the first move: followers join Syndicates **or** post orders with their own terms; managers open Syndicates **or** fill orders. Brings back phase 1's best idea (the passive LP sets the protection) on top of phase 2.                                                                                                                                                                                                                    | P25–P30  |

Most phase 1 solutions carry through unchanged (fee collection, atomic rebalance, no oracle, the hook as referee, rebalance caps, swap-to-mix, history). Where a later phase replaced one, its section says so.

---

## Current architecture (phase 3)

- **`SyndicateOrderBook` is the market.** Passive LPs' orders (escrow, version counter); `fillOrder` checks every term and has the router open the Syndicate (`openFor`) and add the order's owner as first follower (`joinFor`). (P28, P29, P30)
- **`SyndicateRouter` keeps the books.** Syndicates (one v4 position each, `salt = syndicateId`), the manager's and each follower's shares and locked fee, a gross per-share fee accumulator, per-share payouts at close, claimable balances. (P4, P7, P19, P20, P22, P25)
- **`SyndicateHook` is the referee.** Block-start snapshot, mandatory action labels, rebalance caps, per-Syndicate and per-manager history. (P10, P11, P13, P17, P24)
- **One shared path for open, fill, join and rebalance:** inside one `unlock` callback, collect fees, swap to the range's token mix in the same pool, add. (P5, P14, P15, P19)
- **Skin in the game:** the manager's minimum skin is fixed per Syndicate; it caps joins and its breach auto-exits everyone. (P21, P26)
- **No oracle:** every valuation uses the hook's block-start snapshot. (P6, P10)
- **Market-priced terms:** managers set public fees (editable for new followers), passive LPs set order terms; each follower's fee is locked at join. (P2, P3, P12, P25, P27)
- **Pools are created with the Syndicate hook;** the demo seeds its own. (P8)

---

## Phase 1: Original Syndicate (P1–P18)

One Alex, one Bob, one shared position. Terms here use the phase 1 names (Alex, Bob, order, match, ratio).

### ✅ P1: How fees are split

**Problem:** One position earns fees for two people. How is the pot divided, and where does Bob's incentive come from?

**Solution:** Split pro-rata by liquidity share, then move the agreed cut from Alex's portion to Bob.

Worked example: range fee pot $300,000/day, $500k from other LPs in the range, Bob $50k, Alex $10k (5% cut).

|       | Share of position | Position fees | 5% cut | Final per day |
| ----- | ----------------- | ------------- | ------ | ------------- |
| Bob   | 50/60 = 83.33%    | $26,786       | +$268  | $27,054       |
| Alex  | 10/60 = 16.67%    | $5,357        | −$268  | $5,089        |
| Total |                   | $32,143       | $0     | $32,143       |

### ✅ P2: "First in line" waterfalls

**Problem:** Could ordering (Bob paid first, or Alex paid first) avoid needing a cut?

**Solution:** No. The pair's total is fixed, so any ordering is just a cut under another name.

| Rule                        | Bob/day | Alex/day | Equivalent cut        |
| --------------------------- | ------- | -------- | --------------------- |
| Split by share, no cut      | $26,786 | $5,357   | 0%                    |
| Split by share + 5% cut     | $27,054 | $5,089   | 5%                    |
| Bob first in line           | $27,273 | $4,870   | 9.09%                 |
| Original idea (Bob $27,516) | $27,516 | $4,627   | 13.6%                 |
| Alex first in line          | $26,261 | $5,882   | −9.8% (Bob pays Alex) |

Use an explicit cut percentage. It's clearer for users and for the pitch.

### ✅ P3: Bob's dilution

**Problem:** Fees are a fixed pot set by trading volume, not by capital. When Alex joins, his fees come out of the same pot Bob was already earning from. In the example above, Bob alone earns $27,273/day; with Alex at a 5% cut he earns $27,054, which is **$219 less**.

**Solution:** Bob's change from taking Alex is exactly:

```
Δ_bob = AlexFees × (cut − b)        where  b = L_bob / (L_others_in_range + L_bob)
```

`b` is Bob's share of the range's liquidity **before** Alex joins. Bob gains only when `cut > b`, so `b` is the **break-even cut**.

- In a thin range (Bob is 9.09% of it), a 5% cut loses Bob $219/day: skip it.
- In a deep range (b ≈ 0.06%), a 5% cut is almost pure gain: fill it.

The dilution then lands on the other LPs in the range, not on Bob.

**Implementation:**

- A `breakEvenCut(poolId, tickLower, tickUpper, bobLiquidity)` view.
- The UI shows "Bob gains / loses $X per day" before he fills.
- **Not enforced in the hook.** It protects Bob, who can decide for himself, and an on-chain check can be gamed by adding liquidity in the same transaction. If Alex's cut is too low for every pool, the order just waits, and Alex can choose to raise it.
- Compute `b` from **L at the current tick** (`StateLibrary.getLiquidity`), not from dollar TVL. A dollar in a narrow range buys far more L than a dollar in a wide one.

### ✅ P4: Collecting fees

**Problem:** v4 doesn't pay fees per swap, and any liquidity change realizes them.

**Solution:**

- Inside the `unlock` callback, collect the position's fees with a zero-liquidity `modifyLiquidity`. v4 credits them to the caller's delta, and `afterRemoveLiquidity` also receives `feesAccrued` separately from the principal.
- **Always collect before any share change** (Bob withdraws, Alex exits, rebalance), so fees are split at the old shares.
- Split both tokens.

### ✅ P5: Atomic rebalance

**Problem:** A rebalance must not leave a partial state.

**Solution:** Remove liquidity, collect fees and add liquidity to the new range inside one `unlock` callback. If any step fails, the whole transaction reverts.

### ✅ P6: Ratio check without an oracle

**Problem:** "$10k vs $50k" needs a price.

**Solution:** Both parties are in the same range, so compare liquidity units. Use `LiquidityAmounts` (`contracts/lib/v4-periphery/src/libraries/LiquidityAmounts.sol`) to convert token amounts to L.

At match time the two deposits arrive as different tokens (P15), so they're valued once at the hook's block-start price to divide the deal's L between Alex and Bob. From then on, shares are fixed ratios of the position's L, and no price is needed.

### ✅ P7: Payouts that can be blocked

**Problem:** If Bob's withdrawal pushes tokens to Alex, a failing transfer (a blocklisted address, a token with transfer callbacks) can block Bob.

**Solution:** Credit claimable balances; users withdraw their own.

### ✅ P8: Hook only works in its own pools

**Problem:** Syndicate can't attach to existing ETH/USDC pools.

**Solution:** The demo deploys and seeds its own pool, and the pitch says so. The order names the pool.

### ✅ P9: What the safety threshold measures

> Phase 2–3: the threshold became the manager's **minimum skin** (P21, P26), still measured in shares.

**Problem:** "Bob keeps ≥ 80% of his original commitment" in what units? Dollars need a price. L changes after every rebalance.

**Solution:** Measure in **shares** of the deal: `bobShares / alexShares ≥ threshold × minRatio`, where Alex sets both the threshold and the ratio in his order. IL hits both parties equally, so the share ratio is unaffected by price moves.

### ✅ P10: The TVL floor can be gamed

**Problem:** v4 doesn't track per-pool token balances, and active liquidity can be inflated just-in-time to pass a check.

**Solution:** Use active liquidity (L) as the floor, read from the hook's **block-start snapshot** (P11), not the live value. Liquidity added just-in-time in the same block can't inflate it.

### ✅ P11: What does the hook itself do?

**Problem:** The router does the ratio check, the fee split and settlement. A judge will ask "why is this a hook?"

**Solution:** _The router keeps the books, the hook is the referee._ The hook sees every pool action before it happens, so it enforces the rules:

1. **Block-start snapshot (manipulation guard).** On the first hook call in each block (`beforeSwap`, `beforeAddLiquidity`, `beforeRemoveLiquidity`), store `sqrtPriceX96`, the tick and active liquidity. Any manipulation in the block happens after the snapshot. Used by P10 (liquidity floor), P13 (price check) and P15 (valuing deposits).
2. **Rebalance enforcement** in `beforeAddLiquidity`. For Syndicate positions (sender = router, `dealId` in `hookData`), check that the new range contains the current tick, the cooldown has passed, and the price is within the cap of the block-start price. Revert otherwise.
3. **Deal ledger** in `afterRemoveLiquidity`. The hook receives `feesAccrued` there, so it records each deal's fees, duration and exit reason (P17).
4. **Mandatory rules.** Checks run on every change to a Syndicate position, never opt-in through `hookData` (the CoPool lesson).

**Limit:** an attacker who controls block building across consecutive blocks can still move the price across a block boundary. That costs real arbitrage losses; state it openly.

### ✅ P12: Bob's incentive is small

> Phase 2–3: largely solved by many followers per manager: his upside grows with every follower.

**Problem:** In a deep pool, Bob's extra income is about `cut × AlexCapital / BobCapital`. At a 5% cut and a 5:1 ratio, that's **+1%**.

**Solution:** The order book prices it. Every Alex sets their own cut and ratio, and Bob fills the orders that pay. Bob's capital is the bottleneck (every deal needs his money at the deal's ratio), so across any number of deals his yield boost is about **cut ÷ ratio**:

| Order terms  | Bob's boost |
| ------------ | ----------- |
| 5% cut, 5:1  | +1%         |
| 10% cut, 3:1 | +3.3%       |
| 20% cut, 2:1 | +10%        |

Alex chooses the trade-off: a lower ratio attracts Bob but gives Alex less protection. The UI shows Bob "this order boosts your yield by X%" alongside the break-even check (P3). On-chain deal history (P17) adds reputation on top.

### ✅ P13: Bob can profit by draining value through a rebalance

**Problem:** Skin in the game doesn't fully protect Alex. If Bob rebalances in a way that loses value V to a trade he's on the other side of (sandwiching his own rebalance swap, or choosing a range at a manipulated price), he absorbs 5/6 of the loss but keeps all of V: **net +V/6**.

**Solution:** Split the responsibilities.

- **Bob sets the operational values** on each rebalance: the new range, his slippage tolerance, and the timing. Alex is passive and never touches ticks.
- **The hook enforces fixed safety caps** that Bob can't override (P11):
  1. The new range must contain the current tick.
  2. A cooldown between rebalances.
  3. The price must be within X bps of the block-start price, so Bob can't move the price and rebalance in the same block.
- **Cap values:** a protocol default for the MVP. Later, Alex can pick a plain-language preset (Conservative / Balanced / Aggressive) that maps to cap values.

If Bob could set the caps himself, they wouldn't protect Alex; that's why they're fixed or Alex-selected. These caps are what make the "Bounded Curator Permissions" claim true.

### ✅ P14: A rebalance needs a swap

**Problem:** A range containing the current price needs both tokens, but once the price leaves a range the position holds only one. Example: $60k in $2,300–$2,700, ETH rises to $2,800, the position is ~61,100 USDC and 0 ETH and earns nothing. The new range $2,600–$3,000 needs ~48% ETH / 52% USDC.

**Solution:** Swap in the same pool, inside the same `unlock` callback:

1. Remove all liquidity from the old range and collect and split fees (P4).
2. Swap the excess token in the deal's own pool. Bob passes `minLiquidity`, the minimum liquidity he accepts (his slippage limit; one number covers both the swap and the add). The hook's P13 caps (block-start price check, cooldown) guard against manipulation.
3. Add the result to the new range.

v4's flash accounting means only the **net** token movement is settled at the end; nothing leaves the PoolManager between steps.

- The swap cost (pool fee + price impact) is shared pro-rata, so Bob pays most of it and won't rebalance more often than it's worth.
- Leftover dust (the swap never hits the exact mix) stays in the deal as an idle balance owned pro-rata and is included in the next rebalance.
- Prior art: Arrakis (swap via external router + oracle check), Gamma and Charm (base + one-sided "limit" position instead of swapping, TWAP check). The limit-position trick is a possible post-MVP upgrade for leftovers.
- Post-hackathon: route the swap through other pools or an aggregator for better prices.

### ✅ P15: Alex deposits before the range is known

**Problem:** The range decides the mix of token0 and token1, and Bob picks the range after Alex has posted.

**Solution:** Single-token deposits, and the match uses the same "swap to the mix, then add" path as a rebalance (P14).

1. **Alex escrows one of the pool's two tokens** in the router when posting the order (e.g. 10,000 USDC or 4 ETH). The order is denominated in tokens, not dollars, since there's no oracle. Alex can cancel and withdraw anytime before a match.
2. **Bob matches** with either or both of the pool's tokens and picks the range.
3. **In one `unlock` callback,** the router:
   - values both deposits at the hook's **block-start price** (P11) and sets shares in proportion to value; the minimum ratio is checked on these values;
   - computes the token mix the range needs for the combined capital and does **one netted swap** in the pool (Alex's USDC and Bob's ETH partly cancel out, so the swap is smaller), with Bob's `minLiquidity` as the slippage limit;
   - adds the liquidity. Leftover dust stays in the deal as an idle balance, as in P14.
4. The swap cost is shared pro-rata, like a rebalance.

Code-wise, match and rebalance share one internal `_swapToMixAndAdd()`, so this adds little complexity.

**Limits for the MVP:**

- Only the pool's own two tokens. A different stablecoin (e.g. DAI into an ETH/USDC pool) needs a second pool or an aggregator; post-hackathon.
- ERC-20 pools only: native ETH pools aren't supported in the MVP (use WETH).

### ✅ P16: Alex changes terms while Bob's match is in the mempool

> Phase 3: the same version check protects order fills (P28); `maxCutBps` does the same for joins (P27).

**Problem:** Alex can edit an order freely until it's matched. But between Bob signing `match()` and its inclusion in a block, his transaction is public in the mempool. Alex (or a bot) can front-run it with `editOrder()`, e.g. raising the cut from 10% to 40%. Bob still meets the ratio, so his match **succeeds on terms he never agreed to**. Edits that make the match fail (higher ratio, cancel) are harmless; edits that keep it valid but worse for Bob are the danger. It can also happen innocently if Alex edits in the same block.

**Solution:** Each order has a `version` counter, incremented on every edit. Bob calls `match(orderId, expectedVersion, ...)`, which reverts if the version changed. One storage slot and one check; Alex's freedom to edit before a match is unchanged.

### ✅ P17: Track record metrics

**Problem:** "Verifiable track record" needs defined metrics. Fees in token units are easy. IL needs a price, and the pool's price at the moment of exit can be manipulated.

**Solution:** A per-deal **deal history**, written by the hook (P11), measured at the **position level**. The position is what Bob manages, so its performance is his performance; Alex's and Bob's personal numbers follow from their shares.

Only the router can modify Syndicate positions (sender check), so the router's `hookData` can be trusted to label each action: `MATCH`, `REBALANCE`, `WITHDRAW`, `EXIT`. Rebalances move liquidity internally and aren't counted as deposits or withdrawals.

Stored per deal:

| Field                                                | Source                          |
| ---------------------------------------------------- | ------------------------------- |
| `manager`, `pool`, `openedAt`, `closedAt`            | match / final exit              |
| `amount0In`, `amount1In` (cumulative deposits)       | `MATCH` deltas                  |
| `amount0Out`, `amount1Out` (cumulative withdrawals)  | `WITHDRAW` / `EXIT` deltas      |
| `fees0`, `fees1`                                     | `feesAccrued` in hook callbacks |
| `rebalanceCount`                                     | `REBALANCE` actions             |
| `exitReason`: `ALEX_EXIT`, `BOB_CLOSED`, `AUTO_EXIT` | final action                    |

One headline metric, computed when the deal closes, **net result vs HODL**, valued in token1 at the hook's **block-start price** (can't be manipulated within the block):

```
hodlValue = amountsIn valued at the exit price
dealValue = amountsOut + fees valued at the exit price
netVsHodl = dealValue − hodlValue        (positive = the management beat simply holding)
```

Stored per manager (cheap counters): `dealsOpened`, `dealsClosed`, `autoExits` (times Bob triggered an abandonment exit, the strongest negative signal), `sumNetVsHodl`.

**Out of scope for v1:** drawdown and per-epoch IL (they need continuous tracking) and scoring or leaderboards (off-chain, using these fields).

### ✅ P18: Alex's baseline

**Problem:** The dilution math compares Alex against "Alex alone in the same range," but Alex's whole reason to use Syndicate is that he can't manage a range.

**Solution:** Compare Alex against what he can actually do without Syndicate:

1. **HODL**, just holding the tokens. Measured on-chain by `netVsHodl` (P17).
2. **Full-range LP**, the "set and forget" option (v2-style). This is the pitch baseline.

The pitch number is capital efficiency. A range of $2,300–$2,700 around $2,500 provides about **25× the liquidity per dollar** of a full-range position, so while in range it earns about 25× the fees per dollar. After a 10% cut, Alex keeps about **22.5×**.

Be honest about the trade-off: concentration amplifies IL too, and the position only earns while in range. That's exactly why Alex needs a manager, and why that manager must carry 5× the same downside. The pitch story:

> Alex alone: full-range, ~1× fees, no effort. Alex alone in a tight range: ~25× fees, but he can't manage it. Alex with Syndicate: ~22.5× fees, managed by someone with 5× more at stake in the same position.

For the demo, show one deal side by side against a full-range position of the same size over the same simulated price path.

---

## Phase 2: Copy-LP, one manager and many followers (P19–P24, 2026-11-26)

**Why:** Tom's feedback on the original idea: _"invert it a little, show that Bob is investing with a large amount and allow others to copy trade [...] and take x% of the profit he gains [...] you could browse peoples history."_

|                  | v1 (built first)               | v2 (copy-LP)                                                                 |
| ---------------- | ------------------------------ | ---------------------------------------------------------------------------- |
| Who starts       | Alex posts an order with terms | **The leader (Bob) opens a Syndicate** with his own capital, range and terms |
| Who joins        | One Bob matches                | **Many followers** join the leader's position                                |
| Leader earns     | Cut of one Alex's fees         | **Cut of every follower's fees**                                             |
| Skin in the game | Bob ≥ Alex × ratio             | **Leader keeps ≥ his declared share of the position**                        |
| Discovery        | Browse orders                  | **Browse leaders by on-chain history**                                       |

**What carries over unchanged:** the hook as referee (P11), block-start snapshot (P10), rebalance caps (P13), swap-to-mix-and-add (P14, P15), one shared position per Syndicate, claimable balances (P7), deal history (P17), no oracle (P6). **What improves:** P12. The leader's upside now grows with every follower who trusts him, instead of being capped at cut ÷ ratio from one Alex. **What went away in phase 2:** orders, matching and order versions (P16). **Phase 3 brings them back** as passive LP orders (P28, P29), with the liquidity floor (P10) as an order term again.

### ✅ P19: Joining an existing position: how many shares?

**Problem:** Followers join a live position at any time, at any price. New shares must be fair to everyone already in.

**Solution:** Vault-style minting at the hook's **block-start price**: `newShares = totalShares × valueAdded / valueBefore`. `valueAdded` is what the joiner's deposit actually added (liquidity added + leftover dust) after the join's own swap, so the joiner pays their own swap cost instead of the existing holders. The joiner passes `minShares` as slippage protection. The leader can top up the same way.

### ✅ P20: Fees for many followers

**Problem:** Crediting every follower on every fee collection would loop over all followers (gas grows without bound).

**Solution:** A **fee-per-share accumulator** for the followers' side (the MasterChef pattern). On each collection: the leader's own share plus the cut on the followers' fees go straight to the leader's claimable balance; the followers' net fees increase `accFeePerShare`. Each follower's pending fees are `shares × acc − debt`, settled whenever their shares change. O(1) per action, whatever the number of followers.

### ✅ P21: The skin rule with many followers

**Problem:** v1 compared Bob to one Alex. Now the leader's capital must stay meaningful against everyone's.

**Solution:** The leader declares `minSkinBps` when opening (e.g. 2,000 = he always holds ≥ 20% of the position):

- A join that would push the leader below it reverts: that's the Syndicate's **capacity**. The leader raises capacity by adding his own capital.
- A leader withdrawal that would break it **auto-exits the whole Syndicate** (Rule 2, now protecting every follower), recorded as `AUTO_EXIT` on his history.

### ✅ P22: Closing a Syndicate with many followers

**Problem:** Paying out every follower at close would also loop over all followers.

**Solution:** At close (leader closes, or auto-exit), the router removes all liquidity, pays the leader his share, and stores the followers' principal **per share**. Each follower later collects their own payout plus pending fees with one call (`leave` works on open and closed Syndicates). No loops.

### ✅ P23: Terms changing under followers

> Phase 3: relaxed. The **skin** stays fixed; the **public fee and minimum join** become editable because each follower's fee is locked at join (P25, P27).

**Problem:** If the leader could raise his cut or lower his skin after people joined, followers would be exposed (the v2 version of P16).

**Solution:** A Syndicate's cut and minimum skin are **fixed at opening**. Followers know exactly what they join; a leader who wants new terms opens a new Syndicate.

### ✅ P24: Browsing leaders

**Problem:** "Browse people's history" needs per-leader data, not just per-deal.

**Solution:** The hook's records become per Syndicate (tokens in/out, fees, rebalances, follower joins, exit reason, net vs HODL) and per leader (Syndicates opened and closed, total follower joins, auto-exits, total net vs HODL). The frontend lists leaders from these.

---

## Phase 3: Hybrid market, orders + Syndicates (P25–P30, approved 2026-11-27)

**Why:** Pure copy-LP (P19–P24) lost the original idea's best part: the passive LP setting protective terms and managers competing to meet them. The hybrid keeps both: a two-sided market where either side can make the first move.

|                  | Passive LP (Alex)                                                                     | Manager (Bob)                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Path A: take** | Join an existing Syndicate on the manager's public terms (e.g. 20% fee, $10k minimum) | Fill a passive LP's order: open a new Syndicate with Alex as first follower on Alex's terms, and set public terms for everyone after him |
| **Path B: make** | Post an order with his own terms when no Syndicate suits him                          | Open a Syndicate with public terms (e.g. 25% fee, $20k minimum) for followers to join                                                    |

Status of P23 changes: the **skin** stays fixed for a Syndicate's life; the **public fee and minimum join** become editable, because each follower's fee is locked at join (P25, P27).

### ✅ P25: Each follower pays their own fee

**Problem:** Alex, who filled in via his order, pays his 10%; later followers pay the public 15%. One cut per Syndicate (P20) can't express that.

**Solution:** The followers' accumulator tracks **gross** fees per share. Each follower's cut is locked when they join and applied when their fees are settled: the follower is credited their net, the leader his cut. Settlement happens on every share change and through `settleFor(syndicateId, follower)`, which anyone can call: a follower to collect their own fees, the leader to collect his cut from a follower. `settleMany(syndicateId, followers)` does the same for a list of followers in one transaction, so a manager can collect from everyone at once; `claimMany` likewise withdraws both tokens in one transaction (both added 2026-11-29, after the frontend design showed one transaction per follower or per token was impractical). Still O(1) per action and per follower; the only loop is over the list the caller passes.

### ✅ P26: Alex's protection after an order is filled

**Problem:** "The manager must add at least $X" is checked once, at fill. Without an ongoing rule the manager could add $X and withdraw most of it right after (the original Rule 2).

**Solution:** Alex's order also sets a **minimum skin %**. To fill, the manager must bring at least Alex's minimum amount **and** open the Syndicate with a skin ≥ Alex's %. The skin is fixed for the Syndicate's life and enforced exactly as in P21: joins above capacity revert, and a leader withdrawal below it auto-exits everyone. Alex's protection lives on inside the Syndicate.

### ✅ P27: Editable public terms without front-running followers

**Problem:** If the manager can change his public fee, he could raise it just before a follower's join lands (the P16 problem again).

**Solution:** The manager can change his **public fee** and **minimum join value** at any time; existing followers keep the fee they joined with. `join` takes a **`maxCutBps`** and reverts if the current public fee is higher. The minimum join is checked by value at the block-start price.

### ✅ P28: Passive LP orders

**Problem:** Alex needs a way to post his terms and have them honoured, safely.

**Solution:** An order escrows one of the pool's two tokens and sets: amount, max fee, minimum manager amount, minimum skin %, pool-liquidity floor. Alex can edit or cancel until it's filled; every edit bumps the order's version, and a fill must name the version it saw (P16 returns). The floor is checked against the block-start snapshot (P10).

### ✅ P29: Filling an order

**Problem:** What exactly happens when a manager accepts Alex's order?

**Solution:** `fillOrder` opens a **new** Syndicate in one transaction: the manager's capital (≥ Alex's minimum, valued at the block-start price) plus Alex's escrow, one position, Alex as first follower at his own fee, the manager's skin ≥ Alex's, and the manager's public terms for later followers. Alex pays his own swap cost and gets shares by value (P19). Pulling an order into an _existing_ Syndicate is left out for the hackathon (see below).

### ✅ P30: One router was too big to deploy (and crashed the compiler)

**Problem:** With orders added, `SyndicateRouter` compiled to ~32 KB, over Ethereum's 24 KB contract limit (EIP-170), so it could never be deployed. solc 0.8.26, which v4's `PoolManager` pins, also hit an internal compiler error ("Assembly exception for bytecode") on it; solc 0.8.30 compiles the same code, so it's a compiler bug, but we can't change compiler while the tests and Anvil script compile the `PoolManager` alongside our contracts.

**Solution:** One contract per job:

- **`SyndicateOrderBook`** (new, ~5 KB): orders, escrow and `fillOrder`.
- **`SyndicateRouter`** (~21 KB): Syndicates only. Two entry points, `openFor` and `joinFor`, accept calls **only from the order book**, wired once at deploy (`router.setOrderBook`, like `hook.setRouter`).
- **`SyndicateHook`** (~8 KB): unchanged.

`fillOrder` checks every order term, moves the manager's capital and the escrow straight to the router (measuring what arrived), then calls `openFor` and `joinFor` in the same transaction. The split also removed the compiler crash. Optimizer runs went from 44,444,444 to 200, trading a little gas per call for deploy size.

### Deferred to after the hackathon

- **Custom-term proposals:** a follower proposes a lower fee or minimum to an existing Syndicate; the manager approves or rejects.
- **Track-record filters on orders** (e.g. "only managers with no auto-exits"), using the hook's history.
- **Order expiry.**

---

## Prior art: CoPool Hook (UHI-3)

The only earlier attempt at delegated LP management.

**How it works:**

1. A passive party calls `deposit()` with **one** token into a reserve shared across the whole hook.
2. An LP adds liquidity through any router with `hookData = COPOOL`. `afterAddLiquidity` returns a hook delta that pays the **other** token from the reserve.
3. The LP's router owns the position. On removal, `afterRemoveLiquidity` takes back up to the amount the hook supplied.

**How Syndicate differs:**

|                                | CoPool                                              | Syndicate                             |
| ------------------------------ | --------------------------------------------------- | ------------------------------------- |
| Manager puts in own capital    | Yes, implicitly (one side, about half)              | Yes, at a hook-enforced minimum ratio |
| Matching                       | One shared reserve, no orders                       | Bilateral orders with Alex's terms    |
| Fees for the passive side      | None                                                | Pro-rata share minus the cut          |
| Passive exit                   | `withdraw` reverts once funds are deployed (a TODO) | Unconditional                         |
| Protection against abandonment | None                                                | Safety threshold triggers auto-exit   |
| Per-depositor accounting       | None (losses socialized)                            | Per-deal shares                       |
| Deal history                   | None                                                | Stored on-chain                       |

**Flaws to avoid:**

- **Removal rules are optional.** If an LP removes liquidity with empty `hookData`, the hook returns a zero delta and takes nothing back, so the LP walks away with depositors' tokens. Syndicate must enforce its rules on every removal, not rely on the caller opting in.
- `token0` / `token1` are global and get overwritten by every new pool's `afterInitialize`.
- No per-depositor attribution: depositors' losses and fees aren't tracked.
- The "JIT rebalancing" feature isn't implemented.

---

## Out of scope for the hackathon

- ~~Multi-follower matching (many Alexes per Bob)~~: now the core of v2 (P19–P24)
- Leader reputation scoring (the raw history is on-chain; scoring is off-chain)
- Profit share after impermanent loss (the cut applies to fees; IL-adjusted profit needs a price and high-water marks)
- Signed-intent rebalancing (EIP-712, gasless, no keeper)
- Cross-pool co-investment strategies
