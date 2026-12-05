import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Keep Neon's Managed Better Auth client for sign-in, session checks,
// JWT issuance and sign-out.
export const auth = createAuthClient(authUrl);

// Use Neon's documented SDK token method. Do not read an API JWT from
// getSession().session.access_token or call the Auth /token route manually.
export async function getJWTToken() {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(
      () => reject(new Error("Neon Auth did not issue an API token within 8 seconds.")),
      8000
    );
  });

  try {
    const result = await Promise.race([auth.token(), timeout]);
    if (result?.error) throw result.error;

    const token = result?.data?.token;
    if (typeof token !== "string" || token.split(".").length !== 3) {
      throw new Error("Neon Auth did not return a valid API token. Check the production JWT configuration.");
    }

    return token;
  } finally {
    window.clearTimeout(timer);
  }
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
