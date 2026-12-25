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

  function render() {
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
                ? "Approval recorded. Delivery remains locked until SMS setup is complete."
                : "Campaign rejected. No message was sent.";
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
      formNote.textContent = "Campaign saved. It is now waiting for your review; no SMS was sent.";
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
