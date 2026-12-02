import { auth } from "./auth.js";

const sidebar = document.getElementById("sidebar");
const menuButton = document.getElementById("menuButton");
const toast = document.getElementById("toast");
const apiUrl = (import.meta.env.VITE_GROWTH_API_URL || "").replace(/\/+$/, "");
let toastTimer;
let currentOverview = null;
let currentPeriod = 30;

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 3600);
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(value);
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value || 0));
}

function formatRevenue(rows = []) {
  if (!rows.length) return "—";
  return rows.map((row) => {
    const amount = Number(row.total || 0);
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: String(row.currency || "USD").trim(),
        maximumFractionDigits: 2
      }).format(amount);
    } catch {
      return `${row.currency || ""} ${amount.toFixed(2)}`.trim();
    }
  }).join(" · ");
}

function renderInsights(items = []) {
  const target = document.getElementById("insightContent");
  if (!target) return;
  target.replaceChildren();

  if (!items.length) {
    target.className = "insight-empty";
    const orb = document.createElement("div");
    orb.className = "insight-orb";
    orb.textContent = "✦";
    const title = document.createElement("strong");
    title.textContent = "No verified insights yet";
    const copy = document.createElement("p");
    copy.textContent = "Insights will appear after connected sources provide enough business data to analyse.";
    target.append(orb, title, copy);
    return;
  }

  target.className = "insight-list";
  items.forEach((item) => {
    const card = document.createElement("article");
    card.className = "insight-item";
    const title = document.createElement("strong");
    title.textContent = item.title || "Growth insight";
    const summary = document.createElement("p");
    summary.textContent = item.summary || "";
    card.append(title, summary);
    if (item.recommendation) {
      const recommendation = document.createElement("p");
      recommendation.className = "insight-recommendation";
      recommendation.textContent = item.recommendation;
      card.append(recommendation);
    }
    target.append(card);
  });
}

function renderOpportunities(items = []) {
  const target = document.getElementById("opportunityContent");
  if (!target) return;
  target.replaceChildren();

  if (!items.length) {
    target.className = "empty-list";
    const icon = document.createElement("div");
    icon.className = "empty-list-icon";
    icon.textContent = "✧";
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = "No priority opportunities yet";
    const description = document.createElement("p");
    description.textContent = "Opportunities will be listed here when the connected business data reveals a clear action.";
    copy.append(title, description);
    target.append(icon, copy);
    return;
  }

  target.className = "opportunity-list";
  items.forEach((item) => {
    const card = document.createElement("article");
    card.className = "opportunity-item";
    const title = document.createElement("strong");
    title.textContent = item.title || "Growth opportunity";
    const description = document.createElement("p");
    description.textContent = item.description || "";
    const status = document.createElement("span");
    status.className = "opportunity-priority";
    status.textContent = item.priority || item.status || "Review";
    card.append(title, description, status);
    target.append(card);
  });
}

function renderConnections(items = []) {
  const byProvider = new Map(items.map((item) => [item.provider, item]));
  let connected = 0;
  document.querySelectorAll("[data-provider]").forEach((element) => {
    const record = byProvider.get(element.dataset.provider);
    const isConnected = record?.status === "connected";
    if (isConnected) connected += 1;
    element.classList.toggle("is-connected", isConnected);
    element.textContent = isConnected
      ? "Connected"
      : record?.status
        ? record.status.replaceAll("_", " ")
        : "Not connected";
    if (record?.last_error && !isConnected) element.title = record.last_error;
    else element.removeAttribute("title");
  });

  const status = document.getElementById("connectionStatus");
  if (status) {
    status.innerHTML = `<i></i> ${connected} of 3 sources connected`;
    status.classList.toggle("has-connections", connected > 0);
  }
}

function renderOverview(payload) {
  currentOverview = payload;
  const metrics = payload.metrics || {};
  setText("visitsMetric", formatNumber(metrics.visits));
  setText("ordersMetric", formatNumber(metrics.orders));
  setText("revenueMetric", formatRevenue(metrics.revenueByCurrency));
  setText("searchImpressionsMetric", formatNumber(metrics.searchImpressions));
  setText("visitsSource", "Live database");
  setText("ordersSource", "Live database");
  setText("revenueSource", "Paid orders only");
  setText("searchSource", metrics.searchImpressions ? "Search data loaded" : "Awaiting search data");
  setText("opportunityCount", formatNumber(payload.opportunities?.length || 0));
  setText("approvalCount", formatNumber(payload.pendingApprovals || 0));
  setText("performanceSummary", `Verified activity over the last ${payload.periodDays} days.`);
  setText("dataNotice", `Live database connected. Figures cover the last ${payload.periodDays} days and update when connected sources sync.`);
  setText("dataStatusLabel", "LIVE DATA");

  const environment = document.getElementById("environmentStatus");
  if (environment) environment.innerHTML = "<i></i> Live data connected";
  const chartTitle = document.querySelector(".chart-empty strong");
  const chartCopy = document.querySelector(".chart-empty p");
  if (chartTitle) chartTitle.textContent = `${formatNumber(metrics.visits)} website visits · ${formatNumber(metrics.orders)} orders`;
  if (chartCopy) chartCopy.textContent = `Last ${payload.periodDays} days. Revenue includes paid orders only; search impressions are shown separately.`;
  const chartPeriod = document.querySelector(".chart-period");
  if (chartPeriod) chartPeriod.textContent = `Last ${payload.periodDays} days`;

  renderInsights(payload.insights || []);
  renderOpportunities(payload.opportunities || []);
  renderConnections(payload.connections || []);
}

async function loadOverview(days = currentPeriod) {
  currentPeriod = days;
  if (!apiUrl) {
    showToast("The live API address is not configured yet. No sample figures are being presented as real data.");
    return;
  }

  try {
    let token = null;

    // Neon Managed Auth's default Better Auth client exposes /token.
    // The SDK returns the JWT under data.token.
    if (typeof auth.token === "function") {
      try {
        const tokenResult = await auth.token();
        if (!tokenResult?.error) {
          token = tokenResult?.data?.token || tokenResult?.token || null;
        } else {
          console.warn("Neon Auth token endpoint returned an error:", tokenResult.error);
        }
      } catch (tokenError) {
        console.warn("Neon Auth token endpoint request failed:", tokenError);
      }
    }

    // Fallback: the Neon SDK injects its JWT into the session after getSession().
    if (!token) {
      const { data: sessionData, error: sessionError } = await auth.getSession();
      if (sessionError) throw sessionError;
      token = sessionData?.session?.token || sessionData?.session?.access_token || null;
    }

    const isJwt = typeof token === "string" && token.split(".").length === 3;
    if (!isJwt) {
      throw new Error("Your signed-in session does not contain a valid API access token. Please sign in again.");
    }

    const response = await fetch(apiUrl + "/api/overview?days=" + encodeURIComponent(String(days)), {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json"
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403) {
        throw new Error("Your account is signed in but has not yet been approved as the EMB SPARKLY workspace owner.");
      }
      throw new Error(payload.error || `Live data request failed (${response.status}).`);
    }
    renderOverview(payload);
  } catch (error) {
    console.error("Could not load live overview:", error);
    showToast(error?.message || "Live data could not be loaded. Please try again.");
  }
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

function exportReport() {
  if (!currentOverview) {
    showToast("There is no live report to export yet.");
    return;
  }
  const m = currentOverview.metrics || {};
  const rows = [
    ["Metric", "Value"],
    ["Reporting period (days)", currentOverview.periodDays],
    ["Website visits", m.visits ?? 0],
    ["Orders", m.orders ?? 0],
    ["Search clicks", m.searchClicks ?? 0],
    ["Search impressions", m.searchImpressions ?? 0],
    ...((m.revenueByCurrency || []).map((item) => [`Revenue (${item.currency})`, item.total]))
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `emb-sparkly-growth-${currentOverview.periodDays}-days.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function initDashboard() {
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
      loadOverview(Number(button.dataset.period));
    });
  });

  document.getElementById("connectButton")?.addEventListener("click", () => {
    document.getElementById("connections")?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast("Platform connections require the EMB SPARKLY owner's authorisation.");
  });

  document.getElementById("exportButton")?.addEventListener("click", exportReport);
  document.getElementById("signOutButton")?.addEventListener("click", signOut);

  await loadOverview(30);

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
