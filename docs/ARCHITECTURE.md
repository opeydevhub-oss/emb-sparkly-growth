# Architecture and delivery plan

## 1. Product boundary

EMB SPARKLY Growth Intelligence is a private business operations and growth workspace. The first version serves one business account. Do not introduce tenant switching, subscriptions, or SaaS billing until those requirements are explicitly decided.

The Growth application is separate from the EMB SPARKLY storefront. It must not replace storefront checkout, modify payment flows, or become a dependency that can break the store.

## 2. Confirmed decisions

- Single business owner account for the initial release.
- AI-generated recommendations and proposed actions require manual approval before external execution.
- Website tracking is lightweight and asynchronous.
- Initial data sources to plan for: Meta/Instagram, Google Search Console, and available website/order data.
- Payment integration remains provider-neutral until the current provider is confirmed.
- Include audit logs, sync recovery, and a backup/recovery plan.
- Build mobile-first and make the workspace installable as a PWA.
- Frontend starts with vanilla HTML, CSS, and JavaScript.
- Neon PostgreSQL is the database.
- Target application domain: `growth.embsparkly.com`.

## 3. System shape

```text
Phone / Desktop browser
        |
        v
Growth PWA (static frontend)
        |
        v
Authenticated server-side API
        |-----------------------------|
        v              v              v
 Neon PostgreSQL   Gemini API   External APIs
                                   |-- Meta
                                   |-- Google Search Console
                                   |-- Storefront/order source
```

The browser must never connect to PostgreSQL with an owner credential. All privileged reads, writes, integrations, and AI requests go through authenticated server-side endpoints. Neon Functions are a candidate backend runtime and must be enabled and configured before deployment; the frontend host is a separate decision.

## 4. Data handling

The initial Neon database includes 19 tables:

- Business configuration: `business_settings`, `owner_profiles`
- Connections and sync: `connected_accounts`, `integration_sync_logs`
- Commerce: `products`, `orders`, `order_items`
- Storefront measurement: `website_events`
- Marketing: `marketing_channels`, `campaigns`, `campaign_assets`
- Growth workflow: `opportunities`, `growth_tasks`, `ai_insights`, `approval_requests`
- Search and experiments: `search_metrics`, `experiments`, `experiment_results`
- Audit: `activity_logs`

This is the starting data model, not permission to collect every possible customer attribute. Collect the minimum data needed for a clear business purpose. Avoid storing payment-card data or raw credentials.

## 5. Security requirements before live data

- Implement real authentication before exposing any business data.
- Enforce owner authorization on every server endpoint.
- Keep database URLs, OAuth tokens, refresh tokens, and Gemini keys server-side.
- Store integration tokens using an appropriate encrypted secret-management approach. Do not treat plain text columns as secure token storage.
- Validate and limit all incoming event payloads.
- Deduplicate webhook and sync events.
- Do not trust browser-supplied order totals or payment state.
- Add request limits, safe error messages, and audit records.
- Restrict CORS to the deployed application origin.
- Use HTTPS in production.
- Review privacy, consent, and retention requirements before enabling storefront analytics.

## 6. Storefront tracking contract

Tracking must be a small asynchronous enhancement, not a checkout integration.

- Load without blocking page rendering.
- Do not intercept checkout or payment events.
- Do not collect payment details, passwords, or form contents.
- Do not send customer names, email addresses, phone numbers, or addresses unless there is a separate, justified and approved integration.
- Queue only a small set of useful events (for example page view, product view, add-to-cart, and checkout-start) and send them through a server endpoint.
- If the tracking endpoint is unavailable, the storefront must continue normally.
- Test page performance and checkout behaviour before and after adding the snippet.

## 7. AI and approvals

AI insights should be stored with the model identifier, time generated, a concise input summary, and a confidence value where meaningful. AI output is advisory and must be reviewed.

Any action that affects customers, campaigns, social accounts, pricing, budgets, or the public website must create an approval request. Only an authenticated owner can approve it. Record the approver, decision, execution status, and result. No silent publishing, messaging, spending, or content changes.

## 8. Delivery sequence

### Phase 1 — Foundation
- Repository structure and responsive dashboard shell.
- Authentication and owner-only access.
- Server-side API foundation and secret configuration.
- Database migration files kept in source control.

### Phase 2 — Reliable data
- Business profile and settings.
- Integration connection records and sync logs.
- Meta and Google Search Console connection flows.
- Storefront event endpoint and safe tracking snippet.
- Order/product import only after storefront platform and source are confirmed.

### Phase 3 — Growth workspace
- Overview metrics and trends.
- Market and opportunity workspace.
- Campaign workbench and content assets.
- AI insights and approval centre.
- Search intelligence, reports, and experiments.

### Phase 4 — Production readiness
- PWA install/offline checks.
- Error monitoring and operational logs.
- Backup and recovery drill.
- Performance and security review.
- Production hosting and `growth.embsparkly.com` DNS setup.

## 9. Open items — do not guess

- Confirm the storefront platform and order source before building order sync.
- Confirm which Meta assets/accounts are authorized for integration.
- Confirm the Google Search Console property and access.
- Confirm the payment provider only if payment reconciliation becomes part of the scope.
- Select frontend hosting and review costs before deployment.
- Confirm ad budget and business goals before generating budget recommendations.
