import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Keep Neon's Managed Better Auth client for sign-in, session checks,
// JWT issuance and sign-out.
export const auth = createAuthClient(authUrl);

// A usable API token must be a JWT with an unexpired exp claim.
// Neon can provide it through the JWT plugin's /token endpoint or attach it
// to a freshly fetched session using the set-auth-jwt response header.
function isUsableJwt(value, safetyWindowMs = 60000) {
  if (typeof value !== "string" || value.split(".").length !== 3) return false;
  try {
    const part = value.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = part + "=".repeat((4 - part.length % 4) % 4);
    const payload = JSON.parse(window.atob(padded));
    const expiresAt = Number(payload.exp) * 1000;
    return Number.isFinite(expiresAt) && expiresAt > Date.now() + safetyWindowMs;
  } catch {
    return false;
  }
}

function timed(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

function describeAuthError(error) {
  if (!error) return "No token was returned.";
  return String(error.message || error.code || error.status || error).slice(0, 240);
}

export async function getJWTToken() {
  const failures = [];

  // Preferred documented Neon Managed Auth JWT API.
  try {
    const result = await timed(
      auth.token(),
      7000,
      "The Neon Auth token endpoint timed out after 7 seconds."
    );
    if (result?.error) throw result.error;
    const token = result?.data?.token;
    if (isUsableJwt(token)) return token;
    failures.push("The /token endpoint returned no JWT with a valid expiry.");
  } catch (error) {
    failures.push("/token: " + describeAuthError(error));
  }

  // Fallback: force a real session fetch. Neon's SDK injects the signed API
  // JWT into data.session.token when the response includes set-auth-jwt.
  try {
    const result = await timed(
      auth.getSession({ fetchOptions: { headers: { "X-Force-Fetch": "true" } } }),
      7000,
      "The fresh Neon Auth session request timed out after 7 seconds."
    );
    if (result?.error) throw result.error;
    const token = result?.data?.session?.token;
    if (isUsableJwt(token)) return token;
    failures.push("The fresh session contained no signed API JWT.");
  } catch (error) {
    failures.push("Fresh session: " + describeAuthError(error));
  }

  throw new Error("Neon Auth could not issue a usable API token. " + failures.join(" | "));
}

// Browser-native fallback for the saved session. This uses the same Better Auth
// endpoint as getSession(), with credentials explicit, so a stalled SDK request
// can be distinguished from a browser/network/cookie problem.
export async function fetchBrowserSession(timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(authUrl + "/get-session", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    const raw = await response.text();
    let payload = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new Error("Neon Auth returned an unreadable session response (HTTP " + response.status + ").");
      }
    }

    if (!response.ok) {
      throw new Error("The browser reached Neon Auth, but the session endpoint returned HTTP " + response.status + ".");
    }

    return {
      data: payload && typeof payload === "object"
        ? { session: payload.session || null, user: payload.user || payload.session?.user || null }
        : { session: null, user: null },
      status: response.status
    };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("The browser reached neither a completed response nor a session within " + Math.round(timeoutMs / 1000) + " seconds. Check access to the Neon Auth domain.");
    }
    if (error instanceof TypeError) {
      throw new Error("The browser could not read the Neon Auth session endpoint. This is usually a browser CORS, cookie, extension or network restriction.");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}
