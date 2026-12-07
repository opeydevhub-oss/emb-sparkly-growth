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
  let tokenEndpointError = null;

  // Preferred public Neon/Better Auth client API. This calls the JWT plugin's
  // /token endpoint and returns { data: { token } }.
  try {
    const result = await auth.token();
    if (result?.error) {
      tokenEndpointError = result.error;
    } else {
      const token = result?.data?.token;
      if (isJwt(token)) return token;
      tokenEndpointError = new Error("The /token endpoint returned no JWT in data.token.");
    }
  } catch (error) {
    tokenEndpointError = error;
  }

  // Fallback: Neon Auth also sends a JWT in the set-auth-jwt response header
  // on /get-session. Force a network request so a cached session cannot hide it.
  let headerToken = null;
  try {
    const sessionResult = await auth.getSession({
      fetchOptions: {
        headers: { "X-Force-Fetch": "true" },
        onSuccess: (context) => {
          headerToken = context?.response?.headers?.get("set-auth-jwt") || null;
        }
      }
    });
    const sessionToken = headerToken ||
      sessionResult?.data?.session?.access_token ||
      sessionResult?.data?.session?.token;
    if (isJwt(sessionToken)) return sessionToken;
    if (sessionResult?.error) {
      throw new Error(sessionResult.error.message || "The forced session refresh failed.");
    }
    if (!sessionResult?.data?.session) {
      throw new Error("Neon Auth returned no session. The browser may not be sending its session cookie.");
    }
    throw new Error("Neon Auth returned a session but no JWT in its set-auth-jwt header or session data.");
  } catch (sessionError) {
    const tokenErrorMessage = tokenEndpointError?.message || String(tokenEndpointError || "unknown token endpoint error");
    const sessionErrorMessage = sessionError?.message || String(sessionError);
    throw new Error(
      "JWT endpoint: " + tokenErrorMessage + " | Session-header fallback: " + sessionErrorMessage
    );
  }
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
