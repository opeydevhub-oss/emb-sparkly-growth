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
