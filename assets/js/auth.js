import { createInternalNeonAuth } from "@neon/neon-js/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Copy .env.example to .env.local first.");
}

// Keep the Better Auth adapter for sign-in/session methods, and retain the
// Neon wrapper's separate JWT helper for API bearer tokens.
const neonAuth = createInternalNeonAuth(authUrl);

export const auth = neonAuth.adapter;
export const getJWTToken = neonAuth.getJWTToken;
