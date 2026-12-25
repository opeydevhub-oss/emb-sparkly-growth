import { createHash, randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from "node:crypto";
// Deployment refresh: apply the Tavily API secret configured in GitHub Actions.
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
const GOOGLE_OAUTH_REDIRECT_URI =
  process.env.GOOGLE_OAUTH_REDIRECT_URI ||
  "https://br-aged-recipe-bhlh0dw4-growthapi.compute.c-10.eu-central-1.aws.neon.tech/google/oauth/callback";
const GOOGLE_SEARCH_CONSOLE_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const GOOGLE_TARGET_SITE_URL =
  process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL || "https://embsparkly.com/";
const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;
const allowedOrigins = new Set([
  ...(process.env.APP_ORIGINS || "https://opeydevhub-oss.github.io")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  "https://embsparkly.com",
  "https://www.embsparkly.com"
]);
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
    headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, OPTIONS";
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

function hasGoogleSecrets() {
  return Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID &&
    process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
    /^[a-fA-F0-9]{64}$/.test(process.env.META_TOKEN_ENCRYPTION_KEY || "")
  );
}

function googleRedirect(status) {
  const destination = new URL(META_DASHBOARD_URL);
  destination.searchParams.set("google_connection", status);
  return Response.redirect(destination.toString(), 302);
}

async function fetchGoogleJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    },
    redirect: "error"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const error = new Error(
      payload.error?.message || payload.error_description || "GOOGLE_API_REQUEST_FAILED"
    );
    error.googleStatus = response.status;
    error.googleCode = payload.error?.status || payload.error || null;
    throw error;
  }
  return payload;
}

function googlePropertyHost(siteUrl) {
  if (String(siteUrl).startsWith("sc-domain:")) {
    return String(siteUrl).slice("sc-domain:".length).toLowerCase().replace(/^www\./, "");
  }
  try {
    return new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function googleDateInPacific(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

async function getGoogleAccessToken(account) {
  const currentToken = decryptMetaToken(account.token_ciphertext);
  const expiry = account.token_expires_at ? new Date(account.token_expires_at).getTime() : 0;
  if (expiry > Date.now() + 60_000) return currentToken;

  if (!hasGoogleSecrets() || !account.refresh_token_ciphertext) {
    throw new Error("GOOGLE_REFRESH_TOKEN_UNAVAILABLE");
  }

  const refreshToken = decryptMetaToken(account.refresh_token_ciphertext);
  const form = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID,
    client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });
  const token = await fetchGoogleJson("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });
  if (!token.access_token) throw new Error("GOOGLE_REFRESH_TOKEN_FAILED");

  const expiresAt = Number(token.expires_in) > 0
    ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString()
    : null;
  await pool.query(
    "UPDATE connected_accounts SET token_ciphertext = $1, token_expires_at = $2, updated_at = now() WHERE id = $3",
    [encryptMetaToken(token.access_token), expiresAt, account.id]
  );
  return token.access_token;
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

function decryptMetaToken(ciphertext) {
  const parts = String(ciphertext || "").split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("META_TOKEN_CIPHERTEXT_INVALID");
  }
  const key = Buffer.from(process.env.META_TOKEN_ENCRYPTION_KEY || "", "hex");
  if (key.length !== 32) throw new Error("META_ENCRYPTION_NOT_CONFIGURED");
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const encrypted = Buffer.from(parts[3], "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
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
    error.metaSubcode = payload.error?.error_subcode || null;
    error.metaType = payload.error?.type || null;
    error.metaMessage = payload.error?.message || null;
    error.metaUserTitle = payload.error?.error_user_title || null;
    error.metaUserMessage = payload.error?.error_user_msg || null;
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



async function handleGoogleOAuthStart(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);

  try {
    if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);
    if (!hasGoogleSecrets()) {
      return json(request, {
        error: "Google Search Console setup is incomplete. Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET to the server deployment."
      }, 503);
    }

    const state = randomBytes(32).toString("base64url");
    const stateHash = createHash("sha256").update(state).digest("hex");
    await pool.query(
      "DELETE FROM google_oauth_states WHERE expires_at < now() OR consumed_at < now() - interval '1 day'"
    );
    await pool.query(
      "INSERT INTO google_oauth_states (state_hash, owner_id, expires_at) VALUES ($1, $2, now() + interval '10 minutes')",
      [stateHash, userId]
    );

    const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorizeUrl.searchParams.set("client_id", process.env.GOOGLE_OAUTH_CLIENT_ID);
    authorizeUrl.searchParams.set("redirect_uri", GOOGLE_OAUTH_REDIRECT_URI);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("scope", GOOGLE_SEARCH_CONSOLE_SCOPE);
    authorizeUrl.searchParams.set("access_type", "offline");
    authorizeUrl.searchParams.set("prompt", "consent");
    authorizeUrl.searchParams.set("include_granted_scopes", "true");
    authorizeUrl.searchParams.set("state", state);

    return json(request, { authorizeUrl: authorizeUrl.toString() });
  } catch (error) {
    console.error("Google OAuth start failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "Could not start Google Search Console connection." }, 500);
  }
}

async function handleGoogleOAuthCallback(request, url) {
  if (url.searchParams.has("error")) {
    return googleRedirect("cancelled");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !hasGoogleSecrets()) return googleRedirect("setup_required");

  try {
    const stateHash = createHash("sha256").update(state).digest("hex");
    const consumed = await pool.query(
      "UPDATE google_oauth_states SET consumed_at = now() WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now() RETURNING owner_id",
      [stateHash]
    );
    const ownerId = consumed.rows[0]?.owner_id;
    if (!ownerId || !(await requireOwner(ownerId))) return googleRedirect("invalid_state");

    const tokenForm = new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
      grant_type: "authorization_code"
    });
    const token = await fetchGoogleJson("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenForm.toString()
    });
    if (!token.access_token) return googleRedirect("token_exchange_failed");

    const sites = await fetchGoogleJson("https://www.googleapis.com/webmasters/v3/sites", {
      headers: { Authorization: "Bearer " + token.access_token }
    });
    const siteEntries = Array.isArray(sites.siteEntry) ? sites.siteEntry : [];
    const targetHost = googlePropertyHost(GOOGLE_TARGET_SITE_URL);
    const site = siteEntries.find((item) => item.siteUrl === GOOGLE_TARGET_SITE_URL) ||
      siteEntries.find((item) => item.siteUrl === "sc-domain:" + targetHost) ||
      siteEntries.find((item) => googlePropertyHost(item.siteUrl) === targetHost);

    if (!site?.siteUrl) {
      console.info("Google Search Console property is not available to the authorised account", {
        targetHost,
        visiblePropertyCount: siteEntries.length
      });
      return googleRedirect("property_not_found");
    }

    const existing = await pool.query(
      "SELECT refresh_token_ciphertext FROM connected_accounts WHERE provider = 'google_search_console' AND external_account_id = $1 LIMIT 1",
      [site.siteUrl]
    );
    const refreshToken = token.refresh_token ||
      existing.rows[0]?.refresh_token_ciphertext
        ? (token.refresh_token ? encryptMetaToken(token.refresh_token) : existing.rows[0].refresh_token_ciphertext)
        : null;

    if (!refreshToken) return googleRedirect("offline_access_missing");

    const expiresAt = Number(token.expires_in) > 0
      ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString()
      : null;
    const scopes = [GOOGLE_SEARCH_CONSOLE_SCOPE];
    const metadata = {
      site_url: site.siteUrl,
      permission_level: site.permissionLevel || null,
      auth_method: "google_oauth_web",
      connected_at: new Date().toISOString()
    };

    await pool.query(
      "INSERT INTO connected_accounts (provider, account_label, external_account_id, status, scopes, token_ciphertext, refresh_token_ciphertext, token_expires_at, metadata, last_error, updated_at) " +
      "VALUES ('google_search_console', $1, $2, 'connected', $3::text[], $4, $5, $6, $7::jsonb, NULL, now()) " +
      "ON CONFLICT (provider, external_account_id) DO UPDATE SET " +
      "account_label = EXCLUDED.account_label, status = 'connected', scopes = EXCLUDED.scopes, " +
      "token_ciphertext = EXCLUDED.token_ciphertext, " +
      "refresh_token_ciphertext = COALESCE(EXCLUDED.refresh_token_ciphertext, connected_accounts.refresh_token_ciphertext), " +
      "token_expires_at = EXCLUDED.token_expires_at, metadata = EXCLUDED.metadata, last_error = NULL, updated_at = now()",
      [
        "Google Search Console: " + site.siteUrl,
        site.siteUrl,
        scopes,
        encryptMetaToken(token.access_token),
        refreshToken,
        expiresAt,
        JSON.stringify(metadata)
      ]
    );

    return googleRedirect("connected");
  } catch (error) {
    console.error("Google OAuth callback failed", {
      message: error?.message || "Unknown Google OAuth error",
      status: error?.googleStatus || null
    });
    return googleRedirect("failed");
  }
}

async function handleGoogleSearchSync(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);

  let accountId = null;
  let syncLogId = null;
  try {
    if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);
    if (!hasGoogleSecrets()) {
      return json(request, { error: "Google Search Console credentials are not configured on the server." }, 503);
    }

    const body = await request.json().catch(() => ({}));
    const requestedDays = Number(body.days || 30);
    const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;

    const accountResult = await pool.query(
      "SELECT id, external_account_id, token_ciphertext, refresh_token_ciphertext, token_expires_at, metadata " +
      "FROM connected_accounts WHERE provider = 'google_search_console' AND status = 'connected' " +
      "ORDER BY updated_at DESC LIMIT 1"
    );
    const account = accountResult.rows[0];
    if (!account) {
      return json(request, { error: "Connect the EMB SPARKLY Google Search Console property first." }, 409);
    }
    accountId = account.id;

    const accessToken = await getGoogleAccessToken(account);
    const now = new Date();
    const pacificToday = googleDateInPacific(now);
    const endObject = new Date(pacificToday + "T00:00:00Z");
    endObject.setUTCDate(endObject.getUTCDate() - 3);
    const endDate = endObject.toISOString().slice(0, 10);
    const startObject = new Date(endObject);
    startObject.setUTCDate(startObject.getUTCDate() - (days - 1));
    const startDate = startObject.toISOString().slice(0, 10);
    const propertyUrl = account.external_account_id;

    const logResult = await pool.query(
      "INSERT INTO integration_sync_logs (connected_account_id, provider, sync_type, status, metadata) " +
      "VALUES ($1, 'google_search_console', 'search_analytics', 'running', $2::jsonb) RETURNING id",
      [accountId, JSON.stringify({ days, start_date: startDate, end_date: endDate, property_url: propertyUrl })]
    );
    syncLogId = logResult.rows[0]?.id || null;

    const groups = [
      { name: "daily", dimensions: ["date"] },
      { name: "query", dimensions: ["date", "query"] },
      { name: "page", dimensions: ["date", "page"] }
    ];
    let recordsRead = 0;
    let recordsWritten = 0;
    const warnings = [];

    for (const group of groups) {
      try {
        let startRow = 0;
        let pageCount = 0;
        while (pageCount < 4) {
          const endpoint = "https://www.googleapis.com/webmasters/v3/sites/" +
            encodeURIComponent(propertyUrl) + "/searchAnalytics/query";
          const payload = await fetchGoogleJson(endpoint, {
            method: "POST",
            headers: {
              Authorization: "Bearer " + accessToken,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              startDate,
              endDate,
              dimensions: group.dimensions,
              type: "web",
              dataState: "final",
              rowLimit: 25000,
              startRow
            })
          });
          const rows = Array.isArray(payload.rows) ? payload.rows : [];
          recordsRead += rows.length;

          for (const row of rows) {
            const keys = Array.isArray(row.keys) ? row.keys : [];
            const metricDate = keys[0];
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(metricDate || ""))) continue;
            const queryText = group.name === "query" ? String(keys[1] || "") : "__all_queries__";
            const pageUrl = group.name === "page" ? String(keys[1] || "") : "__all_pages__";
            const countryCode = "ALL";
            const device = "ALL";

            await pool.query(
              "INSERT INTO search_metrics (connected_account_id, property_url, query_text, page_url, country_code, device, clicks, impressions, ctr, average_position, metric_date, metadata) " +
              "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::jsonb) " +
              "ON CONFLICT (property_url, query_text, page_url, country_code, device, metric_date) DO UPDATE SET " +
              "connected_account_id = EXCLUDED.connected_account_id, clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, " +
              "ctr = EXCLUDED.ctr, average_position = EXCLUDED.average_position, metadata = EXCLUDED.metadata, imported_at = now()",
              [
                accountId,
                propertyUrl,
                queryText,
                pageUrl,
                countryCode,
                device,
                Math.round(Number(row.clicks || 0)),
                Math.round(Number(row.impressions || 0)),
                Number.isFinite(Number(row.ctr)) ? Number(row.ctr) : null,
                Number.isFinite(Number(row.position)) ? Number(row.position) : null,
                metricDate,
                JSON.stringify({
                  dimension_group: group.name,
                  sync_days: days,
                  start_date: startDate,
                  end_date: endDate
                })
              ]
            );
            recordsWritten += 1;
          }

          pageCount += 1;
          if (rows.length < 25000) break;
          startRow += 25000;
        }
      } catch (error) {
        warnings.push(group.name + ": " + (error?.message || "Google Search Console request failed"));
      }
    }

    if (recordsWritten === 0 && warnings.length) {
      throw new Error("GOOGLE_SEARCH_SYNC_UNAVAILABLE: " + warnings.slice(0, 2).join("; "));
    }

    const warningSummary = warnings.length ? warnings.join("; ").slice(0, 900) : null;
    await pool.query(
      "UPDATE connected_accounts SET last_synced_at = now(), last_error = $1, updated_at = now() WHERE id = $2",
      [warningSummary, accountId]
    );
    if (syncLogId) {
      await pool.query(
        "UPDATE integration_sync_logs SET status = $1, records_read = $2, records_written = $3, finished_at = now(), error_summary = $4, metadata = metadata || $5::jsonb WHERE id = $6",
        [warnings.length ? "partial" : "success", recordsRead, recordsWritten, warningSummary, JSON.stringify({ dimension_groups: groups.map((item) => item.name) }), syncLogId]
      );
    }

    return json(request, {
      ok: true,
      days,
      startDate,
      endDate,
      recordsRead,
      recordsWritten,
      warnings,
      syncedAt: new Date().toISOString()
    });
  } catch (error) {
    const message = error?.message || "Google Search Console sync failed.";
    const safeSummary = message.startsWith("GOOGLE_SEARCH_SYNC_UNAVAILABLE")
      ? message.slice(0, 900)
      : ["GOOGLE_REFRESH_TOKEN_UNAVAILABLE", "GOOGLE_REFRESH_TOKEN_FAILED"].includes(message)
        ? message
        : "Google Search Console sync failed. Please reconnect the account and try again.";
    if (syncLogId) {
      await pool.query(
        "UPDATE integration_sync_logs SET status = 'failed', finished_at = now(), error_summary = $1 WHERE id = $2",
        [safeSummary, syncLogId]
      ).catch(() => {});
    }
    if (accountId) {
      await pool.query(
        "UPDATE connected_accounts SET last_error = $1, updated_at = now() WHERE id = $2",
        [safeSummary, accountId]
      ).catch(() => {});
    }
    console.error("Google Search Console sync failed", {
      message: safeSummary,
      status: error?.googleStatus || null
    });
    return json(request, { error: safeSummary }, 502);
  }
}

async function handleMetaInsightsSync(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);

  let connectedAccountId = null;
  let syncLogId = null;
  try {
    if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);

    const body = await request.json().catch(() => ({}));
    const requestedDays = Number(body.days || 30);
    const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;

    const accountResult = await pool.query(
      "SELECT id, token_ciphertext, metadata FROM connected_accounts WHERE provider = 'meta' AND status = 'connected' ORDER BY updated_at DESC LIMIT 1"
    );
    const account = accountResult.rows[0];
    if (!account) {
      return json(request, { error: "Connect the EMB SPARKLY Meta account before syncing insights." }, 409);
    }

    connectedAccountId = account.id;
    const metadata = account.metadata || {};
    const businessToken = decryptMetaToken(account.token_ciphertext);
    const pageToken = decryptMetaToken(metadata.facebook_page_access_token_ciphertext);
    const pageId = String(metadata.facebook_page_id || "");
    const instagramId = String(metadata.instagram_business_account_id || "");
    if (!pageId || !instagramId) throw new Error("META_CONNECTED_ASSETS_MISSING");

    const logResult = await pool.query(
      "INSERT INTO integration_sync_logs (connected_account_id, provider, sync_type, status, metadata) VALUES ($1, 'meta', 'insights', 'running', $2::jsonb) RETURNING id",
      [connectedAccountId, JSON.stringify({ days, graph_api_version: META_GRAPH_VERSION })]
    );
    syncLogId = logResult.rows[0]?.id || null;

    const now = new Date();
    const untilDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    const sinceDate = new Date(untilDate);
    sinceDate.setUTCDate(sinceDate.getUTCDate() - days);
    const since = Math.floor(sinceDate.getTime() / 1000);
    const until = Math.floor(untilDate.getTime() / 1000);
    // Instagram Insights accepts a maximum 30-day since/until interval.
    const instagramSinceDate = new Date(untilDate);
    instagramSinceDate.setUTCDate(instagramSinceDate.getUTCDate() - Math.min(days, 30));
    const instagramSince = Math.floor(instagramSinceDate.getTime() / 1000);
    const instagramRangeEndDate = new Date(untilDate.getTime() - 24 * 60 * 60 * 1000)
      .toISOString().slice(0, 10);

    const metricSets = [
      {
        platform: "facebook",
        objectId: pageId,
        accessToken: pageToken,
        metrics: [
          "page_post_engagements",
          "page_follows",
          "page_media_view",
          "page_total_media_view_unique",
          "page_views_total"
        ]
      },
      {
        platform: "instagram",
        objectId: instagramId,
        // Unified Login yields a business integration system-user token. The
        // linked Page token is retained as a second supported credential path
        // for Instagram Graph endpoints associated with that Page.
        accessTokens: [businessToken, pageToken],
        metrics: [
          "reach",
          "follower_count",
          "accounts_engaged",
          "total_interactions",
          "views"
        ]
      }
    ];

    let recordsRead = 0;
    let recordsWritten = 0;
    const warnings = [];

    for (const set of metricSets) {
      for (const metricName of set.metrics) {
        try {
          let payload = null;
          let lastMetricError = null;
          const candidates = set.accessTokens || [set.accessToken];
          for (const candidateToken of candidates) {
            try {
              const totalValueMetrics = ["accounts_engaged", "total_interactions", "views"];
              payload = await graphGet(set.objectId + "/insights", {
                metric: metricName,
                period: "day",
                ...(set.platform === "instagram" ? { since: instagramSince } : { since }),
                until,
                ...(set.platform === "instagram" && totalValueMetrics.includes(metricName)
                  ? { metric_type: "total_value" }
                  : {}),
                access_token: candidateToken
              });
              lastMetricError = null;
              break;
            } catch (candidateError) {
              lastMetricError = candidateError;
            }
          }
          if (lastMetricError) throw lastMetricError;
          const entries = Array.isArray(payload?.data) ? payload.data : [];
          const usesTotalValue = set.platform === "instagram" &&
            ["accounts_engaged", "total_interactions", "views"].includes(metricName);
          for (const entry of entries) {
            const values = usesTotalValue
              ? (entry.total_value && entry.total_value.value !== undefined
                  ? [{ value: entry.total_value.value, end_time: untilDate.toISOString() }]
                  : [])
              : (Array.isArray(entry.values) ? entry.values : []);
            recordsRead += values.length;
            for (const point of values) {
              const rawValue = point?.value;
              const metricValue = typeof rawValue === "number"
                ? rawValue
                : typeof rawValue === "string" && rawValue.trim() !== "" && Number.isFinite(Number(rawValue))
                  ? Number(rawValue)
                  : null;
              if (metricValue === null || !Number.isFinite(metricValue)) continue;

              const endTime = point.end_time || untilDate.toISOString();
              const parsedDate = new Date(endTime);
              if (!Number.isFinite(parsedDate.getTime())) continue;
              // Daily values are stored on their represented bucket day. For
              // total_value metrics, keep one rolling range snapshot per day.
              const bucketDate = usesTotalValue
                ? new Date(untilDate.getTime() - 24 * 60 * 60 * 1000)
                : entry.period === "day"
                  ? new Date(parsedDate.getTime() - 24 * 60 * 60 * 1000)
                  : parsedDate;
              const metricDate = usesTotalValue
                ? instagramRangeEndDate
                : bucketDate.toISOString().slice(0, 10);
              const storedPeriod = usesTotalValue ? "total_over_range" : (entry.period || "day");
              await pool.query(
                "INSERT INTO social_metrics (connected_account_id, platform, metric_name, metric_value, metric_date, period, metadata) " +
                "VALUES ($1, $2, $3, $4, $5::date, $6, $7::jsonb) " +
                "ON CONFLICT (connected_account_id, platform, metric_name, metric_date, period) DO UPDATE SET " +
                "metric_value = EXCLUDED.metric_value, metadata = EXCLUDED.metadata, imported_at = now()",
                [
                  connectedAccountId,
                  set.platform,
                  entry.name || metricName,
                  metricValue,
                  metricDate,
                  storedPeriod,
                  JSON.stringify({
                    end_time: endTime,
                    title: entry.title || null,
                    description: entry.description || null,
                    metric_type: usesTotalValue ? "total_value" : null,
                    range_days: usesTotalValue ? Math.min(days, 30) : null,
                    graph_api_version: META_GRAPH_VERSION
                  })
                ]
              );
              recordsWritten += 1;
            }
          }
        } catch (metricError) {
          const detail = [
            "Meta error " + String(metricError?.metaCode || metricError?.code || "request failed"),
            metricError?.metaSubcode ? "subcode " + metricError.metaSubcode : "",
            metricError?.metaType || "",
            metricError?.metaMessage || ""
          ].filter(Boolean).join(" · ");
          warnings.push(set.platform + "." + metricName + " (" + detail + ")");
        }
      }
    }

    if (recordsWritten === 0 && warnings.length > 0) {
      throw new Error("META_INSIGHTS_UNAVAILABLE: " + warnings.slice(0, 3).join("; "));
    }

    const warningSummary = warnings.length ? warnings.join("; ").slice(0, 900) : null;
    await pool.query(
      "UPDATE connected_accounts SET last_synced_at = now(), last_error = $1, updated_at = now() WHERE id = $2",
      [warningSummary, connectedAccountId]
    );
    if (syncLogId) {
      await pool.query(
        "UPDATE integration_sync_logs SET status = $1, records_read = $2, records_written = $3, finished_at = now(), error_summary = $4, metadata = metadata || $5::jsonb WHERE id = $6",
        [warnings.length ? "partial" : "success", recordsRead, recordsWritten, warningSummary, JSON.stringify({ platforms: ["facebook", "instagram"] }), syncLogId]
      );
    }

    return json(request, {
      ok: true,
      days,
      recordsRead,
      recordsWritten,
      warnings,
      syncedAt: new Date().toISOString()
    });
  } catch (error) {
    const errorSummary = error?.message?.startsWith("META_INSIGHTS_UNAVAILABLE")
      ? error.message.slice(0, 900)
      : error?.metaCode
        ? "Meta API error " + String(error.metaCode)
        : error?.message === "META_TOKEN_CIPHERTEXT_INVALID" ||
            error?.message === "META_ENCRYPTION_NOT_CONFIGURED" ||
            error?.message === "META_CONNECTED_ASSETS_MISSING"
          ? error.message
          : "Meta insights sync failed. Please try again.";
    if (syncLogId) {
      await pool.query(
        "UPDATE integration_sync_logs SET status = 'failed', finished_at = now(), error_summary = $1 WHERE id = $2",
        [errorSummary, syncLogId]
      ).catch(() => {});
    }
    if (connectedAccountId) {
      await pool.query(
        "UPDATE connected_accounts SET last_error = $1, updated_at = now() WHERE id = $2",
        [errorSummary, connectedAccountId]
      ).catch(() => {});
    }
    console.error("Meta insights sync failed", {
      message: errorSummary,
      metaCode: error?.metaCode || null
    });
    return json(request, { error: errorSummary }, 502);
  }
}


async function getEngagementOwner(request) {
  const userId = await authenticate(request);
  if (!userId) return { error: json(request, { error: "Unauthorized" }, 401) };
  if (!(await requireOwner(userId))) {
    return { error: json(request, { error: "Forbidden" }, 403) };
  }
  return { userId };
}

function safeEngagementText(value, maxLength = 500) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

async function handleCustomerEngagementList(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;

  try {
    const [conversations, approvals, counts] = await Promise.all([
      pool.query(
        "SELECT c.id, c.channel, c.contact_name, c.contact_handle, c.subject, c.status, c.priority, c.last_message_at, c.created_at, " +
        "COALESCE((SELECT json_agg(message_row ORDER BY message_row.created_at ASC) FROM (" +
        "  SELECT m.id, m.direction, m.body, m.status, m.model_name, m.approval_request_id, m.created_at " +
        "  FROM customer_messages m WHERE m.conversation_id = c.id " +
        "  ORDER BY m.created_at DESC LIMIT 20" +
        ") AS message_row), '[]'::json) AS messages " +
        "FROM customer_conversations c " +
        "ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC LIMIT 100"
      ),
      pool.query(
        "SELECT ar.id, ar.title, ar.description, ar.proposed_payload, ar.created_at, " +
        "m.id AS message_id, c.id AS conversation_id, c.channel, c.contact_name, c.contact_handle " +
        "FROM approval_requests ar " +
        "JOIN customer_messages m ON m.approval_request_id = ar.id " +
        "JOIN customer_conversations c ON c.id = m.conversation_id " +
        "WHERE ar.action_type = 'customer_reply' AND ar.status = 'pending' " +
        "ORDER BY ar.created_at DESC LIMIT 50"
      ),
      pool.query(
        "SELECT count(*)::int AS total, " +
        "count(*) FILTER (WHERE status = 'new')::int AS new_count, " +
        "(SELECT count(*)::int FROM approval_requests WHERE action_type = 'customer_reply' AND status = 'pending') AS pending_replies " +
        "FROM customer_conversations WHERE status <> 'closed'"
      )
    ]);

    return json(request, {
      ok: true,
      conversations: conversations.rows,
      approvals: approvals.rows,
      counts: counts.rows[0] || { total: 0, new_count: 0, pending_replies: 0 },
      replySuggestionsAvailable: true,
      messagingMode: "manual_only"
    });
  } catch (error) {
    console.error("Customer engagement load failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "Customer engagement data could not be loaded" }, 500);
  }
}

async function handleCustomerConversationCreate(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 12000) return json(request, { error: "Enquiry is too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid enquiry payload" }, 400);
  }

  const allowedChannels = new Set(["instagram", "facebook", "whatsapp", "website", "email", "other"]);
  const channel = safeEngagementText(body?.channel, 20)?.toLowerCase();
  const contactName = safeEngagementText(body?.contact_name, 100);
  const contactHandle = safeEngagementText(body?.contact_handle, 160);
  const subject = safeEngagementText(body?.subject, 180);
  const message = safeEngagementText(body?.message, 4000);

  if (!allowedChannels.has(channel)) return json(request, { error: "Choose a supported enquiry channel" }, 400);
  if (!message) return json(request, { error: "Enter the customer's enquiry first" }, 400);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      "INSERT INTO customer_conversations (channel, contact_name, contact_handle, subject, status, last_message_at) " +
      "VALUES ($1, $2, $3, $4, 'new', now()) RETURNING id",
      [channel, contactName, contactHandle, subject]
    );
    const conversationId = inserted.rows[0].id;
    await client.query(
      "INSERT INTO customer_messages (conversation_id, direction, body, status) VALUES ($1, 'inbound', $2, 'received')",
      [conversationId, message]
    );
    await client.query("COMMIT");
    return json(request, { ok: true, conversationId }, 201);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Customer enquiry create failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The enquiry could not be saved" }, 500);
  } finally {
    client.release();
  }
}

function buildRuleBasedGrowthInsights(snapshot) {
  const events = Object.fromEntries(
    (snapshot.storefront_events_excluding_test_campaigns || [])
      .map((row) => [row.event_name, Number(row.events) || 0])
  );
  const pageViews = events.page_view || 0;
  const productViews = events.product_view || 0;
  const addToCart = events.add_to_cart || 0;
  const checkoutStarts = events.checkout_start || 0;
  const whatsappClicks = events.whatsapp_click || 0;

  const orderRows = snapshot.order_summary || [];
  const totalOrders = orderRows.reduce((sum, row) => sum + (Number(row.total_orders) || 0), 0);
  const paidOrders = orderRows.reduce((sum, row) => sum + (Number(row.paid_orders) || 0), 0);
  const unpaidOrders = orderRows.reduce((sum, row) => sum + (Number(row.unpaid_orders) || 0), 0);

  const socialRows = snapshot.social_metrics || [];
  const socialMetric = (platform, metricName) =>
    socialRows.find((row) => row.platform === platform && row.metric_name === metricName);

  const insights = [];

  // Storefront journey: report the observed counts, not inferred conversion rates.
  if (pageViews || productViews || addToCart || checkoutStarts || whatsappClicks || totalOrders) {
    let recommendation =
      "Keep the product page, cart and checkout steps easy to follow. Continue recording these events so the next review can compare activity over time.";
    if (unpaidOrders > 0 || (checkoutStarts > 0 && paidOrders === 0)) {
      recommendation =
        "Review the order record and checkout status in the store admin. Confirm whether payment completed, whether the order is genuine, and whether delivery cost, shipping eligibility and the payment step were clear before changing marketing.";
    } else if (whatsappClicks > 0) {
      recommendation =
        "Review the WhatsApp inbox manually for new conversations that may have come from the store. A tracked contact-link click is not proof that a message was sent or received. Record only genuine enquiries in the private inbox and follow up through the original channel.";
    } else if (productViews > 0 && addToCart === 0) {
      recommendation =
        "Review the product pages for clear prices, available sizes, US shipping information and a visible Add to cart action. Then check whether add-to-cart events increase after the page changes.";
    } else if (addToCart > 0 && checkoutStarts === 0) {
      recommendation =
        "Review the cart page for unclear delivery charges, shipping restrictions or a hard-to-find checkout action. Test the journey on mobile and keep tracking checkout starts.";
    }

    const orderNote = totalOrders
      ? " " + paidOrders + " of " + totalOrders + " recorded order(s) are marked paid."
      : " No order records were found in this period.";
    insights.push({
      insight_type: unpaidOrders > 0 || (checkoutStarts > 0 && paidOrders === 0) ? "risk" : "opportunity",
      title: "Review the product-to-checkout journey",
      summary:
        "In the last " + snapshot.period_days + " days, tracking recorded " +
        pageViews + " page views, " + productViews + " product views, " +
        addToCart + " add-to-cart events, " + checkoutStarts +
        " checkout starts and " + whatsappClicks + " WhatsApp contact-link clicks." + orderNote +
        " These counts show activity, but do not identify why a shopper did or did not complete an order.",
      recommendation,
      confidence: 0.82
    });
  }

  // Instagram metrics such as views/interactions are rolling snapshots: use the
  // latest imported value rather than summing repeated snapshots together.
  const instagramViews = socialMetric("instagram", "views");
  const instagramInteractions = socialMetric("instagram", "total_interactions");
  const instagramEngaged = socialMetric("instagram", "accounts_engaged");
  if (instagramViews || instagramInteractions || instagramEngaged) {
    const latestDate = [
      instagramViews?.latest_date,
      instagramInteractions?.latest_date,
      instagramEngaged?.latest_date
    ].filter(Boolean).sort().at(-1) || "the latest sync";
    const views = Number(instagramViews?.latest_value ?? instagramViews?.average_value) || 0;
    const interactions = Number(instagramInteractions?.latest_value ?? instagramInteractions?.average_value) || 0;
    const engaged = Number(instagramEngaged?.latest_value ?? instagramEngaged?.average_value) || 0;
    insights.push({
      insight_type: "opportunity",
      title: "Turn Instagram attention into product visits",
      summary:
        "The latest Instagram snapshot (" + latestDate + ") recorded " +
        views + " views, " + interactions + " interactions and " +
        engaged + " accounts engaged. These are activity counts, not proof of sales or follower growth.",
      recommendation:
        "For upcoming product posts, make the product price, sizes, US delivery details and direct product link easy to find, with one clear call to action. Then compare product-view and add-to-cart events after the post.",
      confidence: 0.78
    });
  }

  // Facebook daily metrics can be summed for the selected date range.
  const facebookViews = socialMetric("facebook", "page_media_view");
  const facebookEngagements = socialMetric("facebook", "page_post_engagements");
  if ((Number(facebookViews?.period_total) || 0) > 0 ||
      (Number(facebookEngagements?.period_total) || 0) > 0) {
    const views = Number(facebookViews?.period_total) || 0;
    const engagements = Number(facebookEngagements?.period_total) || 0;
    insights.push({
      insight_type: "performance",
      title: "Review which Facebook posts earn engagement",
      summary:
        "Across " + snapshot.period_days + " days of imported Facebook metrics, the Page recorded " +
        views + " media views and " + engagements + " post engagements. The aggregate does not identify which individual posts drove those actions.",
      recommendation:
        "Open Meta's post-level insights and note the posts with the strongest engagement. Reuse the clearest product presentation and call to action, then watch for corresponding product views and add-to-cart events on the store.",
      confidence: 0.76
    });
  }

  // Search recommendations need a meaningful number of impressions; avoid
  // drawing conclusions from a tiny sample.
  const search = snapshot.search_summary || {};
  const impressions = Number(search.impressions) || 0;
  const clicks = Number(search.clicks) || 0;
  if (impressions >= 25 && clicks === 0) {
    insights.push({
      insight_type: "opportunity",
      title: "Improve how products appear in search",
      summary:
        "Google Search Console recorded " + impressions +
        " impressions and no clicks across " + snapshot.period_days +
        " days. The current data does not identify a specific cause.",
      recommendation:
        "Review the product and collection page titles and descriptions for clear product names and buyer-relevant details. Recheck clicks and impressions after the next Search Console sync.",
      confidence: 0.7
    });
  }

  return insights.slice(0, 3);
}

async function handleGrowthInsightsGenerate(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1000) return json(request, { error: "Request is too large" }, 413);
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return json(request, { error: "Invalid analysis request" }, 400);
  }
  const requestedDays = Number(body?.days || 30);
  const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;

  try {
    const [social, search, queries, events, orders, campaigns] = await Promise.all([
      pool.query(
        "SELECT platform, metric_name, round(avg(metric_value), 2)::text AS average_value, " +
        "round(sum(metric_value), 2)::text AS period_total, " +
        "(array_agg(metric_value ORDER BY metric_date DESC, imported_at DESC))[1]::text AS latest_value, " +
        "max(metric_date)::text AS latest_date, count(*)::int AS records " +
        "FROM social_metrics WHERE metric_date >= current_date - ($1 * interval '1 day') " +
        "GROUP BY platform, metric_name ORDER BY platform, metric_name",
        [days]
      ),
      pool.query(
        "SELECT coalesce(sum(clicks), 0)::int AS clicks, coalesce(sum(impressions), 0)::int AS impressions, " +
        "count(*)::int AS daily_records, max(metric_date)::text AS latest_date " +
        "FROM search_metrics WHERE metric_date >= current_date - ($1::integer * interval '1 day') " +
        "AND query_text = '__all_queries__' AND page_url = '__all_pages__' AND country_code = 'ALL' AND device = 'ALL'",
        [days]
      ),
      pool.query(
        "SELECT query_text, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions " +
        "FROM search_metrics WHERE metric_date >= current_date - ($1::integer * interval '1 day') " +
        "AND query_text <> '__all_queries__' AND page_url = '__all_pages__' AND country_code = 'ALL' AND device = 'ALL' " +
        "GROUP BY query_text ORDER BY clicks DESC, impressions DESC LIMIT 10",
        [days]
      ),
      pool.query(
        "SELECT event_name, count(*)::int AS events, max(occurred_at)::text AS latest_event " +
        "FROM website_events e WHERE occurred_at >= now() - ($1 * interval '1 day') " +
        "AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.metadata->>'utm_campaign' = e.campaign AND lower(c.name) LIKE '%test%') " +
        "GROUP BY event_name ORDER BY event_name",
        [days]
      ),
      pool.query(
        "SELECT currency, count(*)::int AS total_orders, " +
        "count(*) FILTER (WHERE payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded'))::int AS paid_orders, " +
        "count(*) FILTER (WHERE payment_status <> 'paid' AND order_status NOT IN ('cancelled', 'refunded'))::int AS unpaid_orders, " +
        "coalesce(sum(total) FILTER (WHERE payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded')), 0)::numeric(14,2)::text AS paid_revenue, " +
        "max(ordered_at)::text AS latest_order " +
        "FROM orders WHERE coalesce(ordered_at, created_at) >= now() - ($1 * interval '1 day') GROUP BY currency ORDER BY currency",
        [days]
      ),
      pool.query(
        "SELECT name, objective, status FROM campaigns WHERE lower(name) NOT LIKE '%test%' " +
        "ORDER BY updated_at DESC LIMIT 10"
      )
    ]);

    const snapshot = {
      business: "EMB SPARKLY",
      period_days: days,
      social_metrics: social.rows,
      search_summary: search.rows[0] || {},
      top_search_queries: queries.rows,
      storefront_events_excluding_test_campaigns: events.rows,
      order_summary: orders.rows,
      non_test_campaigns: campaigns.rows
    };

    const insights = buildRuleBasedGrowthInsights(snapshot);
    if (!insights.length) {
      return json(request, {
        ok: true,
        generated: 0,
        insights: [],
        engine: "rules_engine_v1",
        message: "There is not enough verified activity to make a useful recommendation yet. Sync Meta, Search Console or storefront activity, then try again."
      });
    }

    const client = await pool.connect();
    const saved = [];
    try {
      await client.query("BEGIN");
      for (const insight of insights) {
        const result = await client.query(
          "INSERT INTO ai_insights (insight_type, title, summary, recommendation, confidence, model_name, input_summary, status, metadata) " +
          "VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'new', $8::jsonb) " +
          "RETURNING id, insight_type, title, summary, recommendation, confidence, status, generated_at",
          [
            insight.insight_type,
            insight.title,
            insight.summary,
            insight.recommendation || null,
            insight.confidence,
            "rules-engine-v1",
            JSON.stringify(snapshot),
            JSON.stringify({
              period_days: days,
              source: "rules_engine_v1",
              generated_by: auth.userId,
              paid_ai_gateway_used: false
            })
          ]
        );
        saved.push(result.rows[0]);
      }
      await client.query(
        "INSERT INTO activity_logs (actor_id, action, entity_type, summary, metadata) " +
        "VALUES ($1, 'growth_analysis_generated', 'ai_insight', $2, $3::jsonb)",
        [
          auth.userId,
          "Generated " + saved.length + " evidence-based rule-based growth insight(s)",
          JSON.stringify({ period_days: days, engine: "rules_engine_v1", paid_ai_gateway_used: false })
        ]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Growth insight save failed", { code: error?.code || "UNKNOWN" });
      return json(request, { error: "The analysis was created but could not be saved.", code: "GROWTH_INSIGHT_SAVE_FAILED" }, 500);
    } finally {
      client.release();
    }

    return json(request, {
      ok: true,
      generated: saved.length,
      insights: saved,
      engine: "rules_engine_v1",
      message: saved.length + " evidence-based growth insight(s) saved for review. This zero-cost analysis used connected business data and did not call a paid AI service or take external action."
    }, 201);
  } catch (error) {
    console.error("Growth insight generation failed", {
      code: error?.code || "UNKNOWN",
      name: error?.name || "UnknownError"
    });
    return json(request, { error: "Growth analysis could not be generated. Please try again.", code: "GROWTH_INSIGHT_GENERATION_FAILED" }, 502);
  }
}
function buildRuleBasedCustomerReply(conversation, history) {
  const latestInbound = [...history].reverse().find((item) => item.direction === "inbound");
  const message = String(latestInbound?.body || "").toLowerCase();
  const subject = String(conversation.subject || "").toLowerCase();
  const text = message + " " + subject;

  if (/\b(ship|shipping|delivery|deliver|dispatch|where.*order|track.*order)\b/.test(text)) {
    return "Thank you for contacting E.M.B SPARKLY. We currently ship to US states only. Please share your state or ZIP code, and our team will confirm the available delivery option and any applicable delivery cost before you proceed.";
  }
  if (/\b(price|cost|discount|sale|offer|promo|promotion)\b/.test(text)) {
    return "Thank you for your interest in E.M.B SPARKLY. Our team will confirm the current product price and any active offer for you. Please share the product name or link so we can check the correct item.";
  }
  if (/\b(size|sizing|colour|color|available|availability|stock|fit)\b/.test(text)) {
    return "Thank you for your interest in E.M.B SPARKLY. Please share the product name or link and your preferred size or colour. Our team will check the current availability and confirm before you place an order.";
  }
  if (/\b(order|payment|paid|refund|checkout|transaction)\b/.test(text)) {
    return "Thank you for contacting E.M.B SPARKLY. Our team will review the order details and confirm the current status with you. Please do not send card details, passwords or one-time codes in chat.";
  }
  return "Thank you for contacting E.M.B SPARKLY. We've received your enquiry and our team will check the details before confirming product availability, pricing or delivery information. Please share the product name or link if you have one.";
}

async function handleCustomerReplyDraft(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return json(request, { error: "Request is too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid draft request" }, 400);
  }

  const conversationId = safeEngagementText(body?.conversation_id, 50);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conversationId || "")) {
    return json(request, { error: "A valid conversation is required" }, 400);
  }

  try {
    const conversationResult = await pool.query(
      "SELECT id, channel, contact_name, contact_handle, subject, status FROM customer_conversations WHERE id = $1 LIMIT 1",
      [conversationId]
    );
    const conversation = conversationResult.rows[0];
    if (!conversation) return json(request, { error: "Conversation not found" }, 404);

    const historyResult = await pool.query(
      "SELECT direction, body FROM (" +
      "  SELECT direction, body, created_at FROM customer_messages WHERE conversation_id = $1 " +
      "  ORDER BY created_at DESC LIMIT 12" +
      ") AS recent ORDER BY created_at ASC",
      [conversationId]
    );
    if (!historyResult.rows.some((item) => item.direction === "inbound")) {
      return json(request, { error: "Record the customer's message before preparing a reply suggestion." }, 400);
    }

    const pendingSuggestion = await pool.query(
      "SELECT id FROM customer_messages WHERE conversation_id = $1 AND direction = 'outbound' AND status = 'pending_approval' LIMIT 1",
      [conversationId]
    );
    if (pendingSuggestion.rowCount > 0) {
      return json(request, { error: "A reply suggestion is already waiting for review for this conversation.", code: "REPLY_SUGGESTION_PENDING" }, 409);
    }

    const draftText = buildRuleBasedCustomerReply(conversation, historyResult.rows);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const titleSuffix = conversation.contact_name || conversation.contact_handle || conversation.channel;
      const approval = await client.query(
        "INSERT INTO approval_requests (action_type, title, description, proposed_payload, status, requested_by) " +
        "VALUES ('customer_reply', $1, $2, $3::jsonb, 'pending', $4) RETURNING id",
        [
          "Review reply suggestion · " + titleSuffix,
          "Zero-cost rule-based reply suggestion. Verify facts and edit it before using it in the original channel.",
          JSON.stringify({
            conversation_id: conversationId,
            channel: conversation.channel,
            recipient_handle: conversation.contact_handle,
            reply: draftText,
            execution_mode: "manual_only",
            generator: "rules_reply_v1"
          }),
          auth.userId
        ]
      );
      const approvalId = approval.rows[0].id;
      const saved = await client.query(
        "INSERT INTO customer_messages (conversation_id, direction, body, status, model_name, approval_request_id) " +
        "VALUES ($1, 'outbound', $2, 'pending_approval', $3, $4) RETURNING id, body, status, model_name, created_at, approval_request_id",
        [conversationId, draftText, "rules-reply-v1", approvalId]
      );
      await client.query(
        "UPDATE customer_conversations SET status = 'drafted', last_message_at = now(), updated_at = now() WHERE id = $1",
        [conversationId]
      );
      await client.query("COMMIT");
      return json(request, {
        ok: true,
        message: saved.rows[0],
        approval: { id: approvalId, status: "pending" },
        engine: "rules_reply_v1",
        note: "This reply suggestion was generated without a paid AI service. It is saved for human review and has not been sent."
      }, 201);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("Customer reply suggestion save failed", { code: error?.code || "UNKNOWN" });
      return json(request, { error: "The reply suggestion could not be saved for review." }, 500);
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Customer reply suggestion failed", {
      code: error?.code || "UNKNOWN",
      name: error?.name || "UnknownError"
    });
    return json(request, { error: "A reply suggestion could not be prepared. Please try again." }, 502);
  }
}
async function handleCustomerReplyApproval(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return json(request, { error: "Request is too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid approval request" }, 400);
  }

  const approvalId = safeEngagementText(body?.approval_id, 50);
  const decision = safeEngagementText(body?.decision, 12)?.toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(approvalId || "")) {
    return json(request, { error: "A valid approval request is required" }, 400);
  }
  if (!["approve","reject"].includes(decision)) {
    return json(request, { error: "Choose approve or reject" }, 400);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE approval_requests SET status = $1, reviewed_by = $2, reviewed_at = now() " +
      "WHERE id = $3 AND action_type = 'customer_reply' AND status = 'pending' RETURNING id",
      [decision === "approve" ? "approved" : "rejected", auth.userId, approvalId]
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      return json(request, { error: "This reply is no longer pending approval" }, 409);
    }
    await client.query(
      "UPDATE customer_messages SET status = $1 WHERE approval_request_id = $2",
      [decision === "approve" ? "approved" : "rejected", approvalId]
    );
    await client.query("COMMIT");
    return json(request, {
      ok: true,
      approvalId,
      status: decision === "approve" ? "approved" : "rejected",
      note: "Approval records review only. Sending still requires a separately authorised messaging connection."
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Customer reply approval failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The approval decision could not be saved" }, 500);
  } finally {
    client.release();
  }
}

const STOREFRONT_ORIGINS = new Set([
  "https://embsparkly.com",
  "https://www.embsparkly.com"
]);
const STOREFRONT_EVENT_NAMES = new Set([
  "page_view",
  "product_view",
  "add_to_cart",
  "checkout_start",
  "whatsapp_click"
]);

function cleanStorefrontText(value, maxLength = 120) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
  return cleaned || null;
}


const SUPABASE_ORDER_SYNC_SECRET = process.env.SUPABASE_ORDER_SYNC_SECRET || "";

function safeSecretMatch(candidate, expected) {
  if (!candidate || !expected) return false;
  const candidateBytes = Buffer.from(candidate, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return candidateBytes.length === expectedBytes.length &&
    timingSafeEqual(candidateBytes, expectedBytes);
}

async function handleSupabaseOrderSync(request) {
  if (!SUPABASE_ORDER_SYNC_SECRET) {
    return json(request, { error: "Order sync is not configured" }, 503);
  }
  const authorization = request.headers.get("authorization") || "";
  const suppliedSecret = authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : "";
  if (!safeSecretMatch(suppliedSecret, SUPABASE_ORDER_SYNC_SECRET)) {
    return json(request, { error: "Unauthorized" }, 401);
  }

  const rawBody = await request.text();
  if (rawBody.length > 65536) {
    return json(request, { error: "Order payload is too large" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(request, { error: "Invalid JSON payload" }, 400);
  }

  const order = body?.order;
  const items = body?.items;
  const externalOrderId = typeof order?.id === "string" ? order.id.trim() : "";
  const status = typeof order?.status === "string" ? order.status.trim().toLowerCase() : "";
  const paymentStatus = typeof order?.payment_status === "string"
    ? order.payment_status.trim().toLowerCase()
    : "";
  const total = Number(order?.total);
  const orderedAt = typeof order?.created_at === "string" ? new Date(order.created_at) : null;
  const utmSource = cleanStorefrontText(order?.utm_source, 100);
  const utmMedium = cleanStorefrontText(order?.utm_medium, 100);
  const utmCampaign = cleanStorefrontText(order?.utm_campaign, 120);

  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(externalOrderId) ||
    !status || status.length > 40 ||
    !paymentStatus || paymentStatus.length > 40 ||
    !Number.isFinite(total) || total < 0 ||
    !orderedAt || !Number.isFinite(orderedAt.getTime()) ||
    !Array.isArray(items) || items.length > 100
  ) {
    return json(request, { error: "Invalid order fields" }, 400);
  }

  const safeItems = [];
  for (const item of items) {
    const name = typeof item?.name === "string" ? item.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 250) : "";
    const quantity = Number(item?.quantity);
    const unitPrice = Number(item?.price);
    if (!name || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 ||
        !Number.isFinite(unitPrice) || unitPrice < 0) {
      return json(request, { error: "Invalid order item fields" }, 400);
    }
    safeItems.push({ name, quantity, unitPrice, lineTotal: Number((unitPrice * quantity).toFixed(2)) });
  }

  const allowedOrderStatuses = new Set(["pending", "processing", "fulfilled", "completed", "cancelled", "refunded", "unknown"]);
  const allowedPaymentStatuses = new Set(["pending", "paid", "partially_paid", "refunded", "failed", "unknown"]);
  const mappedStatus = status === "delivered"
    ? "completed"
    : status === "shipped"
      ? "fulfilled"
      : allowedOrderStatuses.has(status) ? status : "unknown";
  const mappedPaymentStatus = paymentStatus === "unpaid"
    ? "pending"
    : allowedPaymentStatuses.has(paymentStatus) ? paymentStatus : "unknown";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const savedOrder = await client.query(
      "INSERT INTO orders (external_order_id, order_status, payment_status, total, currency, ordered_at, source, metadata, updated_at) " +
      "VALUES ($1, $2, $3, $4, 'USD', $5, 'supabase', $6::jsonb, now()) " +
      "ON CONFLICT (external_order_id) DO UPDATE SET " +
      "order_status = EXCLUDED.order_status, payment_status = EXCLUDED.payment_status, " +
      "total = EXCLUDED.total, currency = EXCLUDED.currency, ordered_at = EXCLUDED.ordered_at, " +
      "source = 'supabase', metadata = orders.metadata || EXCLUDED.metadata, updated_at = now() " +
      "RETURNING id",
      [
        externalOrderId,
        mappedStatus,
        mappedPaymentStatus,
        total,
        orderedAt.toISOString(),
        JSON.stringify({
          source_project: "embsparkly_supabase",
          automatic_sync: true,
          source_status: status,
          source_payment_status: paymentStatus,
          normalized_payment_status: mappedPaymentStatus,
          utm_source: utmSource,
          utm_medium: utmMedium,
          utm_campaign: utmCampaign
        })
      ]
    );
    const growthOrderId = savedOrder.rows[0].id;
    await client.query("DELETE FROM order_items WHERE order_id = $1", [growthOrderId]);
    for (const item of safeItems) {
      await client.query(
        "INSERT INTO order_items (order_id, product_name, quantity, unit_price, line_total, created_at) " +
        "VALUES ($1, $2, $3, $4, $5, now())",
        [growthOrderId, item.name, item.quantity, item.unitPrice, item.lineTotal]
      );
    }
    await client.query("COMMIT");

    await pool.query(
      "UPDATE connected_accounts SET last_synced_at = now(), last_error = NULL, " +
      "metadata = metadata || $1::jsonb, updated_at = now() " +
      "WHERE provider = 'storefront' AND external_account_id = 'https://embsparkly.com/'",
      [JSON.stringify({ orders_sync: "connected", orders_sync_last_at: new Date().toISOString() })]
    );

    return json(request, {
      ok: true,
      synced: true,
      duplicateSafe: true,
      items: safeItems.length
    }, 200);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Supabase order sync failed", {
      code: error?.code || "UNKNOWN",
      message: error?.message || "Database error",
      sourceOrderStatus: status,
      mappedOrderStatus: mappedStatus,
      sourcePaymentStatus: paymentStatus,
      mappedPaymentStatus
    });
    return json(request, { error: "Order could not be synced" }, 500);
  } finally {
    client.release();
  }
}

async function handlePublicStorefrontEvent(request) {
  const origin = request.headers.get("origin") || "";
  if (!STOREFRONT_ORIGINS.has(origin)) {
    return json(request, { error: "Unapproved storefront origin" }, 403);
  }

  const rawBody = await request.text();
  if (rawBody.length > 8192) {
    return json(request, { error: "Event payload is too large" }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(request, { error: "Invalid event payload" }, 400);
  }

  const eventKey = cleanStorefrontText(body?.event_key, 80);
  const eventName = cleanStorefrontText(body?.event_name, 40);
  const pagePath = cleanStorefrontText(body?.page_path, 240);
  if (
    !eventKey ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventKey) ||
    !STOREFRONT_EVENT_NAMES.has(eventName) ||
    !pagePath ||
    !pagePath.startsWith("/") ||
    pagePath.startsWith("//") ||
    pagePath.includes("?") ||
    pagePath.includes("#")
  ) {
    return json(request, { error: "Invalid storefront event fields" }, 400);
  }

  const referrerHost = cleanStorefrontText(body?.referrer_host, 253);
  const safeReferrerHost = referrerHost && /^[a-z0-9.-]+$/i.test(referrerHost)
    ? referrerHost.toLowerCase()
    : null;
  const source = cleanStorefrontText(body?.source, 100);
  const medium = cleanStorefrontText(body?.medium, 100);
  const campaign = cleanStorefrontText(body?.campaign, 120);
  const device = ["mobile", "tablet", "desktop"].includes(body?.device_category)
    ? body.device_category
    : null;

  try {
    const inserted = await pool.query(
      "INSERT INTO website_events (event_key, event_name, page_path, referrer_host, source, medium, campaign, device_category, occurred_at, properties) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), '{}'::jsonb) " +
      "ON CONFLICT (event_key) DO NOTHING RETURNING id",
      [eventKey, eventName, pagePath, safeReferrerHost, source, medium, campaign, device]
    );

    await pool.query(
      "INSERT INTO connected_accounts (provider, account_label, external_account_id, status, last_synced_at, metadata) " +
      "VALUES ('storefront', 'EMB SPARKLY Store', 'https://embsparkly.com/', 'connected', now(), " +
      "'{\"source\":\"first_party_storefront_tracker\",\"events_enabled\":true,\"orders_sync\":\"pending\"}'::jsonb) " +
      "ON CONFLICT (provider, external_account_id) DO UPDATE SET status = 'connected', last_synced_at = now(), " +
      "last_error = NULL, metadata = connected_accounts.metadata || (EXCLUDED.metadata - 'orders_sync'), updated_at = now()"
    );

    return json(request, {
      ok: true,
      accepted: inserted.rowCount === 1,
      duplicate: inserted.rowCount === 0
    }, 202);
  } catch (error) {
    console.error("Storefront event ingestion failed", {
      message: error?.message || "Unknown database error"
    });
    return json(request, { error: "Storefront event could not be recorded" }, 500);
  }
}



const PUBLIC_LEAD_STATUSES = new Set([
  "unverified", "qualified", "contacted", "responded", "converted", "not_relevant", "dismissed"
]);

const LEAD_INTENT_PHRASES = [
  "looking for", "looking to buy", "looking to get", "want to buy", "need to buy",
  "where can i buy", "where to buy", "where can i find", "where can i get",
  "where to get", "where can i shop", "where should i shop", "where do you shop",
  "anyone selling", "does anyone sell", "who sells", "need to order",
  "trying to find", "searching for", "need to find", "help me find",
  "recommend a store", "recommend any store", "store recommendations",
  "shop recommendations", "looking for recommendations", "any recommendations",
  "recommendations for", "can anyone recommend", "any suggestions where",
  "does anyone know where", "anyone know where", "where do you get",
  "suggest a store", "can't find", "cannot find", "hard to find",
  "struggling to find", "wish there was", "wish i could find",
  "what store do you recommend", "which store", "what brand do you recommend",
  "any good stores", "where is a good place", "where's a good place",
  "need help finding", "does anyone have recommendations", "in search of",
  "where are you buying", "where is everyone buying", "need a new pair",
  "looking for a place to buy", "does anyone know a good"
];

const FASHION_PRODUCT_GROUPS = {
  clothing: [
    "clothing", "clothes", "outfit", "outfits", "dress", "dresses", "fashion",
    "apparel", "wear", "abaya", "modest", "african wear", "ankara", "kaftan",
    "jacket", "shirt", "shirts", "blouse", "blouses", "gown", "jeans", "trousers",
    "skirt", "skirts", "tops"
  ],
  bags: [
    "bag", "bags", "handbag", "handbags", "purse", "purses", "tote", "crossbody",
    "clutch", "backpack", "shoulder bag", "wallet", "wallets"
  ],
  shoes: [
    "shoe", "shoes", "footwear", "sneaker", "sneakers", "heels", "sandals",
    "boots", "flats", "slippers", "loafers"
  ],
  jewelry: [
    "jewelry", "jewellery", "chain", "chains", "necklace", "necklaces",
    "bracelet", "bracelets", "earrings", "ring", "rings", "anklet", "pendant",
    "accessories", "fashion accessories", "wristwatch", "watch",
    "gold chain", "gold chains", "silver chain", "silver chains", "cuban link",
    "engagement ring", "wedding ring", "diamond ring", "gold ring", "silver ring"
  ],
  fabrics: [
    "fabric", "fabrics", "textile", "textiles", "material", "materials",
    "ankara fabric", "lace", "chiffon", "cotton", "satin", "silk", "organza",
    "denim", "velvet"
  ]
};

// Ordinary English words outside fashion (a "ring" doorbell, a supply "chain",
// a "lace" place). One of these alone is not enough to treat a page as fashion
// demand; a second product term is needed.
const WEAK_PRODUCT_TERMS = new Set([
  "wear", "tops", "ring", "rings", "chain", "chains", "watch", "material",
  "materials", "accessories", "fashion", "flats", "clutch", "wallet", "wallets",
  "lace", "cotton", "silk", "satin", "velvet", "denim", "dress", "modest"
]);

const termPatternCache = new Map();

// Whole-word and whole-phrase matching, so "lace" does not match "place" and
// "ring" does not match "spring".
function containsTerm(haystack, term) {
  let pattern = termPatternCache.get(term);
  if (!pattern) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    pattern = new RegExp("(?<![a-z0-9])" + escaped + "(?![a-z0-9])", "i");
    termPatternCache.set(term, pattern);
  }
  return pattern.test(haystack);
}

function leadIntentFor(result, category) {
  const title = String(result.title || "");
  const description = String(result.description || "");
  const text = (title + " " + description).replace(/[\u2018\u2019]/g, "'");
  const lower = text.toLowerCase();

  const editorialTitle = /\b(best\s+\d+|top\s+\d+|gift ideas?|gift guide|buying guide|reviews?|comparison|compared|roundup|ideas for|how to choose|things to buy|ultimate guide)\b/i.test(title);
  const editorialUrl = /\/(?:blog|guides?|reviews?|best-of|gift-ideas)(?:\/|$|-)/i.test(String(result.url || ""));
  const businessToBusiness = [
    "wholesale", "bulk", "resale", "reseller", "suppliers", "supplier",
    "distributor", "liquidation", "bale", "pallet", "for resale",
    "wholesale clothing", "bulk clothing"
  ];
  // Reject seller advertisements and store-owned promotional pages. Keep
  // "anyone selling..." because that is a buyer asking the public for a seller.
  const sellerPromotion = /\b(?:we sell|we are selling|our collection|shop now|order now|dm to order|message us to order|available for sale|new arrivals|price list|catalogue|catalog|buy from us|visit our store|follow our page|wholesale prices|retailers welcome|delivery available|now taking orders|place your order|check out our store)\b/i;
  const irrelevantPhrases = [
    "looking for a job", "looking for work", "seeking employment", "job opening",
    "hiring now", "looking for a reseller", "become a distributor", "model wanted",
    "giveaway", "free sample", "sell your products", "marketing services"
  ];
  if (editorialTitle || editorialUrl || sellerPromotion.test(text) ||
      businessToBusiness.some((phrase) => containsTerm(lower, phrase)) ||
      irrelevantPhrases.some((phrase) => containsTerm(lower, phrase))) return null;

  const matched = LEAD_INTENT_PHRASES.filter((phrase) => containsTerm(lower, phrase));
  const relevantGroups = category === "all"
    ? Object.keys(FASHION_PRODUCT_GROUPS)
    : [category];
  const categoryMatches = relevantGroups
    .filter((key) => FASHION_PRODUCT_GROUPS[key])
    .map((key) => {
      const matches = FASHION_PRODUCT_GROUPS[key].filter((term) => containsTerm(lower, term));
      const weakCount = matches.filter((term) => WEAK_PRODUCT_TERMS.has(term)).length;
      return {
        category: key,
        matches,
        qualifies: matches.length > weakCount || weakCount >= 2
      };
    })
    .filter((item) => item.qualifies);
  if (!categoryMatches.length) return null;

  const directRequest = /\b(?:i(?:'m| am)?\s+(?:looking for|looking to buy|looking to get|want to buy|need|trying to find|searching for)|where can i\s+(?:buy|get|find|shop)|where do i\s+(?:buy|get|find)|does anyone\s+(?:know|sell|recommend|have)|can anyone recommend|can someone recommend|anyone know where|anyone selling|who sells|please recommend|help me find|need a new pair|where are you buying|where is everyone buying)\b/i.test(text) ||
    /^\s*(?:looking for|anyone know|does anyone know|where can i buy|need help finding)\b/i.test(title);
  const recommendationSignal = /\b(?:recommend|recommendation|recommendations|suggestions|which store|what store|what brand|where do you shop|any good stores|good place to buy|does anyone know a good)\b/i.test(text);
  const unmetNeedSignal = /\b(?:can't find|cannot find|hard to find|struggling to find|wish there was|wish i could find|need help finding|need a place to|trying to find|searching for|in search of)\b/i.test(text);
  // Only retain pages that contain an explicit first-person shopping request,
  // a request for a seller/store recommendation, or a clear unmet product need.
  if (!matched.length && !directRequest && !recommendationSignal && !unmetNeedSignal) return null;

  const phrase = matched[0] || (directRequest ? "direct shopping request" : recommendationSignal ? "store recommendation" : "product need");
  let signalType = "product_demand";
  let score = 55;
  if (directRequest) {
    signalType = "direct_buying_request";
    score = 78;
  } else if (recommendationSignal) {
    signalType = "store_recommendation";
    score = 68;
  } else if (unmetNeedSignal) {
    signalType = "unmet_product_need";
    score = 62;
  }

  const matchedProductTerms = [...new Set(categoryMatches.flatMap((item) => item.matches))];
  const selectedCategory = category === "all"
    ? categoryMatches.sort((a, b) => b.matches.length - a.matches.length)[0].category
    : category;
  score = Math.min(95, score + (matchedProductTerms.length > 1 ? 8 : 0) + (result.page_age ? 4 : 0));

  return {
    score,
    phrase,
    reasons: [
      "Demand signal: " + signalType.replaceAll("_", " "),
      "Matched wording: “" + phrase + "”",
      "Fashion interests: " + matchedProductTerms.slice(0, 5).join(", "),
      ...(result.page_age ? ["Search index reports freshness: " + result.page_age] : [])
    ],
    category: selectedCategory
  };
}

function canonicalLeadUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|igshid$|mc_cid$|mc_eid$|ref$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

function leadPlatform(hostname) {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  if (host === "facebook.com" || host.endsWith(".facebook.com")) return "facebook";
  if (host === "instagram.com" || host.endsWith(".instagram.com")) return "instagram";
  if (host === "reddit.com" || host.endsWith(".reddit.com")) return "reddit";
  return "web";
}

async function tavilyWebSearch(query, options) {
  const countryNames = {
    US: "united states",
    CA: "canada",
    GB: "united kingdom",
    AU: "australia",
    NG: "nigeria"
  };
  const timeRanges = { pd: "day", pw: "week", pm: "month", py: "year" };
  const body = {
    query,
    search_depth: "basic",
    topic: "general",
    max_results: 20,
    include_answer: false,
    include_raw_content: false,
    include_images: false,
    include_published_date: true,
    safe_search: true,
    language: "en",
    filter_by_language: false
  };
  if (options.country && options.country !== "ALL" && countryNames[options.country]) {
    body.country = countryNames[options.country];
  }
  if (options.freshness && timeRanges[options.freshness]) {
    body.time_range = timeRanges[options.freshness];
  }
  if (Array.isArray(options.includeDomains) && options.includeDomains.length) {
    body.include_domains = options.includeDomains;
    body.include_domains_mode = "restrict";
  }

  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.TAVILY_API_KEY
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
    redirect: "error"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    let message = "Tavily public web search is temporarily unavailable.";
    if (response.status === 401 || response.status === 403) {
      message = "Tavily rejected the server key. Check the TAVILY_API_KEY repository secret.";
    } else if (response.status === 400 || response.status === 422) {
      message = "Tavily rejected the search settings (HTTP " + response.status + "). The request filters need attention.";
    } else if (response.status === 429) {
      message = "Tavily rate limit reached. Pause before trying again.";
    } else if (response.status === 432 || response.status === 434) {
      message = "Tavily reports that this account's current usage allowance or free-tier capacity has been reached. Check the free-plan usage page before trying again.";
    } else if (response.status === 433) {
      message = "Tavily's free-tier live search is temporarily at capacity. Try again later.";
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return (Array.isArray(payload.results) ? payload.results : []).map((item) => ({
    title: item.title || "",
    url: item.url || "",
    description: item.content || "",
    page_age: item.published_date || null,
    search_score: Number(item.score || 0)
  }));
}

async function handlePublicLeadsList(request, url) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);
  if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);

  try {
    const status = url.searchParams.get("status");
    const validStatus = status && PUBLIC_LEAD_STATUSES.has(status) ? status : null;
    const archived = url.searchParams.get("archived") === "true";
    const values = [userId];
    const where = ["owner_id = $1", archived ? "archived_at IS NOT NULL" : "archived_at IS NULL"];
    if (validStatus) {
      values.push(validStatus);
      where.push("status = $" + values.length);
    }
    values.push(Math.min(150, Math.max(1, Number(url.searchParams.get("limit") || 100) || 100)));
    const [leads, totals, platforms, categories] = await Promise.all([
      pool.query(
        "SELECT id, title, source_url, canonical_url, snippet, source_domain, source_platform, country_code, market, intent_phrase, product_category, intent_score, intent_reasons, status, notes, archived_at, discovered_at, published_at, last_seen_at " +
        "FROM public_leads WHERE " + where.join(" AND ") + " ORDER BY intent_score DESC, discovered_at DESC LIMIT $" + values.length,
        values
      ),
      pool.query(
        "SELECT count(*)::int AS total, count(*) FILTER (WHERE intent_score >= 70)::int AS high_intent, " +
        "count(*) FILTER (WHERE status = 'qualified')::int AS qualified, " +
        "count(*) FILTER (WHERE status IN ('contacted','responded','converted'))::int AS in_progress, " +
        "count(*) FILTER (WHERE status = 'converted')::int AS converted " +
        "FROM public_leads WHERE owner_id = $1",
        [userId]
      ),
      pool.query(
        "SELECT source_platform, count(*)::int AS total FROM public_leads WHERE owner_id = $1 AND status <> 'dismissed' GROUP BY source_platform ORDER BY total DESC LIMIT 5",
        [userId]
      ),
      pool.query(
        "SELECT product_category, count(*)::int AS total FROM public_leads WHERE owner_id = $1 AND status <> 'dismissed' GROUP BY product_category ORDER BY total DESC LIMIT 5",
        [userId]
      )
    ]);
    return json(request, {
      ok: true,
      providerConfigured: Boolean(process.env.TAVILY_API_KEY),
      leads: leads.rows,
      stats: { ...totals.rows[0], platforms: platforms.rows, categories: categories.rows }
    });
  } catch (error) {
    console.error("Public lead list failed", { message: error?.message || "Unknown database error" });
    return json(request, { error: "Could not load the lead discovery workspace." }, 500);
  }
}

async function handlePublicLeadUpdate(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);
  if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = String(body?.id || "");
  const status = body?.status == null ? null : String(body.status);
  const notes = body?.notes == null ? null : String(body.notes).trim().slice(0, 1500);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return json(request, { error: "A valid lead ID is required." }, 400);
  }
  if (status && !PUBLIC_LEAD_STATUSES.has(status)) {
    return json(request, { error: "That lead status is not supported." }, 400);
  }
  if (!status && notes === null && typeof body?.archived !== "boolean") return json(request, { error: "There is nothing to update." }, 400);

  try {
    const result = await pool.query(
      "UPDATE public_leads SET status = COALESCE($1, status), notes = COALESCE($2, notes), " +
      "archived_at = CASE WHEN $3::boolean IS NULL THEN archived_at WHEN $3::boolean THEN COALESCE(archived_at, now()) ELSE NULL END, " +
      "updated_at = now() WHERE id = $4 AND owner_id = $5 RETURNING id, status, notes, archived_at",
      [status, notes, typeof body?.archived === "boolean" ? body.archived : null, id, userId]
    );
    if (!result.rowCount) return json(request, { error: "Lead not found." }, 404);
    return json(request, { ok: true, lead: result.rows[0] });
  } catch (error) {
    console.error("Public lead update failed", { message: error?.message || "Unknown database error" });
    return json(request, { error: "Could not update this lead." }, 500);
  }
}

async function handlePublicLeadDiscover(request) {
  const userId = await authenticate(request);
  if (!userId) return json(request, { error: "Unauthorized" }, 401);
  if (!(await requireOwner(userId))) return json(request, { error: "Forbidden" }, 403);
  if (!process.env.TAVILY_API_KEY) {
    return json(request, {
      error: "Public web search is not connected yet. Add TAVILY_API_KEY to the production API secrets, then run discovery again.",
      code: "SEARCH_PROVIDER_NOT_CONFIGURED"
    }, 503);
  }

  const body = await request.json().catch(() => ({}));
  const country = ["US", "CA", "GB", "AU", "NG", "ALL"].includes(String(body?.country || "ALL").toUpperCase())
    ? String(body?.country || "ALL").toUpperCase()
    : "US";
  const category = ["all", "clothing", "bags", "shoes", "jewelry", "fabrics"].includes(body?.category) ? body.category : "all";
  const platform = ["all", "facebook", "instagram", "reddit", "web"].includes(body?.platform) ? body.platform : "all";
  const freshness = ["pd", "pw", "pm", "py"].includes(body?.freshness) ? body.freshness : "pw";
  const platformDomains = {
    facebook: ["facebook.com"],
    instagram: ["instagram.com"],
    reddit: ["reddit.com"],
    web: []
  };
  const categoryTerms = {
    clothing: "clothing, clothes, outfits, dresses, abayas, shirts, jeans and fashion wear",
    bags: "bags, handbags, purses, totes, crossbody bags and wallets",
    shoes: "shoes, footwear, sneakers, heels, sandals, boots and flats",
    jewelry: "jewelry, jewellery, chains, necklaces, bracelets, earrings, rings and fashion accessories",
    fabrics: "fashion fabrics, clothing materials, textiles, Ankara, lace, chiffon, cotton, satin and silk"
  };
  const marketNames = {
    US: "the United States",
    CA: "Canada",
    GB: "the United Kingdom",
    AU: "Australia",
    NG: "Nigeria",
    ALL: "around the world"
  };
  const marketPhrase = marketNames[country] || "around the world";
  const discoveryCategories = category === "all"
    ? Object.keys(categoryTerms)
    : [category];
  const marketSearchNames = {
    US: "United States", CA: "Canada", GB: "United Kingdom",
    AU: "Australia", NG: "Nigeria", ALL: "any country"
  };
  // Do not inject the literal phrase "any country" into worldwide searches.
  const marketSearchPhrase = country === "ALL" ? "" : (marketSearchNames[country] || "");
  const focusedQueries = {
    clothing: '("looking for clothes" OR "looking to buy clothes" OR "where can I buy clothes" OR "where to buy outfits" OR "anyone selling dresses" OR "need a dress for" OR "recommend a clothing store" OR "where do you shop for clothes")',
    bags: '("looking for a handbag" OR "looking to buy a bag" OR "where can I buy a bag" OR "anyone selling handbags" OR "need a new handbag" OR "recommend a bag store")',
    shoes: '("looking for shoes" OR "looking to buy shoes" OR "where can I buy shoes" OR "anyone selling sneakers" OR "need new shoes" OR "recommend a shoe store")',
    jewelry: '("looking for jewelry" OR "looking for jewellery" OR "where can I buy jewellery" OR "anyone selling necklaces" OR "need a necklace" OR "recommend an accessories store")',
    fabrics: '("looking for fabric" OR "where can I buy Ankara" OR "anyone selling lace fabric" OR "need fabric for" OR "recommend a fabric store")'
  };
  const queries = discoveryCategories.map((searchCategory) => ({
    platform,
    category: searchCategory,
    domains: platform === "all" ? [] : platformDomains[platform],
    query: focusedQueries[searchCategory] +
      (marketSearchPhrase ? " " + marketSearchPhrase : "") +
      " public post customer asking for recommendations shopping request fashion buyer"
  }));
  const run = await pool.query(
    "INSERT INTO lead_search_runs (owner_id, provider, run_status, filters, query_count, started_at) " +
    "VALUES ($1, 'tavily', 'running', $2::jsonb, $3, now()) RETURNING id",
    [userId, JSON.stringify({ country, category, platform, freshness }), queries.length]
  );
  const runId = run.rows[0].id;

  try {
    const settled = await Promise.allSettled(queries.map(async (item) => ({
      ...item,
      results: await tavilyWebSearch(item.query, { country, freshness, includeDomains: item.domains })
    })));
    const groups = settled.filter((entry) => entry.status === "fulfilled").map((entry) => entry.value);
    const failedSearches = settled.filter((entry) => entry.status === "rejected");
    // If every search failed, keep the existing failure handling and message.
    if (!groups.length) throw failedSearches[0].reason;
    const partialNote = failedSearches.length
      ? (failedSearches.length + " of " + queries.length + " searches failed: " +
        String(failedSearches[0].reason?.message || "search failed")).slice(0, 500)
      : null;
    const seen = new Set();
    let resultsSeen = 0;
    let saved = 0;
    let duplicates = 0;
    const candidates = [];

    for (const group of groups) {
      for (const result of group.results) {
        resultsSeen += 1;
        const canonicalUrl = canonicalLeadUrl(result.url);
        if (!canonicalUrl || seen.has(canonicalUrl)) continue;
        seen.add(canonicalUrl);
        const intent = leadIntentFor(result, group.category);
        if (!intent) continue;

        let parsed;
        try { parsed = new URL(canonicalUrl); } catch { continue; }
        const domain = parsed.hostname.toLowerCase().replace(/^www\./, "");
        if (!domain || domain.length > 253) continue;
        const detectedPlatform = leadPlatform(domain);
        candidates.push({
          title: String(result.title || "Public buying-interest discussion").slice(0, 500),
          sourceUrl: String(result.url).slice(0, 2000),
          canonicalUrl,
          snippet: String(result.description || "").slice(0, 1500),
          domain,
          sourcePlatform: detectedPlatform === "web" ? (group.platform === "all" ? "web" : group.platform) : detectedPlatform,
          country,
          market: country === "ALL" ? "Worldwide" : ({ US: "United States", CA: "Canada", GB: "United Kingdom", AU: "Australia", NG: "Nigeria" }[country] || country),
          intent,
          searchQuery: group.query,
          pageAge: result.page_age || null
        });
      }
    }

    for (const lead of candidates) {
      const inserted = await pool.query(
        "INSERT INTO public_leads (owner_id, title, source_url, canonical_url, snippet, source_domain, source_platform, country_code, market, intent_phrase, product_category, intent_score, intent_reasons, status, search_query, search_run_id, published_at, discovered_at, last_seen_at) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,'unverified',$14,$15,$16,now(),now()) " +
        "ON CONFLICT (owner_id, canonical_url) DO UPDATE SET last_seen_at = now(), title = EXCLUDED.title, snippet = EXCLUDED.snippet, updated_at = now() " +
        "RETURNING (xmax = 0) AS is_new",
        [
          userId, lead.title, lead.sourceUrl, lead.canonicalUrl, lead.snippet, lead.domain,
          lead.sourcePlatform, lead.country, lead.market, lead.intent.phrase, lead.intent.category,
          lead.intent.score, JSON.stringify(lead.intent.reasons), lead.searchQuery, runId,
          lead.pageAge && !Number.isNaN(Date.parse(lead.pageAge)) ? new Date(lead.pageAge).toISOString() : null
        ]
      );
      if (inserted.rows[0]?.is_new) saved += 1;
      else duplicates += 1;
    }

    await pool.query(
      "UPDATE lead_search_runs SET run_status = 'completed', results_seen = $1, leads_added = $2, error_message = $4, finished_at = now() WHERE id = $3",
      [resultsSeen, saved, runId, partialNote]
    );
    await pool.query(
      "INSERT INTO activity_logs (actor_id, action, entity_type, entity_id, summary, metadata) " +
      "VALUES ($1, 'public_lead_discovery', 'lead_search_run', $2, $3, $4::jsonb)",
      [userId, runId, "Public web discovery completed: " + saved + " new leads", JSON.stringify({ resultsSeen, saved, duplicates, country, category, platform })]
    );

    return json(request, {
      ok: true, provider: "tavily", queriesRun: queries.length, searchesFailed: failedSearches.length, resultsSeen,
      candidatesFound: candidates.length, leadsAdded: saved, duplicates,
      message: saved
        ? saved + " new buying-interest prospects were saved for manual review."
        : resultsSeen
          ? "Tavily returned " + resultsSeen + " public pages, but none clearly matched both a relevant product and buying-interest wording. Try a wider date range or a specific product category."
          : "Tavily returned no indexed pages for that combination. Try All sources or a wider date range."
    });
  } catch (error) {
    await pool.query(
      "UPDATE lead_search_runs SET run_status = 'failed', error_message = $1, finished_at = now() WHERE id = $2",
      [(String(error?.message || "Search failed") + (error?.status ? " (HTTP " + error.status + ")" : "")).slice(0, 500), runId]
    ).catch(() => {});
    console.error("Public lead discovery failed", { message: error?.message || "Unknown search error", status: error?.status || null });
    return json(request, { error: error?.message || "Public web discovery failed." }, error?.status === 429 ? 429 : 502);
  }
}



async function handleCampaignList(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;
  try {
    const result = await pool.query(
      "SELECT c.id, c.name, c.objective, c.status, c.budget_amount::text AS budget_amount, " +
      "c.budget_currency, c.starts_at, c.ends_at, c.metadata, c.created_at, c.updated_at, " +
      "COALESCE(events.page_views, 0)::int AS page_views, " +
      "COALESCE(events.product_views, 0)::int AS product_views, " +
      "COALESCE(events.add_to_cart, 0)::int AS add_to_cart, " +
      "COALESCE(events.checkout_starts, 0)::int AS checkout_starts, " +
      "COALESCE(attributed_orders.order_count, 0)::int AS attributed_orders, " +
      "COALESCE(attributed_orders.paid_orders, 0)::int AS paid_orders, " +
      "COALESCE(attributed_orders.paid_revenue, '0.00') AS paid_revenue, " +
      "COALESCE(attributed_orders.pending_orders, 0)::int AS pending_orders, " +
      "attributed_orders.currency AS attributed_currency " +
      "FROM campaigns c LEFT JOIN LATERAL (" +
      " SELECT count(*) FILTER (WHERE event_name = 'page_view') AS page_views, " +
      " count(*) FILTER (WHERE event_name = 'product_view') AS product_views, " +
      " count(*) FILTER (WHERE event_name = 'add_to_cart') AS add_to_cart, " +
      " count(*) FILTER (WHERE event_name = 'checkout_start') AS checkout_starts " +
      " FROM website_events WHERE campaign = c.metadata->>'utm_campaign' " +
      " AND occurred_at >= now() - interval '90 days' " +
      ") events ON true LEFT JOIN LATERAL (" +
      " SELECT count(*)::int AS order_count, " +
      " count(*) FILTER (WHERE payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded'))::int AS paid_orders, " +
      " count(*) FILTER (WHERE payment_status NOT IN ('paid', 'refunded', 'failed') AND order_status NOT IN ('cancelled', 'refunded'))::int AS pending_orders, " +
      " coalesce(sum(total) FILTER (WHERE payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded')), 0)::numeric(14,2)::text AS paid_revenue, " +
      " max(currency) AS currency " +
      " FROM orders WHERE source = 'supabase' " +
      " AND metadata->>'utm_campaign' = c.metadata->>'utm_campaign' " +
      ") attributed_orders ON true " +
      "ORDER BY c.updated_at DESC, c.created_at DESC LIMIT 100"
    );
    const totals = await pool.query(
      "SELECT count(*)::int AS total, " +
      "count(*) FILTER (WHERE status = 'draft')::int AS drafts, " +
      "count(*) FILTER (WHERE status = 'pending_approval')::int AS pending_approval, " +
      "count(*) FILTER (WHERE status IN ('approved', 'scheduled', 'active', 'paused'))::int AS approved_or_running " +
      "FROM campaigns"
    );
    return json(request, {
      ok: true,
      campaigns: result.rows,
      totals: totals.rows[0] || { total: 0, drafts: 0, pending_approval: 0, approved_or_running: 0 },
      reportingWindowDays: 90,
      reportingNote: "Website activity counts include only events carrying the campaign's UTM tag. Paid orders and revenue are attributed when the connected Supabase order sync supplies the same UTM campaign tag and reports a confirmed paid status. Historical orders without campaign tags are not retroactively attributed; this is not Meta ad-spend reporting."
    });
  } catch (error) {
    console.error("Campaign list failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "Campaign plans could not be loaded." }, 500);
  }
}

async function handleCampaignCreate(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 10000) return json(request, { error: "Campaign details are too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid campaign details." }, 400);
  }

  const name = safeEngagementText(body?.name, 120);
  const channel = safeEngagementText(body?.channel, 30)?.toLowerCase();
  const objective = safeEngagementText(body?.objective, 180);
  const audience = safeEngagementText(body?.audience, 700);
  const offer = safeEngagementText(body?.offer, 1200);
  const landingPage = safeEngagementText(body?.landing_page_url, 500);
  const allowedChannels = new Set(["instagram", "facebook", "whatsapp", "email", "website", "other"]);
  if (!name) return json(request, { error: "Enter a campaign name." }, 400);
  if (!allowedChannels.has(channel)) return json(request, { error: "Choose a supported campaign channel." }, 400);
  if (!objective) return json(request, { error: "Choose a campaign objective." }, 400);
  if (!landingPage) return json(request, { error: "Enter the EMB SPARKLY landing-page URL." }, 400);

  let landingUrl;
  try {
    landingUrl = new URL(landingPage);
    if (!["embsparkly.com", "www.embsparkly.com"].includes(landingUrl.hostname.toLowerCase()) || landingUrl.protocol !== "https:") {
      return json(request, { error: "Campaign tracking links must use the secure embsparkly.com website." }, 400);
    }
  } catch {
    return json(request, { error: "Enter a valid HTTPS landing-page URL." }, 400);
  }

  const rawBudget = body?.budget_amount;
  const budget = rawBudget === null || rawBudget === undefined || rawBudget === "" ? null : Number(rawBudget);
  if (budget !== null && (!Number.isFinite(budget) || budget < 0 || budget > 100000000)) {
    return json(request, { error: "Enter a valid non-negative campaign budget." }, 400);
  }
  const currency = String(body?.budget_currency || "USD").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return json(request, { error: "Enter a valid three-letter budget currency." }, 400);

  const parseDate = (value) => {
    if (!value) return null;
    const parsed = new Date(String(value) + "T00:00:00.000Z");
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : false;
  };
  const startsAt = parseDate(body?.starts_at);
  const endsAt = parseDate(body?.ends_at);
  if (startsAt === false || endsAt === false) return json(request, { error: "Enter valid campaign dates." }, 400);
  if (startsAt && endsAt && new Date(endsAt) < new Date(startsAt)) {
    return json(request, { error: "The campaign end date must be on or after its start date." }, 400);
  }

  const campaignSlug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "campaign";
  const utmCampaign = campaignSlug + "-" + randomBytes(4).toString("hex");
  const utmMedium = channel === "email" ? "email"
    : channel === "whatsapp" ? "messaging"
      : channel === "website" ? "owned"
        : channel === "other" ? "referral" : "organic-social";
  landingUrl.searchParams.set("utm_source", channel);
  landingUrl.searchParams.set("utm_medium", utmMedium);
  landingUrl.searchParams.set("utm_campaign", utmCampaign);

  const metadata = {
    channel, audience, offer, landing_page_url: landingPage,
    utm_source: channel, utm_medium: utmMedium, utm_campaign: utmCampaign,
    tracking_url: landingUrl.toString(), tracking_mode: "website_events_only",
    created_by: auth.userId
  };
  try {
    const result = await pool.query(
      "INSERT INTO campaigns (name, objective, status, budget_amount, budget_currency, starts_at, ends_at, metadata) " +
      "VALUES ($1, $2, 'draft', $3, $4, $5, $6, $7::jsonb) " +
      "RETURNING id, name, objective, status, budget_amount::text AS budget_amount, budget_currency, starts_at, ends_at, metadata, created_at, updated_at",
      [name, objective, budget, currency, startsAt, endsAt, JSON.stringify(metadata)]
    );
    return json(request, { ok: true, campaign: result.rows[0] }, 201);
  } catch (error) {
    console.error("Campaign creation failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The campaign draft could not be saved." }, 500);
  }
}

async function handleCampaignStatusUpdate(request, campaignId) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(campaignId || "")) {
    return json(request, { error: "Invalid campaign identifier." }, 400);
  }
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 1200) return json(request, { error: "Campaign update is too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid campaign update." }, 400);
  }

  const nextStatus = safeEngagementText(body?.status, 30)?.toLowerCase();
  const transitions = {
    draft: ["pending_approval"],
    pending_approval: ["approved", "rejected"],
    approved: ["scheduled", "active", "paused", "completed"],
    scheduled: ["active", "paused", "completed"],
    active: ["paused", "completed"],
    paused: ["active", "completed"],
    rejected: [],
    completed: []
  };
  try {
    const existing = await pool.query("SELECT id, status FROM campaigns WHERE id = $1 LIMIT 1", [campaignId]);
    const campaign = existing.rows[0];
    if (!campaign) return json(request, { error: "Campaign not found." }, 404);
    if (!transitions[campaign.status]?.includes(nextStatus)) {
      return json(request, { error: "That campaign status change is not allowed.", currentStatus: campaign.status, requestedStatus: nextStatus }, 409);
    }
    const updated = await pool.query(
      "UPDATE campaigns SET status = $1, updated_at = now(), metadata = metadata || $2::jsonb WHERE id = $3 " +
      "RETURNING id, name, objective, status, budget_amount::text AS budget_amount, budget_currency, starts_at, ends_at, metadata, created_at, updated_at",
      [nextStatus, JSON.stringify({ status_updated_at: new Date().toISOString(), status_updated_by: auth.userId }), campaignId]
    );
    return json(request, { ok: true, campaign: updated.rows[0] });
  } catch (error) {
    console.error("Campaign status update failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The campaign status could not be updated." }, 500);
  }
}



async function handleRetentionDrafts(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;
  if (request.method === "GET") {
    try {
      const result = await pool.query(
        "SELECT id, title, description, proposed_payload, status, requested_by, reviewed_by, reviewed_at, created_at FROM approval_requests WHERE action_type = 'customer_sms' ORDER BY created_at DESC LIMIT 100"
      );
      return json(request, { ok: true, drafts: result.rows });
    } catch (error) {
      console.error("Customer retention list failed", { code: error?.code || "UNKNOWN" });
      return json(request, { error: "Saved customer messages could not be loaded." }, 500);
    }
  }
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 8000) return json(request, { error: "Request is too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid customer message draft" }, 400);
  }
  const campaign = safeEngagementText(body?.campaign, 100);
  const message = safeEngagementText(body?.message, 480);
  const purpose = safeEngagementText(body?.purpose, 32);
  const audience = safeEngagementText(body?.audience, 32);
  if (!campaign || !message || !["seasonal","comeback","new_arrivals","birthday","custom"].includes(purpose) ||
      !["all_consented","returning","inactive","recent","birthday"].includes(audience)) {
    return json(request, { error: "Provide a campaign name, message, valid purpose and audience." }, 400);
  }
  try {
    const result = await pool.query(
      "INSERT INTO approval_requests (action_type, title, description, proposed_payload, status, requested_by) VALUES ('customer_sms', $1, $2, $3::jsonb, 'pending', $4) RETURNING id, title, description, proposed_payload, status, requested_by, created_at",
      [campaign, "SMS draft for " + audience.replaceAll("_", " ") + ". Saved for owner review; no message has been sent.", JSON.stringify({ campaign, message, purpose, audience, channel: "sms", execution_mode: "manual_only" }), auth.userId]
    );
    return json(request, { ok: true, draft: result.rows[0], note: "Saved for review. No SMS has been sent." }, 201);
  } catch (error) {
    console.error("Customer retention draft save failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The customer message draft could not be saved." }, 500);
  }
}

async function handleRetentionApproval(request) {
  const auth = await getEngagementOwner(request);
  if (auth.error) return auth.error;
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return json(request, { error: "Request is too large" }, 413);
    body = JSON.parse(raw);
  } catch {
    return json(request, { error: "Invalid approval request" }, 400);
  }
  const approvalId = safeEngagementText(body?.approval_id, 50);
  const decision = safeEngagementText(body?.decision, 12)?.toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(approvalId || "") ||
      !["approve","reject"].includes(decision)) return json(request, { error: "A valid draft and approval decision are required." }, 400);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "UPDATE approval_requests SET status = $1, reviewed_by = $2, reviewed_at = now() WHERE id = $3 AND action_type = 'customer_sms' AND status = 'pending' RETURNING id, status, reviewed_by, reviewed_at",
      [decision === "approve" ? "approved" : "rejected", auth.userId, approvalId]
    );
    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return json(request, { error: "This draft is no longer awaiting review." }, 409);
    }
    await client.query(
      "INSERT INTO activity_logs (actor_id, action, entity_type, entity_id, summary, metadata) VALUES ($1, $2, 'customer_sms', $3, $4, $5::jsonb)",
      [auth.userId, "customer_sms_" + decision, approvalId, "SMS draft " + decision + "d. No SMS was sent.", JSON.stringify({ status: result.rows[0].status })]
    );
    await client.query("COMMIT");
    return json(request, { ok: true, approval: result.rows[0], note: "Review recorded. Sending remains disabled." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Customer retention approval failed", { code: error?.code || "UNKNOWN" });
    return json(request, { error: "The review decision could not be saved." }, 500);
  } finally {
    client.release();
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

    if (url.pathname === "/api/leads" && request.method === "GET") {
      return handlePublicLeadsList(request, url);
    }

    if (url.pathname === "/api/leads/discover" && request.method === "POST") {
      return handlePublicLeadDiscover(request);
    }

    if (url.pathname === "/api/leads/update" && request.method === "POST") {
      return handlePublicLeadUpdate(request);
    }

    if (url.pathname === "/api/customer-retention/drafts" && ["GET", "POST"].includes(request.method)) return handleRetentionDrafts(request);
    if (url.pathname === "/api/approvals/customer-sms" && request.method === "POST") return handleRetentionApproval(request);

    if (url.pathname === "/api/customer-engagement" && request.method === "GET") {
      return handleCustomerEngagementList(request);
    }

    if (url.pathname === "/api/customer-engagement/conversations" && request.method === "POST") {
      return handleCustomerConversationCreate(request);
    }

    if (url.pathname === "/api/ai/insights/generate" && request.method === "POST") {
      return handleGrowthInsightsGenerate(request);
    }

    if (url.pathname === "/api/customer-engagement/drafts" && request.method === "POST") {
      return handleCustomerReplyDraft(request);
    }

    if (url.pathname === "/api/approvals/customer-reply" && request.method === "POST") {
      return handleCustomerReplyApproval(request);
    }

    if (request.method === "POST" && url.pathname === "/api/integrations/supabase/orders") {
      return handleSupabaseOrderSync(request);
    }

    if (request.method === "POST" && url.pathname === "/api/storefront/events") {
      return handlePublicStorefrontEvent(request);
    }

    if (request.method === "GET" && url.pathname === "/api/campaigns") {
      return handleCampaignList(request);
    }

    if (request.method === "POST" && url.pathname === "/api/campaigns") {
      return handleCampaignCreate(request);
    }

    const campaignStatusMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})$/i);
    if (request.method === "PATCH" && campaignStatusMatch) {
      return handleCampaignStatusUpdate(request, campaignStatusMatch[1]);
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json(request, { ok: true, service: "emb-sparkly-growth-api" });
    }

    if (request.method === "GET" && url.pathname === "/meta/oauth/callback") {
      return handleMetaOAuthCallback(request, url);
    }

    if (request.method === "GET" && url.pathname === "/google/oauth/callback") {
      return handleGoogleOAuthCallback(request, url);
    }

    if (request.method === "POST" && url.pathname === "/meta/oauth/start") {
      return handleMetaOAuthStart(request);
    }

    if (request.method === "POST" && url.pathname === "/google/oauth/start") {
      return handleGoogleOAuthStart(request);
    }

    if (request.method === "POST" && url.pathname === "/api/google-search-console/sync") {
      return handleGoogleSearchSync(request);
    }

    if (request.method === "POST" && url.pathname === "/api/meta/sync") {
      return handleMetaInsightsSync(request);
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
        connections,
        socialMetrics,
        searchQueries,
        websiteActivity
      ] = await Promise.all([
        pool.query(
          "SELECT count(*)::int AS total FROM website_events e WHERE event_name = 'page_view' AND occurred_at >= now() - ($1 * interval '1 day') " +
          "AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.metadata->>'utm_campaign' = e.campaign AND lower(c.name) LIKE '%test%')",
          [days]
        ),
        pool.query(
          "SELECT count(*)::int AS total FROM orders WHERE coalesce(ordered_at, created_at) >= now() - ($1 * interval '1 day') AND payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded')",
          [days]
        ),
        pool.query(
          "SELECT currency, coalesce(sum(total), 0)::numeric(14,2)::text AS total FROM orders WHERE coalesce(ordered_at, created_at) >= now() - ($1 * interval '1 day') AND payment_status = 'paid' AND order_status NOT IN ('cancelled', 'refunded') GROUP BY currency ORDER BY currency",
          [days]
        ),
        pool.query(
          "SELECT coalesce(sum(clicks), 0)::int AS clicks, coalesce(sum(impressions), 0)::int AS impressions FROM search_metrics " +
          "WHERE metric_date >= (current_date - ($1::integer * INTERVAL '1 day'))::date " +
          "AND query_text = '__all_queries__' AND page_url = '__all_pages__' AND country_code = 'ALL' AND device = 'ALL'",
          [days]
        ),
        pool.query(
          "SELECT id, title, snippet AS description, CASE WHEN intent_score >= 70 THEN 'high' WHEN intent_score >= 45 THEN 'medium' ELSE 'low' END AS priority, status, discovered_at FROM public_leads WHERE owner_id = $1 AND status NOT IN ('dismissed', 'not_relevant') ORDER BY intent_score DESC, discovered_at DESC LIMIT 5",
          [userId]
        ),
        pool.query(
          "SELECT id, insight_type, title, summary, recommendation, confidence, status, generated_at FROM ai_insights WHERE status NOT IN ('dismissed', 'archived') ORDER BY generated_at DESC LIMIT 5"
        ),
        pool.query(
          "SELECT count(*)::int AS total FROM approval_requests WHERE status = 'pending'"
        ),
        pool.query(
          "SELECT provider, account_label, status, last_synced_at, last_error FROM connected_accounts ORDER BY created_at DESC LIMIT 10"
        ),
        pool.query(
          "SELECT sm.platform, sm.metric_name, sm.metric_value::text AS metric_value, to_char(sm.metric_date, 'YYYY-MM-DD') AS metric_date, sm.period, sm.imported_at " +
          "FROM social_metrics sm JOIN connected_accounts ca ON ca.id = sm.connected_account_id " +
          "WHERE ca.provider = 'meta' AND ca.status = 'connected' AND sm.metric_date >= current_date - ($1 * interval '1 day') " +
          "ORDER BY sm.metric_date DESC, sm.platform, sm.metric_name",
          [days]
        ),
        pool.query(
          "SELECT query_text, coalesce(sum(clicks), 0)::int AS clicks, coalesce(sum(impressions), 0)::int AS impressions, " +
          "CASE WHEN sum(impressions) > 0 THEN sum(clicks)::numeric / sum(impressions) ELSE 0 END AS ctr, " +
          "CASE WHEN sum(impressions) > 0 THEN sum(average_position * impressions) / sum(impressions) ELSE NULL END AS average_position " +
          "FROM search_metrics WHERE metric_date >= current_date - ($1 * interval '1 day') " +
          "AND query_text <> '__all_queries__' AND page_url = '__all_pages__' AND country_code = 'ALL' AND device = 'ALL' " +
          "GROUP BY query_text ORDER BY clicks DESC, impressions DESC LIMIT 50",
          [days]
        ),
        pool.query(
          "SELECT event_name, count(*)::int AS events, max(occurred_at)::text AS latest_event " +
          "FROM website_events e WHERE occurred_at >= now() - ($1 * interval '1 day') " +
          "AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.metadata->>'utm_campaign' = e.campaign AND lower(c.name) LIKE '%test%') " +
          "GROUP BY event_name ORDER BY event_name",
          [days]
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
        socialInsights: socialMetrics.rows,
        searchQueries: searchQueries.rows,
        websiteActivity: websiteActivity.rows,
        dataStatus: "database"
      });
    } catch (error) {
      console.error("Growth overview request failed", error);
      return json(request, { error: "Could not load business overview" }, 500);
    }
  }
};
