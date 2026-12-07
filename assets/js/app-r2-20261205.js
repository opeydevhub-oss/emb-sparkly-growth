import { auth, getJWTToken, fetchBrowserSession } from "./auth-r2-20261205.js";

const sidebar = document.getElementById("sidebar");
const menuButton = document.getElementById("menuButton");
const toast = document.getElementById("toast");
const apiUrl = (import.meta.env.VITE_GROWTH_API_URL || "").replace(/\/+$/, "");
let toastTimer;
let sessionJwt = null;
let currentOverview = null;
let currentPeriod = 30;
let overviewRequest = 0;

const VIEW_TITLES = {
  overview: "Overview",
  opportunities: "Lead discovery",
  engagement: "Customer inbox",
  campaigns: "Campaigns",
  website: "Website intelligence",
  search: "Search intelligence",
  insights: "Growth signals",
  connections: "Connected sources"
};

const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const payload = await response.json().catch((error) => {
      if (timedOut || error?.name === "AbortError") throw error;
      return {};
    });
    if (timedOut) throw new Error("Request timed out.");
    return { response, payload };
  } catch (error) {
    if (timedOut || error?.name === "AbortError") {
      throw new Error(`The live service did not respond within ${Math.round(timeoutMs / 1000)} seconds. Check the connection and try again.`);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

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
    title.textContent = "No public leads yet";
    const description = document.createElement("p");
    description.textContent = "Run a public-web search to find indexed discussions showing buying interest.";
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
}



const LEAD_STATUS_LABELS = {
  unverified: "Unverified",
  qualified: "Qualified",
  contacted: "Contacted",
  responded: "Responded",
  converted: "Converted",
  not_relevant: "Not relevant",
  dismissed: "Dismissed"
};
let publicLeadRecords = [];
let publicLeadStats = {};
let publicLeadLoadError = null;

async function leadApiRequest(path, options = {}) {
  const result = await authorizedFetchJson(path, {
    method: options.method,
    body: options.body,
    timeoutMs: 30000
  });
  if (!result.response.ok) {
    throw new Error(result.payload.error || "Lead service request failed (" + result.response.status + ").");
  }
  return result.payload;
}

function leadStatText(value) {
  return new Intl.NumberFormat().format(Number(value || 0));
}

function formatLeadCategory(category) {
  const labels = {
    clothing: "Clothing & outfits",
    bags: "Bags & handbags",
    shoes: "Shoes & footwear",
    jewelry: "Jewellery & chains",
    fabrics: "Fabrics & materials"
  };
  return labels[category] || "Fashion interest";
}

function renderLeadStats(stats = {}) {
  setText("leadTotalStat", leadStatText(stats.total));
  setText("leadHighIntentStat", leadStatText(stats.high_intent));
  setText("leadQualifiedStat", leadStatText(stats.qualified));
  setText("leadConvertedStat", leadStatText(stats.converted));
  setText("opportunityCount", leadStatText(stats.total));
  setText("opportunitiesPageCount", leadStatText(stats.total) + " leads");
  const topPlatform = stats.platforms?.[0];
  const topCategory = stats.categories?.[0];
  setText("leadTopSource", topPlatform
    ? topPlatform.source_platform.charAt(0).toUpperCase() + topPlatform.source_platform.slice(1) + " · " + leadStatText(topPlatform.total) + " leads"
    : "No source data yet");
  setText("leadTopCategory", topCategory
    ? formatLeadCategory(topCategory.product_category) + " · " + leadStatText(topCategory.total) + " leads"
    : "No category data yet");
  setText("leadNextStep", Number(stats.qualified || 0) > 0
    ? "Review qualified posts and contact people individually"
    : Number(stats.total || 0) > 0
      ? "Open each source and qualify relevant posts"
      : "Run a public-web search");
}

function makeLeadElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function renderPublicLeadList() {
  const target = document.getElementById("publicLeadList");
  if (!target) return;
  if (publicLeadLoadError && !publicLeadRecords.length) {
    renderPublicLeadLoadError(publicLeadLoadError);
    return;
  }
  const filter = document.getElementById("leadStatusFilter")?.value || "all";
  const records = filter === "all"
    ? publicLeadRecords
    : publicLeadRecords.filter((lead) => lead.status === filter);
  setText("leadListSummary", records.length + " shown · " + publicLeadRecords.length + " saved prospects");
  target.replaceChildren();

  if (!records.length) {
    const empty = makeLeadElement("div", "detail-empty");
    empty.append(
      makeLeadElement("strong", "", filter === "all" ? "No prospects saved yet" : "No prospects in this stage"),
      makeLeadElement("p", "", filter === "all"
        ? "Choose your market and product interest, then run Search public web."
        : "Change the status filter or run another public-web search.")
    );
    target.append(empty);
    return;
  }

  records.forEach((lead) => {
    const card = makeLeadElement("article", "lead-card");
    card.dataset.leadId = lead.id;
    const header = makeLeadElement("div", "lead-card-header");
    const title = makeLeadElement("h3", "lead-card-title", lead.title || "Public buying-interest discussion");
    const score = makeLeadElement("span", "lead-score-badge" + (Number(lead.intent_score) >= 70 ? " is-strong" : ""), Number(lead.intent_score || 0) + " intent");
    header.append(title, score);

    const snippet = makeLeadElement("p", "lead-snippet", lead.snippet || "The source was indexed, but no preview text was supplied. Open the original page to verify context.");
    const metadata = makeLeadElement("div", "lead-metadata");
    metadata.append(
      makeLeadElement("span", "", lead.source_platform || "web"),
      makeLeadElement("span", "", lead.market || lead.country_code || "Market not set"),
      makeLeadElement("span", "", formatLeadCategory(lead.product_category)),
      makeLeadElement("span", "", lead.source_domain || "")
    );

    const reason = makeLeadElement("p", "lead-intent-reason",
      Array.isArray(lead.intent_reasons) ? lead.intent_reasons.join(" · ") : "Buying-interest language matched in the indexed page.");
    const footer = makeLeadElement("div", "lead-card-footer");
    const source = makeLeadElement("a", "lead-source-link", "Open original source ↗");
    source.href = lead.source_url;
    source.target = "_blank";
    source.rel = "noopener noreferrer nofollow";
    footer.append(source, makeLeadElement("span", "lead-discovered-date",
      lead.discovered_at ? "Found " + new Date(lead.discovered_at).toLocaleDateString() : "Recently found"));

    const controls = makeLeadElement("div", "lead-card-controls");
    const statusLabel = makeLeadElement("label", "lead-status-control", "Pipeline stage");
    const status = makeLeadElement("select", "", "");
    status.dataset.leadStatus = lead.id;
    Object.entries(LEAD_STATUS_LABELS).forEach(([value, label]) => {
      const option = makeLeadElement("option", "", label);
      option.value = value;
      option.selected = lead.status === value;
      status.append(option);
    });
    statusLabel.append(status);

    const notesLabel = makeLeadElement("label", "lead-notes-control", "Your verification notes");
    const notes = makeLeadElement("textarea", "", "");
    notes.rows = 2;
    notes.maxLength = 1500;
    notes.placeholder = "Add what you confirmed after opening the original post…";
    notes.value = lead.notes || "";
    notes.dataset.leadNotes = lead.id;
    notesLabel.append(notes);
    const save = makeLeadElement("button", "button button-light lead-save-button", "Save notes");
    save.type = "button";
    save.dataset.leadSave = lead.id;
    controls.append(statusLabel, notesLabel, save);
    card.append(header, snippet, metadata, reason, footer, controls);
    target.append(card);
  });
}

function renderPublicLeadLoadError(message) {
  const target = document.getElementById("publicLeadList");
  if (!target) return;
  target.replaceChildren();
  const failed = makeLeadElement("div", "detail-empty");
  failed.append(
    makeLeadElement("strong", "", "Saved prospects could not be loaded"),
    makeLeadElement("p", "", message + " This is a loading problem, not an empty queue. Use Refresh data to try again.")
  );
  target.append(failed);
  setText("leadListSummary", "Prospect list unavailable");
}

async function loadPublicLeads() {
  try {
    const payload = await leadApiRequest("/api/leads?limit=150");
    publicLeadRecords = Array.isArray(payload.leads) ? payload.leads : [];
    publicLeadStats = payload.stats || {};
    publicLeadLoadError = null;
    renderLeadStats(publicLeadStats);
    renderPublicLeadList();
    const ready = Boolean(payload.providerConfigured);
    const badge = document.getElementById("leadProviderState");
    if (badge) {
      badge.textContent = ready ? "PUBLIC SEARCH READY" : "SEARCH KEY NEEDED";
      badge.classList.toggle("is-connected", ready);
    }
    setText("leadSearchMessage", ready
      ? "Each basic search uses 1 credit. All fashion products runs five focused searches (up to 5 credits); selecting one product category uses 1 credit. Open each original source and verify it before contacting anyone."
      : "Lead queue is ready, but live discovery is waiting for the TAVILY_API_KEY server secret. Do not paste the key into this dashboard.");
  } catch (error) {
    console.error("Lead discovery list could not be loaded:", error);
    const problem = error?.message || "Lead discovery data could not be loaded.";
    setText("leadSearchMessage", problem);
    if (!publicLeadRecords.length) {
      publicLeadLoadError = problem;
      renderPublicLeadLoadError(problem);
      setText("opportunityCount", "\u2013");
    }
  }
}

async function handleLeadDiscoverySubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const message = document.getElementById("leadSearchMessage");
  const originalLabel = button?.textContent || "Search public web";
  if (button) {
    button.disabled = true;
    button.textContent = "Searching public sources…";
  }
  if (message) message.textContent = "Searching public index results for active buying-interest wording. This does not access private posts or hidden comments.";
  try {
    const values = new FormData(form);
    const result = await leadApiRequest("/api/leads/discover", {
      method: "POST",
      body: {
        country: values.get("country"),
        category: values.get("category"),
        platform: values.get("platform"),
        freshness: values.get("freshness")
      }
    });
    const searchSummary = result.message + " Checked " + leadStatText(result.resultsSeen) +
      " indexed pages; " + leadStatText(result.candidatesFound) + " passed the intent filter. " +
      "Estimated usage: " + leadStatText(result.queriesRun) + " free credit(s)." +
      (result.searchesFailed
        ? " " + leadStatText(result.searchesFailed) + " of " + leadStatText(result.queriesRun) + " searches failed and were skipped."
        : "");
    if (message) message.textContent = searchSummary;
    await loadPublicLeads();
    showToast((result.leadsAdded || 0) + " new prospects · " + leadStatText(result.resultsSeen) + " pages checked · " + leadStatText(result.queriesRun) + " credit(s).");
  } catch (error) {
    if (message) message.textContent = error.message || "Public web discovery could not be completed.";
    showToast(error.message || "Public web discovery failed.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

async function updatePublicLead(id, body) {
  await leadApiRequest("/api/leads/update", {
    method: "POST",
    body: { id, ...body }
  });
  await loadPublicLeads();
}

function bindLeadDiscovery() {
  document.getElementById("leadDiscoveryForm")?.addEventListener("submit", handleLeadDiscoverySubmit);
  document.getElementById("leadStatusFilter")?.addEventListener("change", renderPublicLeadList);
  const list = document.getElementById("publicLeadList");
  list?.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-lead-status]");
    if (!select) return;
    select.disabled = true;
    try {
      await updatePublicLead(select.dataset.leadStatus, { status: select.value });
      showToast("Lead stage updated.");
    } catch (error) {
      showToast(error.message || "Lead stage could not be updated.");
    } finally {
      select.disabled = false;
    }
  });
  list?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-lead-save]");
    if (!button) return;
    const card = button.closest(".lead-card");
    const notes = card?.querySelector("[data-lead-notes]");
    button.disabled = true;
    try {
      await updatePublicLead(button.dataset.leadSave, { notes: notes?.value || "" });
      showToast("Verification notes saved.");
    } catch (error) {
      showToast(error.message || "Notes could not be saved.");
    } finally {
      button.disabled = false;
    }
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

  const summary = `${connected} of 3 sources connected`;
  const status = document.getElementById("connectionStatus");
  if (status) {
    status.innerHTML = `<i></i> ${summary}`;
    status.classList.toggle("has-connections", connected > 0);
  }
  setText("connectionPageCount", summary);
  setText("overviewConnectionSummary", summary);

  const googleConnected = byProvider.get("google_search_console")?.status === "connected";
  const googleButton = document.getElementById("connectGoogleSearchButton");
  if (googleButton) {
    googleButton.textContent = googleConnected ? "Sync search data" : "Connect Google Search Console";
    googleButton.dataset.action = googleConnected ? "sync" : "connect";
  }
  const googleSyncButton = document.getElementById("syncGoogleSearchButton");
  if (googleSyncButton) {
    googleSyncButton.disabled = !googleConnected;
    googleSyncButton.textContent = googleConnected ? "Sync search data" : "Connect Search Console first";
  }

  const storefrontConnected = byProvider.get("storefront")?.status === "connected";
  const storefrontButton = document.getElementById("storefrontStatusButton");
  if (storefrontButton) {
    storefrontButton.textContent = storefrontConnected
      ? "Tracking + order sync active"
      : "Tracking installs with storefront";
  }

  const metaConnected = byProvider.get("meta")?.status === "connected";
  const metaButton = document.getElementById("connectMetaButton");
  if (metaButton) {
    metaButton.textContent = metaConnected ? "Sync insights" : "Connect with Meta";
    metaButton.dataset.action = metaConnected ? "sync" : "connect";
  }
  const syncButton = document.getElementById("syncMetaInsightsButton");
  if (syncButton) {
    syncButton.disabled = !metaConnected;
    syncButton.textContent = metaConnected ? "Sync insights" : "Connect Meta first";
  }
}

function renderSearchQueries(rows = [], connected = false) {
  const target = document.getElementById("searchQueryContent");
  const empty = document.getElementById("searchEmpty");
  if (!target) return;

  target.replaceChildren();
  if (empty) empty.hidden = connected;

  if (!connected) {
    target.hidden = true;
    return;
  }

  target.hidden = false;
  if (!rows.length) {
    target.className = "detail-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No search query rows returned yet";
    const paragraph = document.createElement("p");
    paragraph.textContent = "Search Console is connected. Google may need more time to provide finalized query data for this property.";
    target.append(strong, paragraph);
    return;
  }

  target.className = "search-query-table-wrap";
  const table = document.createElement("table");
  table.className = "search-query-table";
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  ["Search query", "Clicks", "Impressions", "CTR", "Avg. position"].forEach((label) => {
    const th = document.createElement("th");
    th.textContent = label;
    headerRow.append(th);
  });
  thead.append(headerRow);
  const tbody = document.createElement("tbody");

  rows.slice(0, 20).forEach((item) => {
    const tr = document.createElement("tr");
    const query = document.createElement("td");
    query.className = "search-query-text";
    query.textContent = item.query_text || "—";
    tr.append(query);

    const clicks = document.createElement("td");
    clicks.textContent = formatNumber(item.clicks);
    tr.append(clicks);

    const impressions = document.createElement("td");
    impressions.textContent = formatNumber(item.impressions);
    tr.append(impressions);

    const ctr = document.createElement("td");
    ctr.textContent = (Number(item.ctr || 0) * 100).toFixed(2) + "%";
    tr.append(ctr);

    const position = document.createElement("td");
    position.textContent = Number.isFinite(Number(item.average_position))
      ? Number(item.average_position).toFixed(1)
      : "—";
    tr.append(position);
    tbody.append(tr);
  });

  table.append(thead, tbody);
  target.append(table);
}

function renderSocialInsights(rows = [], periodDays = 30) {
  const target = document.getElementById("socialInsightsGrid");
  if (!target) return;
  target.replaceChildren();

  if (!rows.length) {
    target.className = "detail-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No social metrics synced yet";
    const paragraph = document.createElement("p");
    paragraph.textContent = "Use Sync insights to import the latest Facebook Page and Instagram data.";
    target.append(strong, paragraph);
    setText("socialPeriodSummary", "Meta is connected. No social insights have been imported yet.");
    return;
  }

  const metrics = [
    { platform: "facebook", name: "page_views_total", label: "Facebook Page views", mode: "sum" },
    { platform: "facebook", name: "page_media_view", label: "Facebook media views", mode: "sum" },
    { platform: "facebook", name: "page_post_engagements", label: "Facebook post engagements", mode: "sum" },
    { platform: "facebook", name: "page_follows", label: "Facebook follows", mode: "latest" },
    { platform: "facebook", name: "page_total_media_view_unique", label: "Facebook unique media viewers", mode: "latest" },
    { platform: "instagram", name: "views", label: "Instagram views", mode: "latest", rangeTotal: true },
    { platform: "instagram", name: "total_interactions", label: "Instagram interactions", mode: "latest", rangeTotal: true },
    { platform: "instagram", name: "reach", label: "Instagram daily reach", mode: "latest" },
    { platform: "instagram", name: "follower_count", label: "Instagram followers", mode: "latest" },
    { platform: "instagram", name: "accounts_engaged", label: "Instagram accounts engaged", mode: "latest", rangeTotal: true }
  ];

  const byKey = new Map();
  rows.forEach((row) => {
    const key = row.platform + ":" + row.metric_name;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(row);
  });

  let shown = 0;
  for (const metric of metrics) {
    const values = (byKey.get(metric.platform + ":" + metric.name) || [])
      .slice()
      .sort((a, b) => String(a.metric_date).localeCompare(String(b.metric_date)));
    if (!values.length) continue;

    const latest = values[values.length - 1];
    const value = metric.mode === "sum"
      ? values.reduce((total, row) => total + Number(row.metric_value || 0), 0)
      : Number(latest.metric_value || 0);

    const card = document.createElement("article");
    card.className = "metric-card";
    const top = document.createElement("div");
    top.className = "metric-top";
    const label = document.createElement("span");
    label.textContent = metric.label;
    const symbol = document.createElement("span");
    symbol.className = "metric-symbol " + (metric.platform === "instagram" ? "gold" : "green");
    symbol.textContent = metric.platform === "instagram" ? "◎" : "f";
    top.append(label, symbol);

    const number = document.createElement("div");
    number.className = "metric-value";
    number.textContent = formatNumber(value);
    const foot = document.createElement("div");
    foot.className = "metric-foot";
    foot.textContent = metric.rangeTotal
      ? "Rolling " + Math.min(periodDays, 30) + "-day total · through " + latest.metric_date
      : metric.mode === "sum"
        ? "Recorded across the last " + periodDays + " days"
        : "Latest daily value · " + latest.metric_date;

    card.append(top, number, foot);
    target.append(card);
    shown += 1;
  }

  target.className = "metric-grid metric-grid-three";
  if (!shown) {
    target.className = "detail-empty";
    target.textContent = "Meta returned no displayable daily metric values for this period.";
  }

  const latestImport = rows
    .map((row) => new Date(row.imported_at).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  setText(
    "socialPeriodSummary",
    latestImport
      ? "Synced social performance · " + new Intl.DateTimeFormat(undefined, {
          dateStyle: "medium",
          timeStyle: "short"
        }).format(new Date(latestImport))
      : "Social performance imported from Meta."
  );
}

function renderOverview(payload) {
  currentOverview = payload;
  const metrics = payload.metrics || {};
  const revenue = formatRevenue(metrics.revenueByCurrency);

  setText("visitsMetric", formatNumber(metrics.visits));
  setText("ordersMetric", formatNumber(metrics.orders));
  setText("revenueMetric", revenue);
  setText("searchImpressionsMetric", formatNumber(metrics.searchImpressions));
  setText("visitsSource", "Page views");
  setText("ordersSource", "Paid orders only");
  setText("revenueSource", "Paid orders only");
  setText("searchSource", metrics.searchImpressions ? "Search data loaded" : "No search records");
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
  if (searchEmpty && !searchConnection) {
    searchEmpty.querySelector("strong").textContent = "Connect Google Search Console";
    searchEmpty.querySelector("p").textContent = "Search queries, clicks and impressions can be analysed once the Search Console account is connected.";
  }
  renderSearchQueries(payload.searchQueries || [], searchConnection);

  renderInsights(payload.insights || []);
  renderSocialInsights(payload.socialInsights || [], payload.periodDays || currentPeriod);
  renderOpportunities(payload.opportunities || []);
  renderConnections(payload.connections || []);
  setDataState("live", `Live database connected. Figures cover the last ${payload.periodDays} days. No sample figures are being used.`, "LIVE DATA");
}

function isJwt(value) {
  return typeof value === "string" && value.split(".").length === 3;
}

function jwtExpiresAt(value) {
  if (!isJwt(value)) return 0;
  try {
    const payloadPart = value.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const paddedPayload = payloadPart + "=".repeat((4 - payloadPart.length % 4) % 4);
    const payload = JSON.parse(window.atob(paddedPayload));
    const expiry = Number(payload.exp) * 1000;
    return Number.isFinite(expiry) ? expiry : 0;
  } catch {
    return 0;
  }
}

function isJwtFresh(value, safetyWindowMs = 60000) {
  const expiresAt = jwtExpiresAt(value);
  return expiresAt > Date.now() + safetyWindowMs;
}

let tokenRequest = null;

async function getSessionToken(maxAttempts = 1, options = {}) {
  // Reuse only a verified JWT with at least 60 seconds remaining.
  if (!options.forceRefresh && isJwtFresh(sessionJwt)) return sessionJwt;

  // After a 401 the caller passes the token that was rejected. If another
  // caller has already replaced it with a different fresh token, use that
  // one instead of requesting yet another.
  if (options.forceRefresh && options.rejectedToken &&
      sessionJwt && sessionJwt !== options.rejectedToken && isJwtFresh(sessionJwt)) {
    return sessionJwt;
  }

  // One token request at a time. Concurrent callers share the same promise.
  if (!tokenRequest) {
    tokenRequest = requestSessionToken(maxAttempts).finally(() => { tokenRequest = null; });
  }
  return tokenRequest;
}

async function requestSessionToken(maxAttempts = 1) {
  let lastError = null;
  const attempts = Math.max(1, Math.min(2, Number(maxAttempts) || 1));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const token = await withTimeout(
        getJWTToken(),
        16000,
        "Neon Auth token issuance exceeded the 16-second safety timeout."
      );
      if (isJwtFresh(token)) {
        sessionJwt = token;
        return token;
      }
      lastError = new Error("Neon Auth returned a token without a valid future expiry.");
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts - 1) await wait(350);
  }

  sessionJwt = null;
  const detail = lastError?.message || "Neon Auth returned no token.";
  console.error("Neon Auth API token could not be refreshed:", detail);
  throw new Error("Could not obtain a usable Neon Auth API token. " + detail);
}

// One authenticated request path for every Growth API call: attach the token,
// and on a 401 fetch a replacement once and retry once.
async function authorizedFetchJson(path, options = {}) {
  if (!apiUrl) throw new Error("The live API address is not configured.");
  let token = await getSessionToken();
  if (!token) throw new Error("Your secure session is not ready. Please sign in again.");
  const hasBody = options.body !== undefined;
  const send = (bearer) => fetchJsonWithTimeout(apiUrl + path, {
    method: options.method || "GET",
    headers: {
      Authorization: "Bearer " + bearer,
      Accept: "application/json",
      ...(hasBody ? { "Content-Type": "application/json" } : {})
    },
    ...(hasBody ? { body: typeof options.body === "string" ? options.body : JSON.stringify(options.body) } : {}),
    cache: "no-store"
  }, options.timeoutMs || 15000);
  let result = await send(token);
  if (result.response.status === 401) {
    token = await getSessionToken(1, { forceRefresh: true, rejectedToken: token });
    if (token) result = await send(token);
  }
  return result;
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

  if (!options.keepPrevious || !currentOverview) {
    setDataState("loading", "Signing in securely and loading live business data…", "CONNECTING");
    if (!currentOverview) clearMetricPlaceholders();
  }

  try {
    setDataState("loading", "Signed in. Requesting a secure API token from Neon Auth…", "GETTING TOKEN");
    let token = await getSessionToken();
    if (!token) throw new Error("Neon Auth did not return a usable API token. Your browser session may need to be re-established.");

    setDataState("loading", "Secure API token received. Connecting to the Growth API…", "CONNECTING API");
    const request = () => fetchJsonWithTimeout(apiUrl + "/api/overview?days=" + encodeURIComponent(String(days)), {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json"
      },
      cache: "no-store"
    });

    let result = await request();
    if (result.response.status === 401) {
      token = await getSessionToken(1, { forceRefresh: true, rejectedToken: token });
      if (token) result = await request();
    }
    const { response, payload } = result;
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
    console.error("Dashboard connection stage:", document.getElementById("dataStatusLabel")?.textContent || "unknown");
    setDataState("error", `Live data could not be loaded: ${error?.message || "Please try again."} No demo figures are being shown.`, "NEEDS ATTENTION");
    if (!currentOverview) clearMetricPlaceholders();
    showToast(error?.message || "Live data could not be loaded. Please try again.");
  }
}

async function requireSession() {
  setDataState("loading", "Checking your saved EMB SPARKLY sign-in…", "CHECKING SESSION");

  let data = null;
  let sdkError = null;
  const forceFetch = { fetchOptions: { headers: { "X-Force-Fetch": "true" } } };

  try {
    const result = await withTimeout(
      auth.getSession(forceFetch),
      7000,
      "Neon Auth did not finish its fresh session check within 7 seconds."
    );
    if (result?.error) {
      sdkError = result.error;
    } else {
      data = result?.data || null;
    }
  } catch (error) {
    sdkError = error;
    console.warn("Neon Auth SDK session check failed; verifying the browser session directly.", error?.message || error);
  }

  // Verify the stored browser cookie if the SDK times out, errors, or returns
  // an empty session. The direct request bypasses the SDK's in-memory cache.
  if (sdkError || !data?.session) {
    setDataState("loading", "Verifying the saved browser session directly with Neon Auth…", "VERIFYING SESSION");
    try {
      const direct = await fetchBrowserSession(6000);
      if (direct?.data?.session) {
        data = direct.data;
        sdkError = null;
      } else if (sdkError) {
        throw new Error("Neon Auth returned no saved session from the browser cookie.");
      } else {
        data = direct.data;
      }
    } catch (directError) {
      const sdkMessage = sdkError?.message || "The SDK returned no session.";
      throw new Error(
        "Could not restore the signed-in browser session. SDK check: " +
        sdkMessage + " Direct browser check: " +
        (directError?.message || "No session response from Neon Auth.")
      );
    }
  }

  if (!data?.session) {
    window.location.replace("./login.html?reason=session-required");
    return false;
  }

  // Keep the fresh JWT that the Neon SDK may have injected into the session.
  // Clearing this value here forced a redundant token call and discarded the
  // valid signed token returned by the very session check we just completed.
  sessionJwt = isJwtFresh(data.session?.token) ? data.session.token : null;
  const signedInUser = data.user || data.session.user || {};
  const userName = signedInUser.name || signedInUser.email || "EMB SPARKLY";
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
  if (view === "engagement") loadCustomerEngagement();
  if (view === "campaigns") loadCampaigns();
}

async function handleGoogleSearchAction() {
  const connected = currentOverview?.connections?.some(
    (item) => item.provider === "google_search_console" && item.status === "connected"
  );
  if (connected) return syncGoogleSearchConsole();
  return connectGoogleSearchConsole();
}

async function connectGoogleSearchConsole() {
  const button = document.getElementById("connectGoogleSearchButton");
  if (button?.disabled) return;
  const message = document.getElementById("connectionActionMessage");
  const originalLabel = button?.textContent || "Connect Google Search Console";
  if (button) {
    button.disabled = true;
    button.textContent = "Preparing Google sign-in…";
  }
  if (message) {
    message.textContent = "Preparing secure, read-only Google Search Console authorisation…";
    message.dataset.state = "loading";
  }

  try {
    if (!apiUrl) throw new Error("The live API address is not configured.");
    const { response, payload } = await authorizedFetchJson("/google/oauth/start", {
      method: "POST",
      body: {}
    });
    if (!response.ok) throw new Error(payload.error || "Google Search Console connection could not start.");
    if (!payload.authorizeUrl) throw new Error("Google did not return an authorisation link.");

    if (message) {
      message.textContent = "Google authorisation is opening…";
      message.dataset.state = "success";
    }
    window.location.assign(payload.authorizeUrl);
  } catch (error) {
    const problem = error?.message || "Could not connect Google Search Console.";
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

async function syncGoogleSearchConsole() {
  const buttons = [
    document.getElementById("connectGoogleSearchButton"),
    document.getElementById("syncGoogleSearchButton")
  ].filter(Boolean);
  const message = document.getElementById("connectionActionMessage");
  buttons.forEach((button) => {
    button.disabled = true;
    button.textContent = "Syncing…";
  });
  if (message) {
    message.textContent = "Importing Google Search Console clicks, impressions, pages and queries…";
    message.dataset.state = "loading";
  }

  try {
    if (!apiUrl) throw new Error("The live API address is not configured.");
    const { response, payload } = await authorizedFetchJson("/api/google-search-console/sync", {
      method: "POST",
      body: { days: currentPeriod },
      timeoutMs: 120000
    });
    if (!response.ok) throw new Error(payload.error || "Search Console sync failed (" + response.status + ").");

    if (message) {
      message.textContent = payload.warnings?.length
        ? "Search data synced with some unavailable reports: " + payload.warnings.slice(0, 2).join("; ")
        : "Google Search Console synced successfully. " + formatNumber(payload.recordsWritten) + " records saved.";
      message.dataset.state = payload.warnings?.length ? "warning" : "success";
    }
    showToast("Google Search Console sync completed.");
    await loadOverview(currentPeriod, { keepPrevious: true });
  } catch (error) {
    const problem = error?.message || "Could not sync Google Search Console.";
    if (message) {
      message.textContent = problem;
      message.dataset.state = "error";
    }
    showToast(problem);
  } finally {
    const connected = currentOverview?.connections?.some(
      (item) => item.provider === "google_search_console" && item.status === "connected"
    );
    buttons.forEach((button) => {
      button.disabled = button.id === "syncGoogleSearchButton" && !connected;
      button.textContent = connected ? "Sync search data" : "Connect Google Search Console";
    });
  }
}

function handleGoogleOAuthReturn() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("google_connection");
  if (!status) return false;

  const messages = {
    connected: "Google Search Console is connected to EMB SPARKLY.",
    cancelled: "Google Search Console connection was cancelled.",
    setup_required: "Google connection setup is incomplete. The server needs its Google OAuth client ID and secret.",
    invalid_state: "This Google connection link expired. Please start again.",
    property_not_found: "The Google account authorised successfully, but it does not have access to the EMB SPARKLY Search Console property.",
    offline_access_missing: "Google did not provide a refresh token. Reconnect and approve offline access.",
    token_exchange_failed: "Google could not complete authorisation. Please try again.",
    failed: "Google Search Console connection failed. Please try again."
  };
  const message = messages[status] || "Google Search Console connection could not be completed.";
  showToast(message);
  const actionMessage = document.getElementById("connectionActionMessage");
  if (actionMessage) {
    actionMessage.textContent = message;
    actionMessage.dataset.state = status === "connected" ? "success" : "error";
  }
  navigateTo("connections", false);
  params.delete("google_connection");
  const query = params.toString();
  const cleanUrl = window.location.pathname + (query ? "?" + query : "") + window.location.hash;
  window.history.replaceState({}, document.title, cleanUrl);
  return true;
}

async function syncMetaInsights() {
  const buttons = [
    document.getElementById("connectMetaButton"),
    document.getElementById("syncMetaInsightsButton")
  ].filter(Boolean);
  const message = document.getElementById("connectionActionMessage");
  buttons.forEach((button) => {
    button.disabled = true;
    button.textContent = "Syncing…";
  });
  if (message) {
    message.textContent = "Fetching the latest Facebook Page and Instagram insights…";
    message.dataset.state = "loading";
  }
  showToast("Syncing Meta insights…");

  try {
    if (!apiUrl) throw new Error("The live API address is not configured.");
    const { response, payload } = await authorizedFetchJson("/api/meta/sync", {
      method: "POST",
      body: { days: currentPeriod },
      timeoutMs: 120000
    });
    if (!response.ok) throw new Error(payload.error || "Meta insights sync failed (" + response.status + ").");

    if (message) {
      message.textContent = payload.warnings?.length
        ? "Sync completed with some unavailable metrics: " + payload.warnings.slice(0, 3).join("; ")
        : "Meta insights synced successfully. " + formatNumber(payload.recordsWritten) + " daily records saved.";
      message.dataset.state = payload.warnings?.length ? "warning" : "success";
    }
    showToast("Meta insights sync completed.");
    await loadOverview(currentPeriod, { keepPrevious: true });
  } catch (error) {
    console.error("Meta insights sync failed:", error);
    const problem = error?.message || "Could not sync Meta insights.";
    if (message) {
      message.textContent = problem;
      message.dataset.state = "error";
    }
    showToast(problem);
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
      const connected = currentOverview?.connections?.some(
        (item) => item.provider === "meta" && item.status === "connected"
      );
      button.textContent = button.id === "syncMetaInsightsButton"
        ? (connected ? "Sync insights" : "Connect Meta first")
        : (connected ? "Sync insights" : "Connect with Meta");
      if (button.id === "syncMetaInsightsButton") button.disabled = !connected;
    });
  }
}

async function handleMetaAction() {
  const connected = currentOverview?.connections?.some(
    (item) => item.provider === "meta" && item.status === "connected"
  );
  if (connected) return syncMetaInsights();
  return connectMeta();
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
    const { response, payload } = await authorizedFetchJson("/meta/oauth/start", {
      method: "POST",
      body: {}
    });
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
  if (button?.dataset.signingOut === "true") return;

  const originalLabel = button?.textContent || "Sign out";
  if (button) {
    button.dataset.signingOut = "true";
    button.disabled = true;
    button.textContent = "Signing out…";
  }

  try {
    const result = await withTimeout(
      auth.signOut(),
      8000,
      "The sign-out service did not respond within 8 seconds. Check your connection and try again."
    );
    if (result?.error) throw result.error;
    sessionJwt = null;
    window.location.replace("./login.html");
  } catch (error) {
    if (button) {
      button.disabled = false;
      button.textContent = originalLabel;
      delete button.dataset.signingOut;
    }
    showToast(error?.message || "Could not sign out. Please try again.");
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


let customerEngagement = null;
let selectedConversationId = null;

async function engagementApi(path, method = "GET", body = undefined) {
  const { response, payload } = await authorizedFetchJson(path, { method, body });
  if (!response.ok) {
    const error = new Error(payload.error || "Customer engagement request failed.");
    error.code = payload.code || "";
    error.status = response.status;
    throw error;
  }
  return payload;
}


async function campaignApi(path, method = "GET", body = undefined) {
  const result = await authorizedFetchJson(path, { method, body, timeoutMs: 30000 });
  if (!result.response.ok) {
    throw new Error(result.payload?.error || "Campaign request failed (" + result.response.status + ").");
  }
  return result.payload;
}

function campaignDate(value) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)
    : "Date unavailable";
}

function campaignStatusLabel(status) {
  return String(status || "draft").replaceAll("_", " ");
}

function campaignMoney(amount, currency) {
  if (amount === null || amount === undefined || amount === "") return "No budget set";
  const number = Number(amount);
  if (!Number.isFinite(number)) return "Budget unavailable";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "USD",
      maximumFractionDigits: 0
    }).format(number);
  } catch {
    return (currency || "USD") + " " + number.toLocaleString();
  }
}

function campaignActionButton(label, id, nextStatus, secondary = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = secondary ? "button button-light campaign-action" : "button button-primary campaign-action";
  button.textContent = label;
  button.dataset.campaignId = id;
  button.dataset.campaignStatus = nextStatus;
  return button;
}

function renderCampaigns(payload) {
  const campaigns = Array.isArray(payload?.campaigns) ? payload.campaigns : [];
  const target = document.getElementById("campaignList");
  if (!target) return;
  target.replaceChildren();

  const totals = payload?.totals || {};
  setText("campaignTotal", formatNumber(totals.total || 0));
  setText("campaignDrafts", formatNumber(totals.drafts || 0));
  setText("campaignPending", formatNumber(totals.pending_approval || 0));
  setText("campaignPageCount", campaigns.length + (campaigns.length === 1 ? " plan" : " plans"));

  if (!campaigns.length) {
    const empty = document.createElement("div");
    empty.className = "detail-empty campaign-empty";
    const heading = document.createElement("strong");
    heading.textContent = "No campaign plans yet";
    const paragraph = document.createElement("p");
    paragraph.textContent = "Create your first promotion plan. It will be saved as a draft and will not publish or spend money.";
    empty.append(heading, paragraph);
    target.append(empty);
    return;
  }

  campaigns.forEach((campaign) => {
    const metadata = campaign.metadata && typeof campaign.metadata === "object" ? campaign.metadata : {};
    const card = document.createElement("article");
    card.className = "campaign-record";

    const header = document.createElement("div");
    header.className = "campaign-record-header";
    const titleWrap = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = campaign.name || "Campaign plan";
    const subtitle = document.createElement("p");
    subtitle.textContent = [metadata.channel, campaign.objective].filter(Boolean).join(" · ");
    titleWrap.append(title, subtitle);

    const status = document.createElement("span");
    status.className = "campaign-status campaign-status-" + String(campaign.status || "draft").replaceAll("_", "-");
    status.textContent = campaignStatusLabel(campaign.status);
    header.append(titleWrap, status);

    const dates = document.createElement("div");
    dates.className = "campaign-record-meta";
    dates.textContent = "Dates: " + campaignDate(campaign.starts_at) + " – " + campaignDate(campaign.ends_at) +
      " · Budget: " + campaignMoney(campaign.budget_amount, campaign.budget_currency);

    const details = document.createElement("div");
    details.className = "campaign-record-details";
    if (metadata.audience) {
      const audience = document.createElement("p");
      audience.textContent = "Audience: " + metadata.audience;
      details.append(audience);
    }
    if (metadata.offer) {
      const offer = document.createElement("p");
      offer.textContent = "Offer / brief: " + metadata.offer;
      details.append(offer);
    }

    const metricGrid = document.createElement("div");
    metricGrid.className = "campaign-metrics";
    [
      ["Page views", campaign.page_views],
      ["Product views", campaign.product_views],
      ["Add to cart", campaign.add_to_cart],
      ["Checkout starts", campaign.checkout_starts]
    ].forEach(([label, value]) => {
      const metric = document.createElement("div");
      metric.className = "campaign-metric";
      const number = document.createElement("strong");
      number.textContent = formatNumber(value || 0);
      const caption = document.createElement("span");
      caption.textContent = label;
      metric.append(number, caption);
      metricGrid.append(metric);
    });

    const tracking = document.createElement("div");
    tracking.className = "campaign-tracking";
    const trackingLabel = document.createElement("span");
    trackingLabel.textContent = "UTM tracking link";
    const trackingUrl = document.createElement("a");
    trackingUrl.href = metadata.tracking_url || metadata.landing_page_url || "#";
    trackingUrl.target = "_blank";
    trackingUrl.rel = "noopener noreferrer";
    trackingUrl.textContent = metadata.tracking_url || "Tracking link unavailable";
    tracking.append(trackingLabel, trackingUrl);

    const actions = document.createElement("div");
    actions.className = "campaign-record-actions";
    if (metadata.tracking_url) {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "button button-light campaign-action";
      copy.textContent = "Copy tracking link";
      copy.dataset.campaignCopy = metadata.tracking_url;
      actions.append(copy);
    }
    if (campaign.status === "draft") {
      actions.append(campaignActionButton("Submit for approval", campaign.id, "pending_approval"));
    } else if (campaign.status === "pending_approval") {
      actions.append(
        campaignActionButton("Approve plan", campaign.id, "approved"),
        campaignActionButton("Reject", campaign.id, "rejected", true)
      );
    } else if (campaign.status === "approved") {
      actions.append(
        campaignActionButton("Mark scheduled", campaign.id, "scheduled", true),
        campaignActionButton("Mark running", campaign.id, "active")
      );
    } else if (campaign.status === "scheduled") {
      actions.append(campaignActionButton("Mark running", campaign.id, "active"));
    } else if (campaign.status === "active") {
      actions.append(
        campaignActionButton("Pause", campaign.id, "paused", true),
        campaignActionButton("Mark complete", campaign.id, "completed")
      );
    } else if (campaign.status === "paused") {
      actions.append(
        campaignActionButton("Resume", campaign.id, "active"),
        campaignActionButton("Mark complete", campaign.id, "completed", true)
      );
    }

    card.append(header, dates);
    if (details.childNodes.length) card.append(details);
    card.append(metricGrid, tracking);
    if (actions.childNodes.length) card.append(actions);
    target.append(card);
  });
}

async function loadCampaigns() {
  const target = document.getElementById("campaignList");
  if (!target) return;
  target.replaceChildren();
  const loading = document.createElement("div");
  loading.className = "detail-empty";
  loading.textContent = "Loading campaign plans…";
  target.append(loading);
  try {
    const payload = await campaignApi("/api/campaigns");
    renderCampaigns(payload);
    const note = document.getElementById("campaignReportingNote");
    if (note) note.textContent = payload.reportingNote || "";
  } catch (error) {
    target.replaceChildren();
    const failed = document.createElement("div");
    failed.className = "detail-empty";
    const heading = document.createElement("strong");
    heading.textContent = "Campaign plans could not be loaded";
    const paragraph = document.createElement("p");
    paragraph.textContent = error?.message || "Please refresh and try again.";
    failed.append(heading, paragraph);
    target.append(failed);
  }
}

async function handleCampaignSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const message = document.getElementById("campaignFormMessage");
  if (button) {
    button.disabled = true;
    button.textContent = "Saving draft…";
  }
  if (message) {
    message.textContent = "Saving your campaign plan…";
    message.dataset.state = "loading";
  }
  const values = new FormData(form);
  const payload = {
    name: values.get("campaign_name"),
    channel: values.get("channel"),
    objective: values.get("objective"),
    audience: values.get("audience"),
    offer: values.get("offer"),
    landing_page_url: values.get("landing_page_url"),
    budget_amount: values.get("budget_amount"),
    budget_currency: values.get("budget_currency"),
    starts_at: values.get("starts_at"),
    ends_at: values.get("ends_at")
  };
  try {
    const result = await campaignApi("/api/campaigns", "POST", payload);
    form.reset();
    if (message) {
      message.textContent = "Draft saved. Copy the tracked link into the promotion when it is ready.";
      message.dataset.state = "success";
    }
    showToast("Campaign draft saved.");
    await loadCampaigns();
  } catch (error) {
    const problem = error?.message || "Campaign draft could not be saved.";
    if (message) {
      message.textContent = problem;
      message.dataset.state = "error";
    }
    showToast(problem);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Save campaign draft";
    }
  }
}

async function handleCampaignListClick(event) {
  const copyButton = event.target.closest("[data-campaign-copy]");
  if (copyButton) {
    const value = copyButton.dataset.campaignCopy || "";
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const temporary = document.createElement("textarea");
        temporary.value = value;
        temporary.style.position = "fixed";
        temporary.style.opacity = "0";
        document.body.append(temporary);
        temporary.select();
        document.execCommand("copy");
        temporary.remove();
      }
      showToast("Campaign tracking link copied.");
    } catch {
      showToast("Could not copy the link. Open it and copy the address manually.");
    }
    return;
  }

  const statusButton = event.target.closest("[data-campaign-status]");
  if (!statusButton) return;
  const id = statusButton.dataset.campaignId;
  const nextStatus = statusButton.dataset.campaignStatus;
  if (!id || !nextStatus) return;
  statusButton.disabled = true;
  try {
    await campaignApi("/api/campaigns/" + encodeURIComponent(id), "PATCH", { status: nextStatus });
    showToast("Campaign status updated: " + campaignStatusLabel(nextStatus) + ".");
    await loadCampaigns();
  } catch (error) {
    showToast(error?.message || "Campaign status could not be updated.");
    statusButton.disabled = false;
  }
}

function bindCampaigns() {
  document.getElementById("campaignForm")?.addEventListener("submit", handleCampaignSubmit);
  document.getElementById("campaignList")?.addEventListener("click", handleCampaignListClick);
}

function renderCustomerConversationList(conversations = []) {
  const target = document.getElementById("conversationList");
  if (!target) return;
  target.replaceChildren();

  if (!conversations.length) {
    target.className = "conversation-list";
    const empty = document.createElement("div");
    empty.className = "detail-empty";
    const heading = document.createElement("strong");
    heading.textContent = "No enquiries recorded yet";
    const copy = document.createElement("p");
    copy.textContent = "Add an enquiry above to start a customer conversation.";
    empty.append(heading, copy);
    target.append(empty);
    return;
  }

  target.className = "conversation-list";
  conversations.forEach((conversation) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "conversation-list-item";
    card.classList.toggle("is-active", conversation.id === selectedConversationId);
    card.setAttribute("aria-pressed", String(conversation.id === selectedConversationId));

    const top = document.createElement("div");
    top.className = "conversation-list-top";
    const name = document.createElement("strong");
    name.textContent = conversation.contact_name || conversation.contact_handle || "Customer";
    const channel = document.createElement("span");
    channel.textContent = String(conversation.channel || "other").replaceAll("_", " ");
    top.append(name, channel);

    const snippet = document.createElement("p");
    const latest = (conversation.messages || []).slice(-1)[0];
    snippet.textContent = latest?.body || conversation.subject || "No message yet";

    const bottom = document.createElement("div");
    bottom.className = "conversation-list-bottom";
    const status = document.createElement("span");
    status.textContent = String(conversation.status || "new").replaceAll("_", " ");
    const time = document.createElement("time");
    const date = new Date(conversation.last_message_at || conversation.created_at);
    time.textContent = Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date)
      : "";
    bottom.append(status, time);
    card.append(top, snippet, bottom);
    card.addEventListener("click", () => {
      selectedConversationId = conversation.id;
      renderCustomerEngagement(customerEngagement);
    });
    target.append(card);
  });
}

function renderCustomerConversationThread(conversations = []) {
  const target = document.getElementById("conversationThread");
  const draftButton = document.getElementById("draftReplyButton");
  if (!target) return;
  const conversation = conversations.find((item) => item.id === selectedConversationId);
  target.replaceChildren();

  if (!conversation) {
    setText("threadTitle", "Conversation");
    setText("threadSubtitle", "Select an enquiry from your inbox.");
    if (draftButton) draftButton.disabled = true;
    const empty = document.createElement("div");
    empty.className = "detail-empty";
    const heading = document.createElement("strong");
    heading.textContent = "No conversation selected";
    const copy = document.createElement("p");
    copy.textContent = "Choose a recorded enquiry to review its message history and prepare a reply.";
    empty.append(heading, copy);
    target.append(empty);
    return;
  }

  const displayName = conversation.contact_name || conversation.contact_handle || "Customer";
  setText("threadTitle", displayName);
  setText("threadSubtitle", [conversation.channel, conversation.contact_handle].filter(Boolean).join(" · "));
  if (draftButton) draftButton.disabled = false;

  (conversation.messages || []).forEach((message) => {
    const bubble = document.createElement("article");
    bubble.className = "message-bubble " + (message.direction === "outbound" ? "outbound" : "inbound");
    const heading = document.createElement("div");
    heading.className = "message-bubble-heading";
    const sender = document.createElement("strong");
    sender.textContent = message.direction === "outbound" ? "EMB SPARKLY" : displayName;
    const time = document.createElement("time");
    const date = new Date(message.created_at);
    time.textContent = Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date)
      : "";
    heading.append(sender, time);
    const text = document.createElement("p");
    text.textContent = message.body || "";
    bubble.append(heading, text);

    if (message.direction === "outbound") {
      const state = document.createElement("span");
      state.className = "message-state";
      const states = {
        draft: "Draft",
        pending_approval: "Pending approval · not sent",
        approved: "Approved · not sent",
        rejected: "Rejected",
        sent: "Sent",
        failed: "Send failed"
      };
      state.textContent = states[message.status] || message.status || "Reply";
      bubble.append(state);
      if (message.model_name) {
        const model = document.createElement("span");
        model.className = "message-model";
        model.textContent = "AI model · " + message.model_name;
        bubble.append(model);
      }
    }
    target.append(bubble);
  });

  const hint = document.createElement("p");
  hint.className = "thread-state-note";
  hint.textContent = conversation.status === "drafted"
    ? "A reply draft exists for this conversation. Check the Approvals page before sending it through an authorised channel."
    : "This is a manually recorded conversation. No message has been sent from this workspace.";
  target.append(hint);
}

function renderCustomerApprovalQueue(approvals = []) {
  const target = document.getElementById("approvalQueueContent");
  if (!target) return;
  target.replaceChildren();

  if (!approvals.length) {
    target.className = "approval-queue";
    const empty = document.createElement("div");
    empty.className = "detail-empty";
    const heading = document.createElement("strong");
    heading.textContent = "No customer replies awaiting review";
    const copy = document.createElement("p");
    copy.textContent = "AI-generated replies will appear here after an enquiry is recorded.";
    empty.append(heading, copy);
    target.append(empty);
    return;
  }

  target.className = "approval-queue";
  approvals.forEach((approval) => {
    const card = document.createElement("article");
    card.className = "approval-queue-item";
    const title = document.createElement("strong");
    title.textContent = approval.title || "Customer reply";
    const meta = document.createElement("p");
    meta.className = "approval-queue-meta";
    meta.textContent = [approval.channel, approval.contact_name || approval.contact_handle].filter(Boolean).join(" · ");
    const reply = document.createElement("blockquote");
    reply.textContent = approval.proposed_payload?.reply || "Reply content unavailable";
    const note = document.createElement("p");
    note.className = "approval-queue-note";
    note.textContent = "Approving records your review only. The reply is not sent automatically.";
    const actions = document.createElement("div");
    actions.className = "approval-queue-actions";
    const approve = document.createElement("button");
    approve.type = "button";
    approve.className = "button button-primary";
    approve.dataset.approvalAction = "approve";
    approve.dataset.approvalId = approval.id;
    approve.textContent = "Approve draft";
    const reject = document.createElement("button");
    reject.type = "button";
    reject.className = "button button-light";
    reject.dataset.approvalAction = "reject";
    reject.dataset.approvalId = approval.id;
    reject.textContent = "Reject";
    actions.append(approve, reject);
    card.append(title, meta, reply, note, actions);
    target.append(card);
  });
}

function renderCustomerEngagement(payload) {
  if (!payload) return;
  customerEngagement = payload;
  const conversations = payload.conversations || [];
  if (!conversations.some((item) => item.id === selectedConversationId)) {
    selectedConversationId = conversations[0]?.id || null;
  }
  renderCustomerConversationList(conversations);
  renderCustomerConversationThread(conversations);
  renderCustomerApprovalQueue(payload.approvals || []);
  setText("engagementPageCount", conversations.length + " conversations");
  setText("engagementCount", formatNumber(payload.counts?.new_count || 0));
  setText("inboxSummary", formatNumber(payload.counts?.total || 0) + " open · " + formatNumber(payload.counts?.new_count || 0) + " new");
  setText("engagementPendingReplyCount", formatNumber(payload.counts?.pending_replies || 0) + " awaiting review");
  const aiStatus = document.getElementById("aiDraftAvailability");
  if (aiStatus) {
    aiStatus.textContent = payload.aiAvailable ? "AI Gateway connected" : "AI service unavailable";
    aiStatus.dataset.state = payload.aiAvailable ? "ready" : "unavailable";
  }
}

async function loadCustomerEngagement() {
  const list = document.getElementById("conversationList");
  try {
    const payload = await engagementApi("/api/customer-engagement");
    renderCustomerEngagement(payload);
  } catch (error) {
    console.error("Customer engagement could not load:", error);
    if (list) {
      list.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "detail-empty";
      const heading = document.createElement("strong");
      heading.textContent = "Inbox could not be loaded";
      const copy = document.createElement("p");
      copy.textContent = error?.message || "Please try again.";
      empty.append(heading, copy);
      list.append(empty);
    }
    showToast(error?.message || "Customer engagement could not be loaded.");
  }
}

async function handleEnquirySubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("saveEnquiryButton");
  if (button) {
    button.disabled = true;
    button.textContent = "Saving…";
  }
  try {
    const values = new FormData(form);
    const payload = await engagementApi("/api/customer-engagement/conversations", "POST", {
      channel: values.get("channel"),
      contact_name: values.get("contact_name"),
      contact_handle: values.get("contact_handle"),
      subject: values.get("subject"),
      message: values.get("message")
    });
    selectedConversationId = payload.conversationId;
    form.reset();
    await loadCustomerEngagement();
    showToast("Customer enquiry saved to the inbox.");
    await loadOverview(currentPeriod, { keepPrevious: true });
  } catch (error) {
    showToast(error?.message || "The customer enquiry could not be saved.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "＋ Save enquiry";
    }
  }
}

async function handleDraftReply() {
  const button = document.getElementById("draftReplyButton");
  if (!selectedConversationId || !button) return;
  button.disabled = true;
  button.textContent = "Preparing reply…";
  try {
    await engagementApi("/api/customer-engagement/drafts", "POST", {
      conversation_id: selectedConversationId
    });
    showToast("AI reply prepared and added to Approvals. It has not been sent.");
    await loadCustomerEngagement();
    await loadOverview(currentPeriod, { keepPrevious: true });
  } catch (error) {
    showToast(error?.message || "An AI reply could not be prepared.");
  } finally {
    button.disabled = !selectedConversationId;
    button.textContent = "✦ Draft AI reply";
  }
}

async function handleCustomerApprovalAction(approvalId, decision, button) {
  if (!approvalId || !decision) return;
  if (button) {
    button.disabled = true;
    button.textContent = decision === "approve" ? "Approving…" : "Rejecting…";
  }
  try {
    await engagementApi("/api/approvals/customer-reply", "POST", {
      approval_id: approvalId,
      decision
    });
    showToast(decision === "approve"
      ? "Reply draft approved. It has not been sent."
      : "Reply draft rejected.");
    await loadCustomerEngagement();
    await loadOverview(currentPeriod, { keepPrevious: true });
  } catch (error) {
    showToast(error?.message || "The approval decision could not be saved.");
    if (button) button.disabled = false;
  }
}

function bindCustomerEngagement() {
  document.getElementById("enquiryForm")?.addEventListener("submit", handleEnquirySubmit);
  document.getElementById("draftReplyButton")?.addEventListener("click", handleDraftReply);
  document.getElementById("approvalQueueContent")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-approval-action]");
    if (!button) return;
    handleCustomerApprovalAction(button.dataset.approvalId, button.dataset.approvalAction, button);
  });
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
  document.documentElement.dataset.embGrowthAppStarted = "true";
  if (window.__embGrowthBootWatchdog) {
    window.clearTimeout(window.__embGrowthBootWatchdog);
    delete window.__embGrowthBootWatchdog;
  }
  setDataState("loading", "Dashboard script loaded. Preparing your business workspace…", "STARTING");

  // Bind sign-out before the first network/session check. If Neon Auth is slow,
  // the user can still invoke sign-out instead of waiting for dashboard startup.
  const signOutButton = document.getElementById("signOutButton");
  signOutButton?.addEventListener("click", (event) => {
    event.preventDefault();
    void signOut();
  });

  const hasSession = await requireSession();
  if (!hasSession) return;

  bindNavigation();
  bindCustomerEngagement();
  bindLeadDiscovery();
  bindCampaigns();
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

  document.getElementById("connectMetaButton")?.addEventListener("click", handleMetaAction);
  document.getElementById("syncMetaInsightsButton")?.addEventListener("click", syncMetaInsights);
  document.getElementById("connectGoogleSearchButton")?.addEventListener("click", handleGoogleSearchAction);
  document.getElementById("syncGoogleSearchButton")?.addEventListener("click", syncGoogleSearchConsole);
  document.getElementById("connectButton")?.addEventListener("click", () => navigateTo("connections"));
  document.getElementById("refreshButton")?.addEventListener("click", () => {
    loadOverview(currentPeriod);
    loadPublicLeads();
  });
  document.getElementById("exportButton")?.addEventListener("click", exportReport);

  const dateLabel = document.getElementById("todayLabel");
  if (dateLabel) {
    dateLabel.textContent = new Intl.DateTimeFormat(undefined, {
      weekday: "long", month: "long", day: "numeric", year: "numeric"
    }).format(new Date()).toUpperCase();
  }

  // No service worker is registered for this private, authenticated workspace.
  // This keeps the dashboard shell and authentication modules network-fresh.

  handleMetaOAuthReturn();
  handleGoogleOAuthReturn();
  await loadOverview(30);
  await loadPublicLeads();
}

initDashboard().catch((error) => {
  console.error("Dashboard initialization failed:", error);
  const message = error?.message || "Dashboard could not be initialised.";
  setDataState("error", `Dashboard connection failed: ${message}`, "CONNECTION FAILED");
  showToast(message);
});
