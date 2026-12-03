import { createHash, randomBytes, createCipheriv } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import pg from "pg";
import { attachDatabasePool } from "@neon/functions";

const { Pool } = pg;
const requiredEnv = ["DATABASE_URL", "NEON_AUTH_JWKS_URL", "NEON_AUTH_BASE_URL"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error("Missing required environment variable: " + key);
}

const META_APP_ID = process.env.META_APP_ID || "1154581374193244";
const META_GRAPH_VERSION = "v27.0";
const META_LOGIN_CONFIG_ID = process.env.META_LOGIN_CONFIG_ID || "1479273090845960";
const META_REDIRECT_URI =
  process.env.META_OAUTH_REDIRECT_URI ||
  "https://br-aged-recipe-bhlh0dw4-growthapi.compute.c-10.eu-central-1.aws.neon.tech/meta/oauth/callback";
const META_DASHBOARD_URL =
  process.env.META_DASHBOARD_URL ||
  "https://opeydevhub-oss.github.io/emb-sparkly-growth/";
const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "read_insights",
  "instagram_basic",
  "instagram_manage_insights"
];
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
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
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

function hasMetaSecrets() {
  return Boolean(
    META_APP_ID &&
    process.env.META_APP_SECRET &&
    /^[a-fA-F0-9]{64}$/.test(process.env.META_TOKEN_ENCRYPTION_KEY || "")
  );
}

function encryptMetaToken(token) {
  const key = Buffer.from(process.env.META_TOKEN_ENCRYPTION_KEY || "", "hex");
  if (key.length !== 32) throw new Error("META_ENCRYPTION_NOT_CONFIGURED");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url")
  ].join(".");
}

function normalizeAssetName(value) {
  return String(value || "").trim().toLowerCase().replace(/^@/, "");
}

function metaRedirect(status) {
  const destination = new URL(META_DASHBOARD_URL);
  destination.searchParams.set("meta_connection", status);
  return Response.redirect(destination.toString(), 302);
}

async function fetchMetaJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    redirect: "error"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const error = new Error("META_API_REQUEST_FAILED");
    error.metaCode = payload.error?.code || response.status;
    throw error;
  }
  return payload;
}

async function graphGet(path, params = {}) {
  const url = new URL("https://graph.facebook.com/" + META_GRAPH_VERSION + "/" + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }
  return fetchMetaJson(url);
}

async function exchangeMetaAuthorizationCode(code) {
  const exchangeUrl = new URL("https://graph.facebook.com/" + META_GRAPH_VERSION + "/oauth/access_token");
  exchangeUrl.searchParams.set("client_id", META_APP_ID);
  exchangeUrl.searchParams.set("client_secret", process.env.META_APP_SECRET);
  exchangeUrl.searchParams.set("redirect_uri", META_REDIRECT_URI);
  exchangeUrl.searchParams.set("code", code);

  const token = await fetchMetaJson(exchangeUrl);
  if (!token.access_token) throw new Error("META_CODE_EXCHANGE_EMPTY_TOKEN");
  return token;
}

async function listManagedPages(businessIntegrationToken) {
  const pages = [];
  let nextUrl = null;

  do {
    const payload = nextUrl
      ? await fetchMetaJson(nextUrl)
      : await graphGet("me/accounts", {
          fields: "id,name,access_token",
          limit: 100,
          access_token: businessIntegrationToken
        });

    for (const page of payload.data || []) pages.push(page);

    if (pages.length >= 500 || !payload.paging?.next) {
      nextUrl = null;
    } else {
      const candidate = new URL(payload.paging.next);
      nextUrl = candidate.hostname === "graph.facebook.com" ? candidate : null;
    }
  } while (nextUrl);

  return pages;
}

async function listAssignedInstagramAccounts(businessIntegrationToken) {
  const accounts = [];
  let nextUrl = null;

  do {
    const payload = nextUrl
      ? await fetchMetaJson(nextUrl)
      : await graphGet("me/assigned_instagram_accounts", {
          fields: "id,username",
          limit: 100,
          access_token: businessIntegrationToken
        });

    for (const account of payload.data || []) accounts.push(account);

    if (accounts.length >= 500 || !payload.paging?.next) {
      nextUrl = null;
    } else {
      const candidate = new URL(payload.paging.next);
      nextUrl = candidate.hostname === "graph.facebook.com" ? candidate : null;
    }
  } while (nextUrl);

  return accounts;
}

async function getPageTokenExpiry(pageToken) {
  try {
    const appAccessToken = META_APP_ID + "|" + process.env.META_APP_SECRET;
    const payload = await graphGet("debug_token", {
      input_token: pageToken,
      access_token: appAccessToken
    });
    const expiry = Number(payload.data?.expires_at || 0);
    return expiry > 0 ? new Date(expiry * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

async function handleMetaOAuthStart(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);

  try {
    const isOwner = await requireOwner(userId);
    if (!isOwner) return json(request, { error: "Forbidden" }, 403);
    if (!hasMetaSecrets()) {
      return json(request, {
        error: "Meta connection setup is incomplete. The app secret and token encryption key must be configured on the server."
      }, 503);
    }

    const state = randomBytes(32).toString("base64url");
    const stateHash = createHash("sha256").update(state).digest("hex");
    await pool.query(
      "DELETE FROM meta_oauth_states WHERE expires_at < now() OR consumed_at < now() - interval '1 day'"
    );
    await pool.query(
      "INSERT INTO meta_oauth_states (state_hash, owner_id, expires_at) VALUES ($1, $2, now() + interval '10 minutes')",
      [stateHash, userId]
    );

    const authorizeUrl = new URL("https://www.facebook.com/" + META_GRAPH_VERSION + "/dialog/oauth");
    authorizeUrl.searchParams.set("client_id", META_APP_ID);
    authorizeUrl.searchParams.set("redirect_uri", META_REDIRECT_URI);
    authorizeUrl.searchParams.set("config_id", META_LOGIN_CONFIG_ID);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("override_default_response_type", "true");
    authorizeUrl.searchParams.set("state", state);

    return json(request, { authorizeUrl: authorizeUrl.toString() });
  } catch (error) {
    console.error("Meta OAuth start failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "Could not start the Meta connection. Please try again." }, 500);
  }
}

async function handleMetaOAuthCallback(request, url) {
  if (url.searchParams.has("error")) {
    return metaRedirect(
      url.searchParams.get("error") === "access_denied" ? "cancelled" : "failed"
    );
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !hasMetaSecrets()) return metaRedirect("setup_required");

  try {
    const stateHash = createHash("sha256").update(state).digest("hex");
    const consumed = await pool.query(
      "UPDATE meta_oauth_states SET consumed_at = now() WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now() RETURNING owner_id",
      [stateHash]
    );
    const ownerId = consumed.rows[0]?.owner_id;
    if (!ownerId || !(await requireOwner(ownerId))) return metaRedirect("invalid_state");

    const businessToken = await exchangeMetaAuthorizationCode(code);

    const metaBusinessIdentity = await graphGet("me", {
      fields: "id,client_business_id",
      access_token: businessToken.access_token
    });
    const [pages, instagramAccounts] = await Promise.all([
      listManagedPages(businessToken.access_token),
      listAssignedInstagramAccounts(businessToken.access_token)
    ]);

    const targetPageName = normalizeAssetName(process.env.META_TARGET_PAGE_NAME || "Emb_sparkly");
    const targetInstagramName = normalizeAssetName(process.env.META_TARGET_IG_USERNAME || "emb_sparkly");
    const page = pages.find((item) =>
      normalizeAssetName(item.name) === targetPageName
    );
    const instagram = instagramAccounts.find((item) =>
      normalizeAssetName(item.username) === targetInstagramName
    );

    if (!page || !page.access_token || !instagram?.id) {
      console.warn("Meta selected assets could not be resolved", {
        pageFound: Boolean(page),
        pageTokenFound: Boolean(page?.access_token),
        instagramFound: Boolean(instagram),
        pageCount: pages.length,
        instagramAccountCount: instagramAccounts.length
      });
      return metaRedirect("assets_not_found");
    }

    const tokenCiphertext = encryptMetaToken(businessToken.access_token);
    const pageTokenCiphertext = encryptMetaToken(page.access_token);
    const tokenExpiresAt = Number(businessToken.expires_in) > 0
      ? new Date(Date.now() + Number(businessToken.expires_in) * 1000).toISOString()
      : null;
    const grantedScopes = META_SCOPES;
    const metadata = {
      facebook_page_id: page.id,
      facebook_page_name: page.name,
      facebook_page_access_token_ciphertext: pageTokenCiphertext,
      instagram_business_account_id: instagram.id,
      instagram_username: instagram.username,
      meta_system_user_id: metaBusinessIdentity.id,
      client_business_id: metaBusinessIdentity.client_business_id || null,
      auth_method: "facebook_login_for_business",
      login_configuration_id: META_LOGIN_CONFIG_ID,
      token_type: "business_integration_system_user",
      token_expires_in: businessToken.expires_in || null,
      graph_api_version: META_GRAPH_VERSION,
      connected_at: new Date().toISOString()
    };
    const label = "Facebook: " + page.name + " · Instagram: @" + instagram.username;

    await pool.query(
      "INSERT INTO connected_accounts (provider, account_label, external_account_id, status, scopes, token_ciphertext, token_expires_at, metadata, last_error, updated_at) " +
      "VALUES ('meta', $1, $2, 'connected', $3::text[], $4, $5, $6::jsonb, NULL, now()) " +
      "ON CONFLICT (provider, external_account_id) DO UPDATE SET " +
      "account_label = EXCLUDED.account_label, status = 'connected', scopes = EXCLUDED.scopes, " +
      "token_ciphertext = EXCLUDED.token_ciphertext, token_expires_at = EXCLUDED.token_expires_at, " +
      "metadata = EXCLUDED.metadata, last_error = NULL, updated_at = now()",
      [
        label,
        String(page.id),
        grantedScopes,
        tokenCiphertext,
        tokenExpiresAt,
        JSON.stringify(metadata)
      ]
    );

    return metaRedirect("connected");
  } catch (error) {
    console.error("Meta OAuth callback failed", {
      code: error?.code || "UNKNOWN",
      metaCode: error?.metaCode || null
    });
    return metaRedirect("failed");
  }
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

    if (request.method === "GET" && url.pathname === "/meta/oauth/callback") {
      return handleMetaOAuthCallback(request, url);
    }

    if (request.method === "POST" && url.pathname === "/meta/oauth/start") {
      return handleMetaOAuthStart(request);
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
