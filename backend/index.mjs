import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";
import { attachDatabasePool } from "@neon/functions";

const { Pool } = pg;
const requiredEnv = ["DATABASE_URL", "NEON_AUTH_JWKS_URL", "NEON_AUTH_BASE_URL"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;
const allowedOrigins = new Set(
  (process.env.APP_ORIGINS || "https://opeydevhub-oss.github.io")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000
});
attachDatabasePool(pool);

function corsHeaders(request) {
  const headers = {
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  const origin = request.headers.get("origin");
  if (origin && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

function json(request, body, status = 200) {
  return Response.json(body, {
    status,
    headers: corsHeaders(request)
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
  } catch (error) {
    console.warn("Neon Auth JWT verification failed", {
      name: error?.name || "UnknownError",
      code: error?.code || "UNKNOWN"
    });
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
    const origin = request.headers.get("origin");

    if (origin && !allowedOrigins.has(origin)) {
      return json(request, { error: "Origin not allowed" }, 403);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json(request, { ok: true, service: "emb-sparkly-growth-api" });
    }

    if (request.method !== "GET") {
      return json(request, { error: "Method not allowed" }, 405);
    }

    if (url.pathname !== "/api/overview") {
      return json(request, { error: "Not found" }, 404);
    }

    const userId = await authenticate(request);
    if (!userId) return json(request, { error: "Unauthorized" }, 401);

    try {
      const isOwner = await requireOwner(userId);
      if (!isOwner) return json(request, { error: "Forbidden" }, 403);

      const requestedDays = Number(url.searchParams.get("days") || 30);
      const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;

      const [
        visits,
        orders,
        revenue,
        search,
        opportunities,
        insights,
        approvals,
        connections
      ] = await Promise.all([
        pool.query(
          "SELECT count(*)::int AS total FROM website_events WHERE occurred_at >= now() - ($1 * interval '1 day')",
          [days]
        ),
        pool.query(
          "SELECT count(*)::int AS total FROM orders WHERE coalesce(ordered_at, created_at) >= now() - ($1 * interval '1 day') AND order_status NOT IN ('cancelled', 'refunded')",
          [days]
        ),
        pool.query(
          "SELECT currency, coalesce(sum(total), 0)::numeric(14,2)::text AS total FROM orders WHERE coalesce(ordered_at, created_at) >= now() - ($1 * interval '1 day') AND payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded') GROUP BY currency ORDER BY currency",
          [days]
        ),
        pool.query(
          "SELECT coalesce(sum(clicks), 0)::int AS clicks, coalesce(sum(impressions), 0)::int AS impressions FROM search_metrics WHERE metric_date >= (current_date - ($1::integer * INTERVAL '1 day'))::date",
          [days]
        ),
        pool.query(
          "SELECT id, title, description, priority, status, discovered_at FROM opportunities WHERE status NOT IN ('dismissed', 'expired') ORDER BY discovered_at DESC LIMIT 5"
        ),
        pool.query(
          "SELECT id, insight_type, title, summary, recommendation, confidence, status, generated_at FROM ai_insights WHERE status NOT IN ('dismissed', 'archived') ORDER BY generated_at DESC LIMIT 5"
        ),
        pool.query(
          "SELECT count(*)::int AS total FROM approval_requests WHERE status = 'pending'"
        ),
        pool.query(
          "SELECT provider, account_label, status, last_synced_at, last_error FROM connected_accounts ORDER BY created_at DESC LIMIT 10"
        )
      ]);

      return json(request, {
        ok: true,
        periodDays: days,
        metrics: {
          visits: visits.rows[0].total,
          orders: orders.rows[0].total,
          revenueByCurrency: revenue.rows,
          searchClicks: search.rows[0].clicks,
          searchImpressions: search.rows[0].impressions
        },
        opportunities: opportunities.rows,
        insights: insights.rows,
        pendingApprovals: approvals.rows[0].total,
        connections: connections.rows,
        dataStatus: "database"
      });
    } catch (error) {
      console.error("Growth overview request failed", error);
      return json(request, { error: "Could not load business overview" }, 500);
    }
  }
};
