import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Keep Neon's Managed Better Auth client for sign-in, session checks and sign-out.
export const auth = createAuthClient(authUrl);

// The default Better Auth adapter's session object is not the API JWT.
// Fetch the documented /token endpoint directly, including the HttpOnly
// Neon Auth session cookie, instead of relying on the SDK token response cache.
export async function getJWTToken() {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(authUrl + "/token", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });

    const payload = await response.json().catch(() => ({}));

    if (response.status === 401 || response.status === 403) {
      throw new Error("Your saved sign-in session is no longer valid. Please sign in again.");
    }

    if (!response.ok) {
      throw new Error(payload.message || payload.error || "Neon Auth token request failed (" + response.status + ").");
    }

    const token = payload?.token;
    if (typeof token !== "string" || token.split(".").length !== 3) {
      throw new Error("Neon Auth did not return a valid API token. Check the JWT plugin on the production branch.");
    }

    return token;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Neon Auth did not respond to the token request within 8 seconds.");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}
