import { auth, getJWTToken } from "./auth.js";

const sidebar = document.getElementById("sidebar");
const menuButton = document.getElementById("menuButton");
const toast = document.getElementById("toast");
const apiUrl = (import.meta.env.VITE_GROWTH_API_URL || "").replace(/\/+$/, "");
let toastTimer;
let currentOverview = null;
let currentPeriod = 30;
let overviewRequest = 0;

const VIEW_TITLES = {
  overview: "Overview",
  opportunities: "Opportunities",
  campaigns: "Campaigns",
  website: "Website intelligence",
  search: "Search intelligence",
  insights: "AI insights",
  approvals: "Approvals",
  connections: "Connected sources"
};

const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 4200);
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = String(value);
}

function setDataState(state, message, label) {
  const notice = document.getElementById("dataNoticeBar");
  if (notice) notice.dataset.state = state;
  setText("dataNotice", message);
  setText("dataStatusLabel", label);
  const environment = document.getElementById("environmentStatus");
  if (environment) {
    environment.innerHTML = state === "live"
      ? "<i></i> Live data"
      : state === "loading"
        ? "<i></i> Connecting…"
        : "<i></i> Needs attention";
    environment.classList.toggle("is-live", state === "live");
    environment.classList.toggle("is-error", state === "error");
  }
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

function renderInsightsInto(target, items = []) {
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
    copy.textContent = "Insights will appear when connected business data is sufficient to support a useful recommendation.";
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

function renderInsights(items = []) {
  renderInsightsInto(document.getElementById("insightContent"), items);
  renderInsightsInto(document.getElementById("overviewInsightContent"), items.slice(0, 2));
}

function createOpportunityCard(item) {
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
  return card;
}

function renderOpportunitiesInto(target, items = [], compact = false) {
  if (!target) return;
  target.replaceChildren();

  if (!items.length) {
    target.className = compact ? "empty-list" : "opportunity-list empty-list";
    const icon = document.createElement("div");
    icon.className = "empty-list-icon";
    icon.textContent = "✧";
    const copy = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = "No priority opportunities yet";
    const description = document.createElement("p");
    description.textContent = "Opportunities will appear when verified business data identifies a clear action.";
    copy.append(title, description);
    target.append(icon, copy);
    return;
  }

  target.className = compact ? "empty-list opportunity-preview-list" : "opportunity-list";
  const records = compact ? items.slice(0, 2) : items;
  records.forEach((item) => target.append(createOpportunityCard(item)));
}

function renderOpportunities(items = []) {
  renderOpportunitiesInto(document.getElementById("opportunityContent"), items);
  renderOpportunitiesInto(document.getElementById("overviewOpportunityContent"), items, true);
  setText("opportunitiesPageCount", `${items.length} open`);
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

  const summary = `${connected} of 3 sources connected`;
  const status = document.getElementById("connectionStatus");
  if (status) {
    status.innerHTML = `<i></i> ${summary}`;
    status.classList.toggle("has-connections", connected > 0);
  }
  setText("connectionPageCount", summary);
  setText("overviewConnectionSummary", summary);
}

function renderOverview(payload) {
  currentOverview = payload;
  const metrics = payload.metrics || {};
  const revenue = formatRevenue(metrics.revenueByCurrency);

  setText("visitsMetric", formatNumber(metrics.visits));
  setText("ordersMetric", formatNumber(metrics.orders));
  setText("revenueMetric", revenue);
  setText("searchImpressionsMetric", formatNumber(metrics.searchImpressions));
  setText("visitsSource", "Live database");
  setText("ordersSource", "Live database");
  setText("revenueSource", "Paid orders only");
  setText("searchSource", metrics.searchImpressions ? "Search data loaded" : "No search records");
  setText("opportunityCount", formatNumber(payload.opportunities?.length || 0));
  setText("approvalCount", formatNumber(payload.pendingApprovals || 0));
  setText("approvalsPageCount", `${formatNumber(payload.pendingApprovals || 0)} pending`);
  setText("approvalDetail", `${formatNumber(payload.pendingApprovals || 0)} approval request(s) currently pending.`);
  setText("performanceSummary", `Verified activity over the last ${payload.periodDays} days.`);
  setText("websitePeriodSummary", `Store totals for the last ${payload.periodDays} days.`);
  setText("searchPeriodSummary", `Search totals for the last ${payload.periodDays} days.`);
  setText("websiteVisits", formatNumber(metrics.visits));
  setText("websiteOrders", formatNumber(metrics.orders));
  setText("websiteRevenue", revenue);
  setText("searchPageImpressions", formatNumber(metrics.searchImpressions));
  setText("searchPageClicks", formatNumber(metrics.searchClicks));
  setText("performanceSummary", `Live business activity over the last ${payload.periodDays} days.`);

  const chartPeriod = document.querySelector(".chart-period");
  if (chartPeriod) chartPeriod.textContent = `Last ${payload.periodDays} days`;

  const searchConnection = (payload.connections || []).some((item) =>
    item.provider === "google_search_console" && item.status === "connected"
  );
  setText("searchConnectionBadge", searchConnection ? "CONNECTED" : "SOURCE NOT CONNECTED");
  const searchEmpty = document.getElementById("searchEmpty");
  if (searchEmpty && searchConnection) {
    searchEmpty.querySelector("strong").textContent = "Search Console is connected";
    searchEmpty.querySelector("p").textContent = "Search clicks and impressions are shown above. Detailed query reporting will appear when query records are synced.";
  }

  renderInsights(payload.insights || []);
  renderOpportunities(payload.opportunities || []);
  renderConnections(payload.connections || []);
  setDataState("live", `Live database connected. Figures cover the last ${payload.periodDays} days. No sample figures are being used.`, "LIVE DATA");
}

async function getSessionToken(maxAttempts = 8) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const token = await getJWTToken();
      if (typeof token === "string" && token.split(".").length === 3) return token;
    } catch (error) {
      console.info("Waiting for the signed API session:", error?.message || "token not ready");
    }
    if (attempt < maxAttempts - 1) await wait(350);
  }
  return null;
}

function clearMetricPlaceholders() {
  ["visitsMetric", "ordersMetric", "revenueMetric", "searchImpressionsMetric",
    "websiteVisits", "websiteOrders", "websiteRevenue", "searchPageImpressions", "searchPageClicks"]
    .forEach((id) => setText(id, "—"));
}

async function loadOverview(days = currentPeriod, options = {}) {
  currentPeriod = days;
  const requestId = ++overviewRequest;
  if (!apiUrl) {
    setDataState("error", "The live API address is missing from this build. No demo data is being displayed.", "API NOT SET");
    clearMetricPlaceholders();
    return;
  }

  if (!options.keepPrevious) {
    setDataState("loading", "Connecting securely to the live EMB SPARKLY database…", "CONNECTING");
    if (!currentOverview) clearMetricPlaceholders();
  }

  try {
    let token = await getSessionToken();
    if (!token) throw new Error("Your signed-in session is still preparing its secure API token. Please use Refresh data once, or sign in again.");

    const request = () => fetch(apiUrl + "/api/overview?days=" + encodeURIComponent(String(days)), {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json"
      },
      cache: "no-store"
    });

    let response = await request();
    if (response.status === 401) {
      token = await getSessionToken(4);
      if (token) response = await request();
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403) {
        throw new Error("Your account is signed in but has not been approved as the EMB SPARKLY workspace owner.");
      }
      throw new Error(payload.error || `Live data request failed (${response.status}).`);
    }
    if (requestId !== overviewRequest) return;
    renderOverview(payload);
  } catch (error) {
    if (requestId !== overviewRequest) return;
    console.error("Could not load live overview:", error);
    setDataState("error", `Live data could not be loaded: ${error?.message || "Please try again."} No demo figures are being shown.`, "NEEDS ATTENTION");
    if (!currentOverview) clearMetricPlaceholders();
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

function navigateTo(viewName, updateUrl = true) {
  const view = VIEW_TITLES[viewName] ? viewName : "overview";
  document.querySelectorAll("[data-view]").forEach((section) => {
    const isActive = section.dataset.view === view;
    section.hidden = !isActive;
    section.classList.toggle("is-active", isActive);
    section.setAttribute("aria-hidden", String(!isActive));
  });
  document.querySelectorAll(".nav-link[data-view-link]").forEach((link) => {
    const isActive = link.dataset.viewLink === view;
    link.classList.toggle("active", isActive);
    if (isActive) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  setText("breadcrumbTitle", VIEW_TITLES[view]);
  sidebar?.classList.remove("open");
  menuButton?.setAttribute("aria-expanded", "false");
  if (updateUrl && window.location.hash !== `#${view}`) {
    window.history.pushState({ view }, "", `#${view}`);
  }
  window.scrollTo({ top: 0, behavior: "auto" });
}

async function connectMeta() {
  const button = document.getElementById("connectMetaButton");
  if (button?.disabled) return;
  const originalLabel = button?.textContent || "Connect with Meta";
  const message = document.getElementById("connectionActionMessage");
  if (button) {
    button.disabled = true;
    button.textContent = "Preparing secure login…";
  }
  if (message) {
    message.textContent = "Preparing the secure Meta authorisation window…";
    message.dataset.state = "loading";
  }
  showToast("Starting secure Meta connection…");

  try {
    if (!apiUrl) throw new Error("The live API address is not configured in this dashboard build.");
    const token = await getSessionToken();
    if (!token) throw new Error("Your secure session token is not ready. Please sign out and sign in again.");

    const response = await fetch(apiUrl + "/meta/oauth/start", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: "{}",
      cache: "no-store"
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || `Meta connection could not be started (${response.status}).`);
    if (!payload.authorizeUrl) throw new Error("Meta did not return an authorisation link.");

    if (message) {
      message.textContent = "Meta authorisation is opening in this window…";
      message.dataset.state = "success";
    }
    window.location.assign(payload.authorizeUrl);
  } catch (error) {
    console.error("Meta connection could not start:", error);
    const problem = error?.message || "Could not connect Meta. Please try again.";
    if (message) {
      message.textContent = problem;
      message.dataset.state = "error";
    }
    showToast(problem);
    if (button) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

function handleMetaOAuthReturn() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("meta_connection");
  if (!status) return false;

  const messages = {
    connected: "Facebook and Instagram are now connected to EMB SPARKLY.",
    cancelled: "Meta connection was cancelled.",
    setup_required: "Meta setup is incomplete. The server still needs its app secret and encryption key.",
    invalid_state: "This connection link expired. Please start again.",
    assets_not_found: "The EMB SPARKLY Facebook Page and linked Instagram account were not both found.",
    instagram_mismatch: "The linked Instagram account did not match emb_sparkly.",
    token_exchange_failed: "Meta could not complete the authorisation. Please try again.",
    failed: "Meta connection failed. Please try again."
  };
  const message = messages[status] || "Meta connection could not be completed.";
  showToast(message);
  const actionMessage = document.getElementById("connectionActionMessage");
  if (actionMessage) {
    actionMessage.textContent = message;
    actionMessage.dataset.state = status === "connected" ? "success" : "error";
  }
  navigateTo("connections", false);
  params.delete("meta_connection");
  const query = params.toString();
  const cleanUrl = window.location.pathname + (query ? "?" + query : "") + window.location.hash;
  window.history.replaceState({}, document.title, cleanUrl);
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
    ["Revenue by currency", formatRevenue(m.revenueByCurrency)],
    ["Search clicks", m.searchClicks ?? 0],
    ["Search impressions", m.searchImpressions ?? 0]
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `emb-sparkly-growth-${currentOverview.periodDays}-days.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function bindNavigation() {
  document.addEventListener("click", (event) => {
    const control = event.target.closest("[data-view-link]");
    if (!control) return;
    const view = control.dataset.viewLink;
    if (!VIEW_TITLES[view]) return;
    event.preventDefault();
    navigateTo(view);
  });

  window.addEventListener("popstate", () => {
    navigateTo(window.location.hash.slice(1) || "overview", false);
  });
  window.addEventListener("hashchange", () => {
    navigateTo(window.location.hash.slice(1) || "overview", false);
  });
}

async function initDashboard() {
  const hasSession = await requireSession();
  if (!hasSession) return;

  bindNavigation();
  navigateTo(window.location.hash.slice(1) || "overview", false);

  menuButton?.addEventListener("click", () => {
    const isOpen = sidebar?.classList.toggle("open") ?? false;
    menuButton.setAttribute("aria-expanded", String(isOpen));
  });

  document.querySelectorAll(".period-option").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".period-option").forEach((item) => item.classList.remove("selected"));
      button.classList.add("selected");
      loadOverview(Number(button.dataset.period), { keepPrevious: true });
    });
  });

  document.getElementById("connectMetaButton")?.addEventListener("click", connectMeta);
  document.getElementById("connectButton")?.addEventListener("click", () => navigateTo("connections"));
  document.getElementById("refreshButton")?.addEventListener("click", () => loadOverview(currentPeriod));
  document.getElementById("exportButton")?.addEventListener("click", exportReport);
  document.getElementById("signOutButton")?.addEventListener("click", signOut);

  const dateLabel = document.getElementById("todayLabel");
  if (dateLabel) {
    dateLabel.textContent = new Intl.DateTimeFormat(undefined, {
      weekday: "long", month: "long", day: "numeric", year: "numeric"
    }).format(new Date()).toUpperCase();
  }

  // Register immediately rather than waiting for the load event after the API
  // request; the load event may already have fired by then.
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" }).catch((error) => {
      console.info("PWA service worker was not registered:", error);
    });
  }

  handleMetaOAuthReturn();
  await loadOverview(30);
}

initDashboard().catch((error) => {
  console.error("Dashboard initialization failed:", error);
  showToast(error?.message || "Dashboard could not be initialised.");
});
