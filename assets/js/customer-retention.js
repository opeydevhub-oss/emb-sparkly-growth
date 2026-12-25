import { getJWTToken } from "./auth.js";

const apiUrl = (import.meta.env.VITE_GROWTH_API_URL || "").replace(/\/+$/, "");
const form = document.getElementById("retentionDraftForm");

if (form) {
  const templates = {
    seasonal: "Merry Christmas from EMB Sparkly! Thank you for being part of our community. Wishing you a beautiful festive season. Explore our latest styles at https://embsparkly.com/",
    comeback: "Hi {first_name}, we've missed you at EMB Sparkly! Take a look at our latest styles and see what's new: https://embsparkly.com/ Reply STOP to opt out.",
    new_arrivals: "New arrivals are here at EMB Sparkly! Discover fresh styles selected for you: https://embsparkly.com/ Reply STOP to opt out.",
    birthday: "Happy birthday, {first_name}! Everyone at EMB Sparkly wishes you a wonderful year ahead. Thank you for being part of our community."
  };
  const message = form.elements.message;
  const queue = document.getElementById("retentionApprovalQueue");
  const formNote = document.getElementById("retentionFormMessage");
  const count = document.getElementById("retentionCharCount");
  let drafts = [];

  async function api(path, options = {}) {
    if (!apiUrl) throw new Error("The Growth Intelligence API address is not configured.");
    const token = await getJWTToken();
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

  function updateCount() {
    if (count) count.textContent = String(message.value.length);
  }

  function render() {
    queue.replaceChildren();
    if (!drafts.length) {
      const empty = document.createElement("div");
      empty.className = "detail-empty";
      const strong = document.createElement("strong");
      strong.textContent = "No saved drafts yet";
      const p = document.createElement("p");
      p.textContent = "Prepared messages will appear here for review.";
      empty.append(strong, p);
      queue.append(empty);
    }
    drafts.forEach((draft) => {
      const payload = draft.proposed_payload || {};
      const statusValue = draft.status || "pending";
      const statusLabel = statusValue === "pending" ? "Awaiting review" : statusValue.charAt(0).toUpperCase() + statusValue.slice(1);
      const card = document.createElement("article");
      card.className = "retention-draft";
      const top = document.createElement("div");
      top.className = "retention-draft-top";
      const info = document.createElement("div");
      const title = document.createElement("h4");
      title.textContent = draft.title || payload.campaign || "SMS draft";
      const meta = document.createElement("div");
      meta.className = "retention-draft-meta";
      meta.textContent = [payload.purpose, payload.audience, draft.created_at ? new Date(draft.created_at).toLocaleString() : ""].filter(Boolean).join(" · ");
      info.append(title, meta);
      const status = document.createElement("span");
      status.className = "retention-draft-status" + (statusValue === "approved" ? " approved" : statusValue === "rejected" ? " rejected" : "");
      status.textContent = statusLabel;
      top.append(info, status);
      const body = document.createElement("p");
      body.className = "retention-draft-message";
      body.textContent = payload.message || "";
      card.append(top, body);
      if (statusValue === "pending") {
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
              formNote.textContent = decision === "approve" ? "Approval recorded. No SMS was sent." : "Draft rejected. No SMS was sent.";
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
        note.textContent = "Review recorded · no SMS has been sent.";
        card.append(note);
      }
      queue.append(card);
    });
    const pending = drafts.filter((draft) => draft.status === "pending").length;
    document.getElementById("retentionDraftCount").textContent = String(drafts.length);
    document.getElementById("retentionPending").textContent = String(pending);
    document.getElementById("retentionPendingCount").textContent = String(pending);
  }

  async function loadDrafts() {
    try {
      const result = await api("/api/customer-retention/drafts");
      drafts = Array.isArray(result.drafts) ? result.drafts : [];
      render();
      formNote.textContent = "Saved drafts are synced with Growth Intelligence. Sending is disabled.";
    } catch (error) {
      formNote.textContent = error.message + " Drafts cannot be loaded until the updated API is deployed.";
    }
  }

  message.addEventListener("input", updateCount);
  document.getElementById("retentionTemplateButton")?.addEventListener("click", () => {
    const purpose = form.elements.purpose.value;
    message.value = templates[purpose] || "Hello {first_name}, here's the latest from EMB Sparkly: https://embsparkly.com/ Reply STOP to opt out.";
    updateCount();
  });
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
    formNote.textContent = "Saving draft securely…";
    try {
      await api("/api/customer-retention/drafts", { method: "POST", body: draft });
      form.reset();
      updateCount();
      formNote.textContent = "Draft saved to Neon for your review. No SMS was sent.";
      await loadDrafts();
    } catch (error) {
      formNote.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  updateCount();
  loadDrafts();
}
