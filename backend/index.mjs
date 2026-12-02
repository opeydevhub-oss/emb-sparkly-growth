import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";

const { Pool } = pg;

const requiredEnv = ["DATABASE_URL", "NEON_AUTH_JWKS_URL", "NEON_AUTH_BASE_URL"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000
});

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

async function authenticate(request) {
  const header = request.headers.get("authorization");
  if (!header?.toLowerCase().startsWith("bearer ")) return null;

  try {
    const { payload } = await jwtVerify(header.slice(7), jwks, { issuer });
    return typeof payload.sub === "string" && payload.sub.length > 0
      ? payload.sub
      : null;
  } catch {
    return null;
  }
}

async function requireOwner(userId) {
  const result = await pool.query(
    "SELECT id FROM owner_profiles WHERE id = $1 AND role = 'owner' LIMIT 1",
    [userId]
  );
  return result.rowCount === 1;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "emb-sparkly-growth-api" });
    }

    if (request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405);
    }

    if (url.pathname !== "/api/overview") {
      return json({ error: "Not found" }, 404);
    }

    const userId = await authenticate(request);
    if (!userId) return json({ error: "Unauthorized" }, 401);

    try {
      const isOwner = await requireOwner(userId);
      if (!isOwner) return json({ error: "Forbidden" }, 403);

      const [visits, orders, revenue, reach, opportunities, insights, approvals] =
        await Promise.all([
          pool.query("SELECT count(*)::int AS total FROM website_events"),
          pool.query("SELECT count(*)::int AS total FROM orders"),
          pool.query(
            "SELECT coalesce(sum(total), 0)::numeric(14,2)::text AS total, coalesce(max(currency), 'USD') AS currency FROM orders"
          ),
          pool.query(
            "SELECT coalesce(sum((metadata->>'reach')::numeric), 0)::numeric(14,0)::text AS total FROM marketing_channels WHERE status = 'connected'"
          ),
          pool.query(
            "SELECT id, title, description, priority, status, discovered_at FROM opportunities WHERE status NOT IN ('dismissed', 'expired') ORDER BY discovered_at DESC LIMIT 5"
          ),
          pool.query(
            "SELECT id, insight_type, title, summary, recommendation, confidence, status, generated_at FROM ai_insights WHERE status NOT IN ('dismissed', 'archived') ORDER BY generated_at DESC LIMIT 5"
          ),
          pool.query(
            "SELECT count(*)::int AS total FROM approval_requests WHERE status = 'pending'"
          )
        ]);

      return json({
        ok: true,
        metrics: {
          visits: visits.rows[0].total,
          orders: orders.rows[0].total,
          revenue: revenue.rows[0],
          socialReach: reach.rows[0].total
        },
        opportunities: opportunities.rows,
        insights: insights.rows,
        pendingApprovals: approvals.rows[0].total,
        dataStatus: "database"
      });
    } catch (error) {
      console.error("Growth overview request failed", error);
      return json({ error: "Could not load business overview" }, 500);
    }
  }
};
