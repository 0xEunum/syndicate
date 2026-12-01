# Syndicate — Project Idea

> It covers the hackathon context, the problem, how the idea evolved (and why), and the key decisions.
> **Current design:** [README.md](../README.md). **Every design problem and its solution:** [DESIGN_PROBLEMS.md](DESIGN_PROBLEMS.md). Where details differ, those two win.

---

## What is UHI-11?

**Uniswap Hook Incubator (UHI)** is a hackathon series run by Atrium Academy where developers build Uniswap v4 hooks. This is Cohort 11, running November 1 – December 11, 2026 (Hookathon building time 16 November – 3 December 2026, 11 December Demo day). Prize pool is $15,000+ from Uniswap Foundation and Atrium Academy, split across multiple winning projects.

The judge and sole instructor is **Tom Wade** from Atrium Academy.

---

**AVOID:**

> _"Generic auto-rebalancers are over-built. 56 submissions rebalance or re-range positions and 19 park idle liquidity in lending. 10 of 11 Reactive-based rebalancers are from UHI8–9. Need a sharp trigger or curator angle."_

Syndicate is NOT an auto-rebalancer.

**AIM FOR:**

> _"None of 759 past submissions integrate Arrakis, Gamma, Bunni, Charm, Gauntlet, or Steakhouse; they show up only as competitors. A genuine integration is close to guaranteed differentiation."_

**WIN CONDITION:**

> _"Auto-rebalancing alone is a bot. A vault alone is a wrapper. Combine automated management with verifiable curator performance and LP exit rights for the strongest pitch."_

Syndicate is built around this win condition — active management by a co-invested curator (the manager calls rebalance; it is not a bot), verifiable curator performance, guaranteed LP exit rights.

---

## The Problem

Most retail LPs lose money on Uniswap v4 concentrated liquidity. Not because the mechanism is flawed — but because managing it well is genuinely hard. Picking the right price range, knowing when to rebalance, not getting wrecked by impermanent loss (IL) — it takes real expertise most people don't have.

On the other side, experienced LPs and professional market makers who know how to manage positions profitably are limited by their own capital. They can't scale their expertise.

**Why vaults don't fix this:** the vault manager usually risks none of their own capital. They earn fees whether they perform well or not. If the position gets rekt by IL, the passive depositor absorbs all the pain. Depositors have no on-chain way to verify a manager's track record before trusting them.

### The Core Insight (unchanged through every phase)

> The manager's accountability is not a bond sitting in a separate contract.
> It's his own money in the exact same position, exposed to the exact same IL.

---

## The Story: How Syndicate Evolved

### Phase 1 — The original Syndicate (one Alex, one Bob)

A peer-to-peer co-investment primitive, deliberately **not a vault**:

1. **Alex** (passive LP, has capital, lacks expertise) posts an order: e.g. $10k, a 5% fee for the manager, a minimum co-investment ratio (e.g. 5:1 — Bob must put in at least $50k), a safety threshold, and a minimum pool liquidity floor. All editable until matched.
2. **Bob** (experienced LP) matches it: his $50k and Alex's $10k go into **one** Uniswap v4 position — one range, one pool. Bob is exposed to the same IL as Alex, five times worse in absolute terms.
3. **Fees** split by share; Bob also takes Alex's agreed cut.
4. **Bob rebalances** atomically; both shares move together.

Safety rules: the ratio is checked before Alex's funds move (Rule 1); if Bob withdraws below the safety threshold, the whole deal auto-exits (Rule 2 — Bob's own withdrawal is the trigger, no keeper, no oracle); Alex can exit any time (Rule 3); a pool liquidity floor (Rule 4); bounded rebalancing (Rule 5).

This phase produced most of the engineering: 18 design problems and their solutions (DESIGN_PROBLEMS.md P1–P18) — fee collection in v4, atomic rebalancing, no-oracle valuation via a block-start snapshot, the hook as "referee", rebalance caps, swap-to-mix, the deal history. All of it carries into the current design.

#### Reference: CoPool Hook (UHI-3), the only prior attempt

**How CoPool works:**

1. A passive party calls `deposit()` with a **single token** into one reserve shared across the whole hook. Deposits are not tied to any manager or position.
2. A manager (any LP) adds liquidity through any router with `hookData = COPOOL` and supplies the other token. `afterAddLiquidity` returns a hook delta that pays the missing side from the shared reserve.
3. The manager's router owns the position. On removal, `afterRemoveLiquidity` takes back up to the amount of reserve tokens it supplied. Fees aren't shared with depositors.

**Known flaws (things Syndicate must avoid):**

- **Opt-in removal rules.** If the manager removes liquidity with empty `hookData`, the hook returns a zero delta and takes nothing back, so the manager keeps the depositors' tokens. Syndicate enforces its rules on every action.
- `token0` / `token1` are stored globally and overwritten by every new pool's `afterInitialize`.
- The advertised JIT rebalancing is not implemented.

CoPool already puts a manager's capital and a passive party's capital in one position. What it lacks is everything that makes that safe and fair for the passive side: protective terms, fee sharing, exit rights, anti-abandonment rules, matching, per-depositor accounting and a track record. Phase 1 was designed around exactly those gaps.

### Phase 2 — Tom's feedback: invert it into copy-LP (26 Nov 2026)

Eunum sent Tom the phase 1 idea before building. Tom replied — after building had already started — with:

> _"Hey Eunum, it's great that you have put so much thought into it! I really, really like the fact that it is kind of like copy trading, so Bob would invest with his 50k position. It would be good if you can invert it a little, show that Bob is investing with a large amount and allow others to copy trade his swaps and take x% of the profit he gains? I think that could be really exciting as you could browse peoples history. Yeah really like the ideal of making them stake their own collateral and would flip the idea to treat it as copy trading"_

Syndicate is built for LPs, not traders, so we read "copy trade" as **copy-LP**: followers copy a manager's LP position. With time short and replies slow, we went ahead without waiting for confirmation. The inversion:

- The **manager** opens a Syndicate with a large amount of his own capital.
- **Many followers** join his exact position; he takes a fee from their fees.
- Everyone can **browse managers' on-chain history**.
- His **minimum skin** (the share of the position he always holds) replaces the 1:1 ratio: joins above it revert, and his withdrawal below it auto-exits everyone.

**Tom confirmed it (27 Nov 2026).** Eunum replied with the copy-LP version (manager opens with his own capital and sets his cut, followers join the same position and share its IL, the manager must keep X% of the position or everyone is auto-exited, followers leave any time). Tom reacted 🔥 and replied:

> _"Yeah I think that sounds perfect! So by copy trading it would effectively mean when Bob enters his LP position, he carries all of the others with it, so he would effectively control all of the LP positions in a single LP"_

That is exactly Syndicate's mechanic: one v4 position per Syndicate; when the manager opens, rebalances or closes it, every follower moves with him.

This is precisely the slide's gap: _"No multi-follower or copy-LP version exists."_ It also fixed phase 1's weakest point — the manager's upside from one Alex was tiny; with many followers it grows with every person who trusts him. (DESIGN_PROBLEMS.md P19–P24.)

### Phase 3 — The hybrid market (current)

Pure copy-LP lost phase 1's best idea: **the passive LP setting protective terms and managers competing to meet them**. Pure copy-LP makes the passive LP browse and choose — work, for exactly the person who doesn't want to do work. So both sides can now make the first move:

|          | Passive LP (follower)                                                                    | Manager                                                                                 |
| -------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Take** | Join a Syndicate on the manager's public terms                                           | Fill a passive LP's order: open a new Syndicate on the LP's terms, LP as first follower |
| **Make** | Post an order with own terms (max fee, minimum manager amount, minimum skin, pool floor) | Open a Syndicate with public terms (fee, minimum join)                                  |

- Each follower's **fee is locked when they join** (an order's follower keeps their own fee; later followers pay the public fee).
- The manager can change his **public fee and minimum join** for new followers at any time; his **skin never changes**.
- A passive LP's order protects them for the Syndicate's whole life: the manager must bring at least their minimum and keep at least their minimum skin.

Eunum told Tom about the orders side on 28 Nov. Tom: _"Nice! Excited to see how this comes together, awesome idea"_.

The pitch: **"Follow a manager — or post your terms and let managers compete for you. Either way, the manager has his own money in the same position."** (DESIGN_PROBLEMS.md P25–P30.)

---

## How Syndicate Differs from Everything Before It

### vs. CoPool Hook (UHI-3)

| Property                    | CoPool Hook                                                        | Syndicate (current)                                              |
| --------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Manager risks own capital   | Yes, implicitly — supplies one token side (~half the position)     | Yes — same position, same IL, a guaranteed minimum skin          |
| Who sets the terms          | Nobody                                                             | The passive LP (orders) or the manager (public terms) — a market |
| Followers per manager       | One shared reserve, no attribution                                 | Many, each with their own shares and locked fee                  |
| Fees for the passive side   | None — depositors only get principal back                          | Pro-rata share minus their own fee                               |
| Passive LP exits anytime    | No — `withdraw` reverts once funds are deployed (TODO in the code) | Unconditional                                                    |
| Anti-abandonment protection | No                                                                 | Manager's withdrawal below his skin auto-exits everyone          |
| Rules enforced              | Opt-in via `hookData`                                              | Mandatory on every action                                        |
| On-chain track record       | No                                                                 | Per Syndicate and per manager, browsable                         |

### vs. Existing Vaults (Arrakis, Gamma, Bunni, etc.)

| Property                  | Vaults                  | Syndicate                                             |
| ------------------------- | ----------------------- | ----------------------------------------------------- |
| Manager risks own capital | Not required            | Always, at a guaranteed minimum share                 |
| Trustless accountability  | Trust-based             | The position itself enforces it                       |
| Terms                     | Set by the vault        | A market: passive LPs post terms, managers post terms |
| Manager track record      | Off-chain at best       | On-chain, per Syndicate, verifiable                   |
| LP exit anytime           | Often locked or delayed | Unconditional                                         |

---

## Hackathon Scope

### In scope

- Managers open Syndicates with their own capital, minimum skin and public terms (editable for new followers)
- Followers join Syndicates; shares by value; fee locked at join
- Passive LP orders with their own terms; managers fill them by opening a Syndicate
- Fee split with per-follower fees; collection by anyone
- Atomic, bounded rebalancing that moves every follower
- Follower exit any time; manager withdraw with skin enforcement and auto-exit; manager close
- On-chain manager history
- Deployment on Unichain Sepolia and Base Sepolia; frontend; demo video

### Out of scope (post-hackathon)

- Custom-fee proposals from followers to existing Syndicates (manager approves or rejects)
- Track-record filters on orders; order expiry
- Manager reputation scoring (raw history is on-chain)
- Fees on profit after IL (fees apply to trading fees)
- Signed-intent (EIP-712) rebalancing; cross-pool strategies; native ETH pools

---

## Key Design Decisions

1. **A market, not a vault.** Passive LPs and managers both post terms; positions are Syndicates, not pooled vault shares with a fixed strategy.
2. **Same position, not separate positions.** The manager's money and every follower's money are in the same Uniswap v4 position. This is what creates true skin in the game.
3. **The manager's withdrawal is the trigger.** Breaking his minimum skin auto-exits everyone — not an oracle, not a price feed, not a keeper.
4. **Terms are honoured exactly.** Orders are filled only on their terms; a follower's fee is locked at join; the skin never changes.
5. **Rebalance is atomic and bounded.** Everyone moves together; the hook enforces caps the manager can't override.
6. **On-chain track record is native.** Every Syndicate's result is stored and browsable.
7. **No auto-rebalancer.** The manager calls rebalance. Syndicate does not compete in the crowded auto-rebalancer space (56 prior submissions).
8. **Three contracts, one job each.** The order book is the market (orders, escrow, fills). The router keeps the books (Syndicates, shares, fees, claims). The hook is the referee (block-start snapshot, rules on every action, history). Splitting was also required: one combined contract exceeded the 24 KB contract limit (DESIGN_PROBLEMS.md P30).

---

## Open Questions

None open. Every problem and its solution is in DESIGN_PROBLEMS.md (P1–P30), grouped by phase.

---

_Syndicate — UHI-11. November – December 2026._
