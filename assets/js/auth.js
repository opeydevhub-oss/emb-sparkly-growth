import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Use Neon's Managed Better Auth client. The session response already carries
// its short-lived JWT as session.access_token; reading it avoids a second token
// request and keeps the dashboard aligned with Neon's documented auth flow.
export const auth = createAuthClient(authUrl);

export async function getJWTToken() {
  const sessionResult = await auth.getSession();
  if (sessionResult.error) throw sessionResult.error;

  const sessionToken = sessionResult.data?.session?.access_token;
  if (typeof sessionToken === "string" && sessionToken.split(".").length === 3) {
    return sessionToken;
  }

  // Compatibility fallback for SDK versions that expose the token endpoint
  // separately. Never return an opaque session cookie as a bearer JWT.
  const tokenResult = await auth.token();
  if (tokenResult.error) throw tokenResult.error;
  const token = tokenResult.data?.token;

  return typeof token === "string" && token.split(".").length === 3
    ? token
    : null;
}
