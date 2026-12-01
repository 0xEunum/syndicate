# Syndicate Hook app

The web app for Syndicate Hook: browse Syndicates, join one, post or fill orders, run your own from the Desk, and swap in the demo pools.

**Live:** [syndicate-hook.vercel.app](https://syndicate-hook.vercel.app) on Unichain Sepolia and Base Sepolia. The litepaper is served at [/syndicate-hook-litepaper.pdf](https://syndicate-hook.vercel.app/syndicate-hook-litepaper.pdf).

## Pages

| Route | What it's for |
|---|---|
| `/` | Landing page, with live numbers from the contracts |
| `/app` | Every open Syndicate: the market's skin ring, sorting, filters and search |
| `/syndicate/[id]` | One Syndicate: whose money is in it, the floor, the position, activity, and joining |
| `/orders`, `/orders/new`, `/orders/[id]` | The order book: post your own terms, or review and fill an order |
| `/portfolio` | Your stakes, fees, payouts and orders; claim everything in one transaction |
| `/desk`, `/desk/new` | For managers: open a Syndicate, rebalance, set terms, collect fees, add or withdraw capital, close |
| `/manager/[address]` | A manager's public record, written by the hook |
| `/swap` | Swap in the demo pools (moves prices and pays Syndicates fees) |

Every action that needs several transactions (for example allow token A, allow token B, then open) runs from one click, in a dialog that lists each step and its reason. Before the wallet opens, every transaction is simulated, so a revert shows the contract's own error in plain words.

## Stack

Next.js 16 (App Router), React 19, Tailwind CSS 4, shadcn/ui on Base UI, wagmi 2 + viem 2, RainbowKit, TanStack Query, Motion.

Data comes from two places:

- **Contracts, through the RPC:** current state, read in batched multicalls every few seconds (Syndicates, orders, prices, balances, allowances, fees waiting in the pool), and every transaction.
- **The indexer** (`../indexer`): history (which pools use the hook, followers, activity). On local Anvil, with no indexer, the app scans event logs itself.

## Run it locally

Requires Node 22+ and pnpm.

```bash
cd frontend
pnpm install
cp .env.example .env     # every value is optional; see below
pnpm dev                 # http://localhost:3000
```

**Against the testnets:** run the indexer too (`cd ../indexer && pnpm dev`) and set `NEXT_PUBLIC_INDEXER_URL=http://localhost:42069`, or point it at the live indexer. Get test ETH for gas from a faucet, then "Get test tokens" in the app.

**Against local Anvil:** start Anvil and deploy with `contracts/script/DeploySyndicate.s.sol` (see `../contracts/README.md`). The addresses on a fresh Anvil are deterministic and already in `src/config/deployments.ts`. "Foundry" appears in the network menu in development.

Note that `pnpm dev` compiles each page the first time you open it, so navigation feels slow. For the real feel, run `pnpm build && pnpm start`: pages switch in well under 100 ms.

## Environment variables

All are `NEXT_PUBLIC_`, so they end up in the browser. Never put a secret here.

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_INDEXER_URL` | The indexer's URL. Empty: the app scans event logs through the RPC (fine on Anvil, slow on testnets). |
| `NEXT_PUBLIC_UNICHAIN_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL` | RPCs for reads and transactions. Empty: Unichain's public RPC and PublicNode for Base. With a provider key (Alchemy, Infura…), restrict the key to your domain in the provider's dashboard. |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Enables phone and QR-code wallets (free at cloud.reown.com; add your domain to its allowlist). Extension wallets work without it. |
| `NEXT_PUBLIC_SITE_URL` | The site's public URL, for share-image links on X, Telegram and Discord. |
| `NEXT_PUBLIC_ENABLE_LOCAL_CHAIN` | Show the local Anvil chain. Default: on in development, off in production builds. |
| `NEXT_PUBLIC_ANVIL_RPC_URL` | Anvil's RPC. Default `http://127.0.0.1:8545`. |

## Deploy

On Vercel: import the repo, set **Root Directory** to `frontend`, add the variables above (not the Anvil ones), and deploy. Every push to `main` redeploys.

## Where things are

```
src/
  app/            routes (page.tsx per route), layout, metadata images, page transition (template.tsx)
  components/     one folder per area (explore, syndicate, orders, portfolio, desk, swap, landing),
                  shared pieces (skin ring, liquidity chart, transaction dialog), and ui/ (shadcn)
  hooks/          use-market (every Syndicate and order, priced), use-portfolio, use-followers,
                  use-syndicate-activity, use-pool-fees, use-tx and use-tx-flow (transactions)
  lib/            Uniswap math, liquidity reads, formatting, error messages, indexer client
  config/         deployments per chain, env, links
  generated/      contract ABIs (pnpm generate, from ../contracts via wagmi.config.ts)
public/           brand assets, landing screenshots, the litepaper PDF
```
