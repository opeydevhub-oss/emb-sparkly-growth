import { auth, fetchBrowserSession } from "./auth-live-20261205.js";

const $ = (id) => document.getElementById(id);

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

async function getRestoredSession() {
  let sdkError = null;
  try {
    const result = await withTimeout(
      auth.getSession({ fetchOptions: { headers: { "X-Force-Fetch": "true" } } }),
      7000,
      "Neon Auth did not finish the sign-in session check within 7 seconds."
    );
    if (result?.error) sdkError = result.error;
    else if (result?.data?.session) return result.data;
  } catch (error) {
    sdkError = error;
  }

  try {
    const direct = await fetchBrowserSession(6000);
    return direct.data;
  } catch (directError) {
    throw new Error(
      "Neon Auth could not confirm the browser session. SDK: " +
      (sdkError?.message || "No session returned.") +
      " Browser check: " +
      (directError?.message || "No response.")
    );
  }
}
const signInTab = $("signInTab");
const signUpTab = $("signUpTab");
const signInForm = $("signInForm");
const signUpForm = $("signUpForm");
const authTitle = $("authTitle");
const authIntro = $("authIntro");
const authMessage = $("authMessage");
const authForms = $("authForms");
const verifyPanel = $("verifyPanel");
let pendingEmail = "";
const dashboardUrl = new URL("./", window.location.href).toString();

function message(text, kind = "") {
  authMessage.textContent = text;
  authMessage.className = `auth-message ${kind}`.trim();
}
function busy(button, isBusy, text = "Please wait…") {
  if (!button) return;
  if (isBusy) {
    button.dataset.originalText = button.textContent;
    button.textContent = text;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
  }
}
function showMode(mode) {
  const isSignUp = mode === "signup";
  signInTab.classList.toggle("active", !isSignUp);
  signUpTab.classList.toggle("active", isSignUp);
  signInTab.setAttribute("aria-selected", String(!isSignUp));
  signUpTab.setAttribute("aria-selected", String(isSignUp));
  signInForm.classList.toggle("auth-hidden", isSignUp);
  signUpForm.classList.toggle("auth-hidden", !isSignUp);
  authTitle.textContent = isSignUp ? "Create your owner account" : "Welcome back";
  authIntro.textContent = isSignUp
    ? "Set up the authorised owner account for this private business workspace."
    : "Sign in to continue to your EMB SPARKLY business workspace.";
  message("");
}

async function redirectIfSignedIn() {
  const data = await getRestoredSession();
  if (data?.session) window.location.replace(dashboardUrl);
}
redirectIfSignedIn().catch(() => {});

signInTab.addEventListener("click", () => showMode("signin"));
signUpTab.addEventListener("click", () => showMode("signup"));

signInForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = signInForm.querySelector("button[type=submit]");
  const email = $("signInEmail").value.trim();
  const password = $("signInPassword").value;
  busy(button, true);
  message("");
  try {
    const { error } = await auth.signIn.email({
      email,
      password,
      rememberMe: true,
      callbackURL: dashboardUrl
    });
    if (error) throw error;
    const sessionData = await getRestoredSession();
    if (!sessionData?.session) {
      throw new Error("Your sign-in was accepted, but the browser did not retain an active session. Check that cookies and site data are allowed for this dashboard, then sign in again.");
    }
    window.location.replace(dashboardUrl);
  } catch (error) {
    message(error?.message || "Sign-in failed. Check your details and try again.");
    busy(button, false);
  }
});

signUpForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = signUpForm.querySelector("button[type=submit]");
  const name = $("signUpName").value.trim();
  const email = $("signUpEmail").value.trim();
  const password = $("signUpPassword").value;
  if (password.length < 8 || password.length > 128) {
    message("Use a password between 8 and 128 characters.");
    return;
  }
  busy(button, true, "Creating account…");
  message("");
  try {
    const { data, error } = await auth.signUp.email({ name, email, password });
    if (error) throw error;

    const session = data?.session || (await getRestoredSession())?.session;
    if (session) {
      window.location.replace(dashboardUrl);
      return;
    }

    pendingEmail = email;
    $("verifyEmailLabel").textContent = email;
    authForms.classList.add("auth-hidden");
    verifyPanel.classList.remove("auth-hidden");
    message("");
    $("verifyCode").focus();
  } catch (error) {
    message(error?.message || "Account creation failed. Please try again.");
  } finally {
    busy(button, false);
  }
});

$("verifyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("verifyForm").querySelector("button[type=submit]");
  const otp = $("verifyCode").value.trim();
  busy(button, true, "Verifying…");
  $("resendMessage").textContent = "";
  try {
    const { error } = await auth.emailOtp.verifyEmail({ email: pendingEmail, otp });
    if (error) throw error;
    const data = await getRestoredSession();
    if (data?.session) {
      window.location.replace(dashboardUrl);
    } else {
      verifyPanel.classList.add("auth-hidden");
      authForms.classList.remove("auth-hidden");
      showMode("signin");
      $("signInEmail").value = pendingEmail;
      message("Email verified. Sign in with your new account.", "success");
    }
  } catch (error) {
    $("resendMessage").textContent = error?.message || "That code could not be verified. Check it and try again.";
  } finally {
    busy(button, false);
  }
});

$("resendCode").addEventListener("click", async () => {
  const button = $("resendCode");
  busy(button, true, "Sending…");
  $("resendMessage").textContent = "";
  try {
    const { error } = await auth.emailOtp.sendVerificationOtp({
      email: pendingEmail,
      type: "email-verification"
    });
    if (error) throw error;
    $("resendMessage").textContent = "A new verification code has been requested.";
  } catch (error) {
    $("resendMessage").textContent = error?.message || "Could not resend the code.";
  } finally {
    busy(button, false);
  }
});

$("backToSignIn").addEventListener("click", (event) => {
  event.preventDefault();
  verifyPanel.classList.add("auth-hidden");
  authForms.classList.remove("auth-hidden");
  showMode("signin");
});
