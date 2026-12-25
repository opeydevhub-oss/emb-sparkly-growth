import { getJWTToken } from "./auth.js";

const apiUrl = (import.meta.env.VITE_GROWTH_API_URL || "").replace(/\/+$/, "");
const form = document.getElementById("retentionDraftForm");

if (form) {
  const templates = {
    seasonal: "Merry Christmas from EMB Sparkly! Thank you for being part of our community. Wishing you a beautiful festive season. Explore our latest styles at https://embsparkly.com/",
    comeback: "Hi {first_name}, we've missed you at EMB Sparkly! Take a look at our latest styles and see what's new: https://embsparkly.com/ Reply STOP to opt out.",
    new_arrivals: "New arrivals are here at EMB Sparkly! Discover fresh styles selected for you: https://embsparkly.com/ Reply STOP to opt out.",
    birthday: "Happy birthday, {first_name}! Everyone at EMB Sparkly wishes you a wonderful year ahead. Thank you for being part of our community.",
    custom: "Hello {first_name}, here's the latest from EMB Sparkly: https://embsparkly.com/ Reply STOP to opt out."
  };
  const message = form.elements.message;
  const queue = document.getElementById("retentionApprovalQueue");
  const formNote = document.getElementById("retentionFormMessage");
  const count = document.getElementById("retentionCharCount");
  let drafts = [];

  async function api(path, options = {}) {
    if (!apiUrl) throw new Error("The Growth Intelligence API address is not configured.");
    const token = await getJWTToken();
    if (!token) throw new Error("Sign in again to manage customer retention.");
    const response = await fetch(apiUrl + path, {
      method: options.method || "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      cache: "no-store"
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Customer retention request failed (" + response.status + ").");
    return payload;
  }

  function setCount() {
    if (count) count.textContent = String(message.value.length);
  }

  function makeEmpty() {
    const empty = document.createElement("div");
    empty.className = "retention-empty";
    const strong = document.createElement("strong");
    strong.textContent = "No campaigns yet";
    const p = document.createElement("p");
    p.textContent = "Your prepared messages will appear here for review.";
    empty.append(strong, p);
    return empty;
  }

  function renderAnalytics() {
    const svg = document.getElementById("retentionActivityChart");
    const purposeRoot = document.getElementById("retentionPurposeChart");
    if (!svg || !purposeRoot) return;
    const NS = "http://www.w3.org/2000/svg";
    const make = (tag, attrs = {}, parent = svg) => {
      const node = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
      parent.append(node);
      return node;
    };
    const now = new Date();
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now);
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - (6 - index));
      return date;
    });
    const counts = days.map((day) => drafts.filter((draft) => {
      if (!draft.created_at) return false;
      const created = new Date(draft.created_at);
      return !Number.isNaN(created.getTime()) && created >= day && created < new Date(day.getTime() + 86400000);
    }).length);
    const total = counts.reduce((sum, value) => sum + value, 0);
    const max = Math.max(1, ...counts);
    svg.replaceChildren();
    [0, 1, 2, 3].forEach((step) => {
      const y = 20 + step * 48;
      make("line", { x1: 42, y1: y, x2: 620, y2: y, stroke: "currentColor", "stroke-opacity": ".12", "stroke-dasharray": "3 5" });
      const label = make("text", { x: 30, y: y + 4, "text-anchor": "end", fill: "currentColor", "font-size": "10" });
      label.textContent = String(Math.ceil(max * (3 - step) / 3));
    });
    const points = counts.map((value, index) => ({
      x: 54 + index * 92,
      y: 164 - (value / max) * 128
    }));
    make("path", { d: "M " + points.map((point) => point.x + " " + point.y).join(" L "), fill: "none", stroke: "#315d47", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" });
    points.forEach((point, index) => {
      make("circle", { cx: point.x, cy: point.y, r: "5", fill: "#b99555", stroke: "#fffdf8", "stroke-width": "2" });
      const label = make("text", { x: point.x, y: 198, "text-anchor": "middle", fill: "currentColor", "font-size": "10" });
      label.textContent = days[index].toLocaleDateString(undefined, { weekday: "short" });
      const value = make("text", { x: point.x, y: point.y - 12, "text-anchor": "middle", fill: "currentColor", "font-size": "10", "font-weight": "700" });
      value.textContent = String(counts[index]);
    });
    const activityTotal = document.getElementById("retentionActivityTotal");
    if (activityTotal) activityTotal.textContent = total + (total === 1 ? " draft" : " drafts");
    const purposeNames = { seasonal: "Seasonal", comeback: "Win-back", new_arrivals: "New arrivals", birthday: "Birthday", custom: "Custom" };
    const purposeCounts = {};
    drafts.forEach((draft) => {
      const purpose = draft.proposed_payload?.purpose || "custom";
      purposeCounts[purpose] = (purposeCounts[purpose] || 0) + 1;
    });
    const purposes = Object.entries(purposeCounts).sort((a, b) => b[1] - a[1]);
    purposeRoot.replaceChildren();
    if (!purposes.length) {
      const empty = document.createElement("div");
      empty.className = "retention-chart-empty";
      empty.textContent = "Your campaign purpose breakdown will appear after you save your first draft.";
      purposeRoot.append(empty);
    } else {
      purposes.forEach(([purpose, value], index) => {
        const row = document.createElement("div");
        row.className = "retention-purpose-row";
        const label = document.createElement("div");
        label.className = "retention-purpose-label";
        const name = document.createElement("span");
        name.textContent = purposeNames[purpose] || purpose.replaceAll("_", " ");
        const amount = document.createElement("strong");
        amount.textContent = String(value);
        label.append(name, amount);
        const track = document.createElement("div");
        track.className = "retention-purpose-track";
        const fill = document.createElement("span");
        fill.style.width = (value / drafts.length * 100) + "%";
        fill.style.setProperty("--purpose-index", String(index));
        track.append(fill);
        row.append(label, track);
        purposeRoot.append(row);
      });
    }
    const statuses = ["pending", "approved", "rejected"];
    statuses.forEach((status) => {
      const target = document.getElementById("retentionChart" + status.charAt(0).toUpperCase() + status.slice(1));
      if (target) target.textContent = String(drafts.filter((draft) => (draft.status || "pending") === status).length);
    });
  }

  function render() {
    renderAnalytics();
    queue.replaceChildren();
    if (!drafts.length) queue.append(makeEmpty());
    drafts.forEach((draft) => {
      const payload = draft.proposed_payload || {};
      const state = draft.status || "pending";
      const card = document.createElement("article");
      card.className = "retention-draft";
      const top = document.createElement("div");
      top.className = "retention-draft-top";
      const info = document.createElement("div");
      const title = document.createElement("h4");
      title.textContent = draft.title || payload.campaign || "SMS campaign";
      const meta = document.createElement("div");
      meta.className = "retention-draft-meta";
      meta.textContent = [payload.purpose, payload.audience, draft.created_at ? new Date(draft.created_at).toLocaleString() : ""].filter(Boolean).join(" · ");
      info.append(title, meta);
      const status = document.createElement("span");
      status.className = "retention-draft-status" + (state === "approved" ? " approved" : state === "rejected" ? " rejected" : "");
      status.textContent = state === "pending" ? "Awaiting approval" : state.charAt(0).toUpperCase() + state.slice(1);
      top.append(info, status);
      const body = document.createElement("p");
      body.className = "retention-draft-message";
      body.textContent = payload.message || "";
      card.append(top, body);
      if (state === "pending") {
        const actions = document.createElement("div");
        actions.className = "retention-draft-actions";
        [["Approve", "approve"], ["Reject", "reject"]].forEach(([label, decision]) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "button " + (decision === "approve" ? "button-primary" : "button-light");
          button.textContent = label;
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await api("/api/approvals/customer-sms", { method: "POST", body: { approval_id: draft.id, decision } });
              formNote.textContent = decision === "approve"
                ? "Approval recorded. No SMS was sent."
                : "Draft rejected. No SMS was sent.";
              await loadDrafts();
            } catch (error) {
              button.disabled = false;
              formNote.textContent = error.message;
            }
          });
          actions.append(button);
        });
        card.append(actions);
      } else {
        const note = document.createElement("p");
        note.className = "retention-preview-note";
        note.textContent = "Review decision recorded · no SMS was sent.";
        card.append(note);
      }
      queue.append(card);
    });
    const pending = drafts.filter((draft) => draft.status === "pending").length;
    const campaignCount = document.getElementById("retentionCampaignCount");
    if (campaignCount) campaignCount.textContent = drafts.length + (drafts.length === 1 ? " draft" : " drafts");
    const draftCount = document.getElementById("retentionDraftCount");
    if (draftCount) draftCount.textContent = String(drafts.length);
    const pendingCount = document.getElementById("retentionPending");
    if (pendingCount) pendingCount.textContent = String(pending);
    const sidebarCount = document.getElementById("retentionPendingCount");
    if (sidebarCount) sidebarCount.textContent = String(pending);
  }

  async function loadDrafts() {
    const refresh = document.getElementById("retentionRefreshButton");
    if (refresh) refresh.disabled = true;
    try {
      const result = await api("/api/customer-retention/drafts");
      drafts = Array.isArray(result.drafts) ? result.drafts : [];
      render();
      formNote.textContent = "Campaign drafts are synced with Growth Intelligence. Approval does not send SMS.";
    } catch (error) {
      formNote.textContent = error.message + " Saved campaign history could not be refreshed.";
    } finally {
      if (refresh) refresh.disabled = false;
    }
  }

  function prepare(purpose, campaign) {
    form.elements.purpose.value = purpose;
    form.elements.campaign.value = campaign;
    message.value = templates[purpose] || templates.custom;
    setCount();
    document.getElementById("retentionComposer")?.scrollIntoView({ behavior: "smooth", block: "start" });
    message.focus();
  }

  message.addEventListener("input", setCount);
  document.getElementById("retentionTemplateButton")?.addEventListener("click", () => {
    message.value = templates[form.elements.purpose.value] || templates.custom;
    setCount();
  });
  document.getElementById("retentionComposeButton")?.addEventListener("click", () => {
    document.getElementById("retentionComposer")?.scrollIntoView({ behavior: "smooth", block: "start" });
    form.elements.campaign.focus();
  });
  document.getElementById("retentionComposeFromFlows")?.addEventListener("click", () => {
    document.getElementById("retentionComposer")?.scrollIntoView({ behavior: "smooth", block: "start" });
    form.elements.campaign.focus();
  });
  document.getElementById("retentionQuickSeasonal")?.addEventListener("click", () => prepare("seasonal", "Seasonal appreciation"));
  document.getElementById("retentionQuickWinback")?.addEventListener("click", () => prepare("comeback", "Customer win-back"));
  document.getElementById("retentionQuickBirthday")?.addEventListener("click", () => prepare("birthday", "Birthday wishes"));
  document.getElementById("retentionRefreshButton")?.addEventListener("click", loadDrafts);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const draft = {
      campaign: String(values.get("campaign") || "").trim(),
      purpose: String(values.get("purpose") || ""),
      audience: String(values.get("audience") || ""),
      message: String(values.get("message") || "").trim()
    };
    if (!draft.campaign || !draft.message) return;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    formNote.textContent = "Saving campaign securely for approval…";
    try {
      await api("/api/customer-retention/drafts", { method: "POST", body: draft });
      form.reset();
      setCount();
      formNote.textContent = "Draft saved to Neon for your review. No SMS was sent.";
      await loadDrafts();
    } catch (error) {
      formNote.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  setCount();
  loadDrafts();
}
