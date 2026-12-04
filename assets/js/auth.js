import { createAuthClient } from "@neon/neon-js/auth";

const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Check the production build configuration.");
}

// Use Neon's Managed Better Auth client rather than calling Better Auth's raw
// HTTP endpoints. The Neon wrapper handles Neon-specific session/JWT behavior.
export const auth = createAuthClient(authUrl);

export async function getJWTToken() {
  const { data, error } = await auth.token();
  if (error) throw error;
  const token = data?.token;
  return typeof token === "string" && token.split(".").length === 3
    ? token
    : null;
}
