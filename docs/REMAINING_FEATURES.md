# Remaining feature delivery and external gates

This document separates code work that can be completed in the current repository from capabilities that require business-owner permissions, provider approval, or changes outside this repository. A feature is not complete merely because a UI control exists.

## Already implemented in the current application

- Owner-authenticated Neon API and private dashboard.
- Read-only Meta Page and Instagram insights sync.
- Google Search Console sync.
- Storefront page-view, product-view, add-to-cart, checkout-start and WhatsApp-link-click events.
- Supabase order/status sync into Neon, including campaign UTM fields when supplied by the storefront.
- Campaign UTM event reporting and order-level paid-order/revenue attribution when synced orders preserve the campaign tag.
- Public-web lead discovery and a manually reviewed prospect pipeline.
- Manual customer enquiry capture, reply drafting and approval records. Replies are not sent by the dashboard.
- Zero-cost rule-based Growth Signals generation.
- PWA shell and online-only authenticated API data.

## Remaining features and what blocks activation

| Feature | Current state | What is required before implementation/activation |
| --- | --- | --- |
| Storefront and campaign-form lead capture | Not connected | Confirm the exact storefront form(s), data fields, consent wording, retention policy and where the form should appear. Add a rate-limited, abuse-resistant intake path and an owner-reviewed privacy scope before collecting contact details. |
| Automatic Meta enquiry ingestion | Not connected | Meta app review and approved messaging/webhook permissions for the exact Page and Instagram professional account; verify webhook subscription and token lifecycle. The existing Meta integration is insights-only. |
| Instagram and Facebook message sending | Disabled by design | Explicit business-owner authorisation, approved Meta messaging permissions, supported account eligibility and a human approval/send workflow. Do not reuse read-only insights tokens. |
| WhatsApp message ingestion/sending | Not connected | A verified WhatsApp Business Platform setup, authorised phone number, business account, approved webhook and applicable template/consent rules. A WhatsApp click metric is not a WhatsApp conversation. |
| Social publishing and advertising-spend reporting | Not connected | Approved publishing/ads permissions, the correct business assets, a separate owner approval for each public action, and an explicitly confirmed advertising budget. Do not infer spend or publishing access from Insights access. |
| Broader AI action execution | Advisory-only today | Define the exact permitted actions and their risk levels first. Any action affecting customers, public content, prices, budgets or the storefront must remain approval-gated, auditable and separately authorised. No paid AI service is required for the existing rules engine. |
| Custom dashboard domain | GitHub Pages URL remains active | DNS access for `growth.embsparkly.com`, GitHub Pages custom-domain configuration and HTTPS certificate verification. Do not add a CNAME or change DNS until the owner confirms control of the domain and is ready to switch. |
| Live public lead search | Code is present; provider key is required | Add `TAVILY_API_KEY` as a GitHub Actions repository secret and deploy the API. Keep to the free allowance; do not upgrade or expose the key in frontend code. |

## Campaign attribution boundary

The campaign API already joins website events and synced Supabase orders by the campaign's `utm_campaign` value. It reports paid orders and revenue only when the order sync supplies that same tag and the store source reports a confirmed paid status. It does not infer historical attribution, Meta ad spend, impressions, or campaign effectiveness from untagged orders. No particular payment provider is assumed.

## Safe implementation order

1. Keep the currently working integrations stable and verify the existing lead-search provider configuration.
2. Confirm the storefront form and privacy requirements before adding customer-data capture.
3. Complete provider permission/app-review steps before enabling social messaging or publishing.
4. Add action adapters only behind explicit approval and audit logging.
5. Configure the custom domain only after DNS ownership and cutover readiness are confirmed.
6. Run the repository smoke tests and production build, then perform the authenticated browser test matrix documented in the project handover.

## Regression checks

Run:

```bash
npm test
npm run build
```

The smoke tests cover navigation/view integrity, the Growth Signals action route, lead discovery and manual pipeline updates, the manual-only customer reply boundary, UTM-linked paid-order attribution, order-sync idempotency, server-side secret placement and the PWA service-worker cache boundary.

These automated checks are source-level regression checks, not a substitute for live browser testing against Neon Auth, the production API, Meta, Google Search Console or the EMB SPARKLY storefront.
