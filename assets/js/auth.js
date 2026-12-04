const authUrl = (import.meta.env.VITE_NEON_AUTH_URL || "").replace(/\\/+$/, "");

if (!authUrl) {
  throw new Error("Missing VITE_NEON_AUTH_URL. Copy .env.example to .env.local first.");
}

const AUTH_TIMEOUT_MS = 8000;

async function authRequest(path, method = "GET", body = undefined) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

  try {
    const response = await fetch(authUrl + path, {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: controller.signal
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(
        payload?.message ||
        payload?.error ||
        `Neon Auth request failed (${response.status}).`
      );
      error.status = response.status;
      error.code = payload?.code || "";
      return { data: null, error, status: response.status };
    }

    return { data: payload, error: null, status: response.status };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`Neon Auth did not respond to ${path} within ${AUTH_TIMEOUT_MS / 1000} seconds.`);
    }
    if (error instanceof TypeError) {
      throw new Error("The browser could not reach Neon Auth. Check the browser's network or privacy settings and try again.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

// Use the standard Better Auth HTTP endpoints directly. This avoids the
// additional SDK session wrapper while retaining Neon Auth's secure cookies.
export const auth = {
  getSession: () => authRequest("/get-session"),
  signIn: {
    email: ({ email, password, rememberMe = true, callbackURL } = {}) =>
      authRequest("/sign-in/email", "POST", {
        email,
        password,
        rememberMe,
        ...(callbackURL ? { callbackURL } : {})
      })
  },
  signUp: {
    email: ({ name, email, password, callbackURL } = {}) =>
      authRequest("/sign-up/email", "POST", {
        name,
        email,
        password,
        ...(callbackURL ? { callbackURL } : {})
      })
  },
  emailOtp: {
    verifyEmail: ({ email, otp } = {}) =>
      authRequest("/email-otp/verify-email", "POST", { email, otp }),
    sendVerificationOtp: ({ email, type } = {}) =>
      authRequest("/email-otp/send-verification-otp", "POST", { email, type })
  }
};

export async function getJWTToken() {
  const result = await authRequest("/token");
  if (result.status === 401) return null;
  if (result.error) throw result.error;
  const token = result.data?.token;
  return typeof token === "string" && token.split(".").length === 3
    ? token
    : null;
}
