import { db } from "ponder:api";
import schema from "ponder:schema";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { and, asc, client, eq, graphql } from "ponder";

const app = new Hono();

// The app calls this API from the browser, so allow cross-origin reads.
app.use("*", cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"] }));

/**
 * GET /logs?chainId=1301&contract=SyndicateRouter&name=Joined[&syndicateId=4]
 * The events the app used to scan the RPC for, oldest first, with bigints as {"$bigint": "..."}.
 */
app.get("/logs", async (c) => {
  const chainId = Number(c.req.query("chainId"));
  const contract = c.req.query("contract");
  const name = c.req.query("name");
  const syndicateId = c.req.query("syndicateId");
  if (!Number.isInteger(chainId) || !contract || !name) {
    return c.json({ error: "chainId, contract and name are required" }, 400);
  }
  if (syndicateId !== undefined && !/^\d+$/.test(syndicateId)) {
    return c.json({ error: "syndicateId must be a whole number" }, 400);
  }

  const filters = [eq(schema.event.chainId, chainId), eq(schema.event.contract, contract), eq(schema.event.name, name)];
  if (syndicateId !== undefined) filters.push(eq(schema.event.syndicateId, BigInt(syndicateId)));

  const rows = await db
    .select({
      blockNumber: schema.event.blockNumber,
      logIndex: schema.event.logIndex,
      timestamp: schema.event.timestamp,
      transactionHash: schema.event.transactionHash,
      args: schema.event.args,
    })
    .from(schema.event)
    .where(and(...filters))
    .orderBy(asc(schema.event.blockNumber), asc(schema.event.logIndex));

  return c.json(
    rows.map((r) => ({
      blockNumber: r.blockNumber.toString(),
      logIndex: r.logIndex,
      timestamp: r.timestamp.toString(),
      transactionHash: r.transactionHash,
      args: r.args,
    })),
  );
});

// General-purpose access for later (and for poking around): SQL over HTTP and GraphQL.
app.use("/sql/*", client({ db, schema }));
app.use("/graphql", graphql({ db, schema }));

export default app;
