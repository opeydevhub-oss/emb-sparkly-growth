import { auth } from "./auth.js";

const sidebar = document.getElementById("sidebar");
const menuButton = document.getElementById("menuButton");
const toast = document.getElementById("toast");
let toastTimer;

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2800);
}

async function requireSession() {
  const { data, error } = await auth.getSession();
  if (error || !data?.session) {
    window.location.replace("./login.html");
    return false;
  }

  const userName = data.session.user?.name || data.session.user?.email || "Account";
  const accountName = document.querySelector(".profile-row strong");
  if (accountName) accountName.textContent = userName;
  return true;
}

async function signOut() {
  const button = document.getElementById("signOutButton");
  if (button) button.disabled = true;
  try {
    const { error } = await auth.signOut();
    if (error) throw error;
    window.location.replace("./login.html");
  } catch (error) {
    showToast(error?.message || "Could not sign out. Please try again.");
    if (button) button.disabled = false;
  }
}

function initTheme() {
  const toggle = document.getElementById("themeToggle");
  const root = document.documentElement;
  const savedTheme = localStorage.getItem("emb-growth-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const applyTheme = (theme) => {
    const isDark = theme === "dark";
    root.dataset.theme = isDark ? "dark" : "light";
    root.style.colorScheme = isDark ? "dark" : "light";
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(isDark));
      toggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
      const icon = toggle.querySelector(".theme-toggle-icon");
      const label = toggle.querySelector(".theme-toggle-label");
      if (icon) icon.textContent = isDark ? "☀" : "☾";
      if (label) label.textContent = isDark ? "Light mode" : "Dark mode";
    }
  };

  applyTheme(savedTheme || (prefersDark ? "dark" : "light"));
  toggle?.addEventListener("click", () => {
    const nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("emb-growth-theme", nextTheme);
    applyTheme(nextTheme);
  });
}

async function initDashboard() {
  initTheme();
  const hasSession = await requireSession();
  if (!hasSession) return;

  menuButton?.addEventListener("click", () => {
    const isOpen = sidebar?.classList.toggle("open") ?? false;
    menuButton.setAttribute("aria-expanded", String(isOpen));
  });

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", () => {
      document.querySelectorAll(".nav-link").forEach((item) => item.classList.remove("active"));
      link.classList.add("active");
      sidebar?.classList.remove("open");
      menuButton?.setAttribute("aria-expanded", "false");
    });
  });

  document.querySelectorAll(".period-option").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".period-option").forEach((item) => item.classList.remove("selected"));
      button.classList.add("selected");
      showToast("Reporting period selection is ready. Live metrics will be enabled after data connections are configured.");
    });
  });

  document.getElementById("connectButton")?.addEventListener("click", () => {
    document.getElementById("connections")?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast("Source connections will be enabled after the secure backend is ready.");
  });

  document.getElementById("exportButton")?.addEventListener("click", () => {
    showToast("Report export will be enabled when live reporting data is connected.");
  });

  document.getElementById("signOutButton")?.addEventListener("click", signOut);

  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js").catch((error) => {
        console.info("PWA service worker was not registered:", error);
      });
    });
  }
}

initDashboard().catch((error) => {
  console.error("Dashboard initialization failed:", error);
  window.location.replace("./login.html");
});
