import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [html, app, backend, worker] = await Promise.all([
  read("../index.html"),
  read("../assets/js/app.js"),
  read("../backend/index.mjs"),
  read("../service-worker.js")
]);

test("all primary workspace navigation targets exist", () => {
  const links = [...html.matchAll(/data-view-link="([^"]+)"/g)].map((match) => match[1]);
  const views = new Set([...html.matchAll(/data-view="([^"]+)"/g)].map((match) => match[1]));
  for (const link of new Set(links)) assert.ok(views.has(link), `Missing workspace view: ${link}`);
  for (const required of ["overview", "opportunities", "engagement", "campaigns", "website", "search", "insights", "connections"]) {
    assert.ok(views.has(required), `Missing required workspace section: ${required}`);
  }
});

test("growth analysis button is wired to the owner-authenticated analysis endpoint", () => {
  assert.match(html, /id="generateInsightsButton"/);
  assert.match(app, /generateInsightsButton[^\n]*addEventListener\("click", generateGrowthInsights\)/);
  assert.match(app, /\/api\/ai\/insights\/generate/);
  assert.match(backend, /url\.pathname === "\/api\/ai\/insights\/generate"/);
  assert.match(backend, /async function handleGrowthInsightsGenerate\(request\)[\s\S]*?getEngagementOwner\(request\)/);
});

test("lead discovery supports saved prospects, discovery, and manual pipeline updates", () => {
  assert.match(app, /\/api\/leads\?limit=150/);
  assert.match(app, /\/api\/leads\/discover/);
  assert.match(app, /\/api\/leads\/update/);
  assert.match(backend, /url\.pathname === "\/api\/leads\/discover"/);
  assert.match(backend, /url\.pathname === "\/api\/leads\/update"/);
  assert.match(backend, /canonical_url/);
});

test("customer replies remain manual and approval-gated", () => {
  assert.match(backend, /messagingMode: "manual_only"/);
  assert.match(backend, /\/api\/customer-engagement\/drafts/);
  assert.match(backend, /\/api\/approvals\/customer-reply/);
  assert.match(backend, /Pending approval|pending_approval/);
  assert.doesNotMatch(backend, /url\.pathname === "\/api\/customer-engagement\/send"/);
});

test("campaign tracking ties events and synced paid orders to the campaign UTM tag", () => {
  assert.match(backend, /metadata->>'utm_campaign'/);
  assert.match(backend, /payment_status = 'paid'/);
  assert.match(backend, /handleCampaignCreate/);
  assert.match(backend, /handleCampaignStatusUpdate/);
  assert.match(backend, /handleSupabaseOrderSync/);
  assert.match(backend, /ON CONFLICT \(external_order_id\) DO UPDATE/);
});

test("integration credentials stay server-side and static caching excludes authenticated API data", () => {
  assert.doesNotMatch(app, /(?:import\.meta\.env|process\.env)\.TAVILY_API_KEY|const\s+TAVILY_API_KEY/);
  assert.match(backend, /TAVILY_API_KEY/);
  assert.match(backend, /SUPABASE_ORDER_SYNC_SECRET/);
  assert.doesNotMatch(worker, /\/api\//);
  assert.match(worker, /network-first|Network-first|network first/i);
});

test("review release hides inactive controls and avoids misleading labels", () => {
  assert.doesNotMatch(html, /aria-label="Notifications"/);
  assert.doesNotMatch(html, /class="profile-menu"/);
  assert.match(html, /Open Growth Signals/);
  assert.doesNotMatch(html, /Open AI insights/);
  const freshness = html.match(/<select name="freshness">([\s\S]*?)<\/select>/)?.[1] || "";
  assert.equal((freshness.match(/value="pm"/g) || []).length, 1);
});

test("customer retention drafts are owner-authenticated, validated, and stored as pending only", () => {
  assert.match(html, /data-view="retention"/);
  assert.match(html, /id="retentionDraftForm"/);
  assert.match(app, /retention/);
  assert.match(backend, /url\.pathname === "\/api\/customer-retention\/drafts" && \["GET", "POST"\]\.includes\(request\.method\)/);
  assert.match(backend, /async function handleRetentionDrafts\(request\)[\s\S]*?getEngagementOwner\(request\)/);
  assert.match(backend, /\["seasonal","comeback","new_arrivals","birthday","custom"\]/);
  assert.match(backend, /\["all_consented","returning","inactive","recent","birthday"\]/);
  assert.match(backend, /'customer_sms',[\s\S]*?'pending'/);
  assert.match(backend, /execution_mode: "manual_only"/);
});

test("customer SMS review decisions are transactional and audited without sending", () => {
  assert.match(backend, /url\.pathname === "\/api\/approvals\/customer-sms" && request\.method === "POST"/);
  assert.match(backend, /async function handleRetentionApproval\(request\)[\s\S]*?getEngagementOwner\(request\)/);
  assert.match(backend, /await client\.query\("BEGIN"\)[\s\S]*?customer_sms'[\s\S]*?await client\.query\("COMMIT"\)/);
  assert.match(backend, /INSERT INTO activity_logs[\s\S]*?customer_sms_/);
  assert.match(backend, /Review recorded\. Sending remains disabled\./);
  assert.doesNotMatch(backend, /url\.pathname === "\/api\/customer-retention\/send"/);
  assert.doesNotMatch(backend, /url\.pathname === "\/api\/approvals\/customer-sms\/send"/);
});

test("customer retention interface saves drafts and clearly reports that approval never sends SMS", async () => {
  const retention = await read("../assets/js/customer-retention.js");
  assert.match(retention, /\/api\/customer-retention\/drafts/);
  assert.match(retention, /\/api\/approvals\/customer-sms/);
  assert.match(retention, /Draft saved to Neon for your review\. No SMS was sent\./);
  assert.match(retention, /Approval recorded\. No SMS was sent\./);
  assert.match(retention, /Draft rejected\. No SMS was sent\./);
});
