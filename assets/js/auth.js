import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Use the public Better Auth client. A forced session refresh is important:
// the first getSession() may be served from cache and contain the opaque
// session identifier rather than the JWT supplied in the set-auth-jwt header.
export const auth = createAuthClient(authUrl);

function isJwt(value) {
  return typeof value === "string" && value.split(".").length === 3;
}

export async function getJWTToken() {
  // Force a real /get-session request so Neon Auth can attach the fresh
  // set-auth-jwt response header. The SDK copies that header into session.token.
  const sessionResult = await auth.getSession({
    fetchOptions: {
      headers: { "X-Force-Fetch": "true" }
    }
  });
  const sessionToken = sessionResult?.data?.session?.token;
  if (isJwt(sessionToken)) return sessionToken;

  // Fallback to Better Auth's documented JWT endpoint. This avoids relying
  // on a possibly cached session object when the header was not surfaced.
  const response = await fetch(authUrl + "/token", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" }
  });
  const raw = await response.text();
  let payload = {};
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error("Neon Auth returned an unreadable JWT response (HTTP " + response.status + ").");
    }
  }
  if (!response.ok) {
    throw new Error("Neon Auth could not issue an API JWT (HTTP " + response.status + ").");
  }
  const token = payload?.token;
  if (!isJwt(token)) {
    throw new Error("Neon Auth's token endpoint did not return a valid JWT. Check the JWT plugin configuration.");
  }
  return token;
}

// Browser-native fallback for restoring the saved session when the SDK stalls.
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
