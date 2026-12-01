# Syndicate Hook indexer

A small [Ponder](https://ponder.sh) service that reads every Syndicate event from the contracts into Postgres and serves it to the app. The app reads **current state** (each Syndicate, order, price and balance) straight from the contracts; it asks the indexer for **history**: which pools use the hook, each Syndicate's followers, and its activity feed. Without it, the browser would have to scan event logs from the deployment block through an RPC, which free RPCs limit or prune.

Live: `https://syndicate-production-977c996b.up.railway.app` (Railway), indexing Unichain Sepolia and Base Sepolia.

## What it indexes

One table, `event`: every event from the three contracts, with its chain, contract, name, Syndicate id (when the event has one), block, log index, timestamp, transaction hash and decoded arguments.

| Contract | Events |
|---|---|
| `SyndicateRouter` | `SyndicateOpened`, `Joined`, `Left`, `Rebalanced`, `FeesDistributed`, `FollowerSettled`, `PublicTermsUpdated`, `SyndicateClosed`, `Claimed` |
| `SyndicateOrderBook` | `OrderCreated`, `OrderEdited`, `OrderFilled`, `OrderCancelled` |
| Uniswap v4 `PoolManager` | `Initialize`, kept only for pools that use the Syndicate hook |

Each chain is indexed from its deployment block (`src/deployments.ts`), only for these contract addresses.

## API

| Endpoint | What it returns |
|---|---|
| `GET /logs?chainId=1301&contract=SyndicateRouter&name=Joined[&syndicateId=2]` | The matching events, oldest first. Bigints are encoded as `{"$bigint": "123"}`. This is what the app uses. |
| `POST /graphql` | GraphQL over the `event` table |
| `/sql/*` | Ponder's SQL-over-HTTP client (read-only) |
| `GET /ready` | `200` once every chain is indexed up to the latest block (`503` while catching up). Used as the deploy healthcheck. |
| `GET /health` | `200` as soon as the process is up |

CORS is open (`*`): the data is public, and the app calls it from the browser.

## Run it locally

Requires Node 22.12+ and pnpm.

```bash
cd indexer
pnpm install
cp .env.example .env.local   # optional: every value has a default
pnpm dev                     # http://localhost:42069, with a live sync dashboard in the terminal
```

Then set `NEXT_PUBLIC_INDEXER_URL=http://localhost:42069` in `frontend/.env` and restart the app. Locally, data is kept in an embedded database (PGlite) in `.ponder/`; delete that folder to re-index from scratch.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PONDER_RPC_URL_1301` | `https://sepolia.unichain.org` | Unichain Sepolia RPC. Comma-separate several URLs to spread requests across them. |
| `PONDER_RPC_URL_84532` | `https://base-sepolia-rpc.publicnode.com` | Base Sepolia RPC (PublicNode keeps full history; Base's own public RPC is pruned). |
| `DATABASE_URL` | none (PGlite) | Postgres connection string. Set it in production. |
| `PONDER_REORG_WINDOW` | `0` | Seconds of recent history treated as reversible. `0` because public RPCs can't serve the deep history Ponder's reorg check probes; reorgs are very rare on these single-sequencer L2s. With an archive RPC, use `180`. |
| `PORT` | `42069` | HTTP port. |

The indexer reads every new block (about one a second on Unichain), so the public RPCs are the better default: a free provider plan runs out quickly.

## Production

```bash
pnpm start --schema <name>    # e.g. the deployment id; each deploy indexes into its own schema
```

It is deployed on Railway by uploading this folder with the Railway CLI (not from GitHub):

```bash
railway link    # once: pick the project and the indexer service
railway up      # upload this folder and deploy
```

Service settings: start command `pnpm start --schema $RAILWAY_DEPLOYMENT_ID`, healthcheck path `/ready` (timeout 3600), variables `DATABASE_URL` (reference to the Railway Postgres service) and `PORT=42069`, Root Directory empty. Redeploys are quick: Ponder caches the RPC data it has already fetched in Postgres. To remove old deployments' schemas, run `pnpm db prune` with `DATABASE_URL` set to the database's public URL.

## Adding a chain or a new deployment

Add its addresses and deployment block to `src/deployments.ts` and its RPC to `ponder.config.ts`, then redeploy. The ABIs in `abis/syndicate.ts` are generated from `contracts/out`; regenerate them if the contracts' events change.
