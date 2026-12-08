# EMB SPARKLY Growth Intelligence

A private, mobile-first growth workspace for EMB SPARKLY. The platform is intended to connect customer acquisition, customer enquiries, storefront activity, order performance, search visibility and social performance. Customer replies remain the social media manager’s responsibility.

## Current production status

- [x] Neon PostgreSQL database and secure owner-authenticated API
- [x] Responsive dashboard and production GitHub Pages deployment
- [x] Meta connection for Facebook Page and Instagram insights (read-only)
- [x] Google Search Console connection for the EMB SPARKLY website
- [x] First-party storefront events for page views, product views, add-to-cart and checkout starts
- [x] Historical order import and automatic future order/status synchronisation from Supabase
- [x] Customer engagement inbox for manually recorded enquiries
- [ ] Automated customer-lead capture from the storefront, Meta messages and campaign forms
- [ ] Direct Instagram, Facebook Messenger and WhatsApp messaging permissions and sending
- [ ] Automatic enquiry ingestion from social messaging channels
- [x] Public-web prospect discovery API and lead pipeline (requires a Tavily Search API key)
- [x] Campaign planning, owner approval states and UTM-tagged website-event reporting
- [ ] Platform publishing and advertising-spend reporting (requires separately approved Meta permissions and an owner-approved budget)\n- [x] UTM-linked order and paid-revenue attribution from synced store records when the source order preserves campaign tags
- [x] Owner-triggered zero-cost, rule-based growth analysis from connected Meta, Search Console, storefront and order aggregates (advisory only)
- [ ] Broader AI action execution workflows beyond the existing manual campaign and customer-reply approval steps
- [x] Installable PWA shell with network-first static assets; authenticated API data remains online-only
- [ ] Custom dashboard domain

The dashboard uses connected production data for the integrations that are live. Modules marked as pending are not presented as completed capabilities. No sample business metrics are used as real figures.

The Campaigns workspace creates internal campaign briefs, approval states and tracked EMB SPARKLY landing-page URLs. Website-event reporting counts UTM-tagged page views, product views, add-to-cart clicks, checkout starts and WhatsApp contact-link clicks. A contact-link click is not a confirmed message or conversation. It does not publish social posts, launch ads, spend budgets, or claim order-level revenue attribution.

The Growth Signals workspace can generate up to three advisory recommendations on demand using a deterministic, zero-cost rules engine and connected Meta, Google Search Console, storefront and order aggregates. Test campaigns are excluded from both the Growth Signals input and the Overview visit count. Recommendations are stored for owner review; generation never publishes, messages customers, changes the storefront, or spends money. It requires an owner-authenticated session but does not require paid AI Gateway credits.

## Customer engagement boundaries

Customer enquiries can currently be recorded manually in the private workspace. The inbox can prepare conservative, zero-cost reply suggestions from the latest recorded message and save them for review; the social media manager still checks and uses the original channel. No customer messages are sent by the dashboard. The existing Meta integration is read-only: it imports Facebook and Instagram insights but does not ingest messages, publish content or manage advertising.

The Lead discovery workspace searches a licensed public web index for publicly indexed pages matching explicit buying-interest language. It searches worldwide public Facebook, Instagram, Reddit and wider web results for direct buying requests, shop recommendations and unmet product-demand signals. It saves source links and snippets, scores likely intent, deduplicates URLs and supports manual qualification, contact tracking and conversion stages. Live discovery requires `TAVILY_API_KEY` to be configured as a production API secret. Results remain unverified until a person opens the original page and checks the context. The service does not read private posts or hidden comments, harvest personal contact details, or send outreach messages. See [the setup guide](docs/LEAD_DISCOVERY_SETUP.md) for where to create the key, where to store it in GitHub Actions, and how to deploy it to Neon.

## Product principles

1. **One business first:** the first release is for EMB SPARKLY and its owner, not a multi-tenant SaaS.
2. **Human ownership:** the social media manager handles customer replies. Any public publishing, spending or account change requires explicit business-owner approval and a separately authorised connection.
3. **Protect the storefront:** tracking is asynchronous and minimal; it does not block checkout or capture form/payment details.
4. **Keep secrets server-side:** database credentials, Meta tokens, Google credentials and provider API tokens must never be placed in browser code or committed to Git.
5. **Provider-neutral commerce:** store orders are read from the connected Supabase project and synchronised to the Growth database without copying customer contact fields.
6. **Mobile-first PWA:** the workspace should work well on phones and be installable.
7. **Auditable operations:** syncs, approvals, failures and important changes should be logged.

## Technology direction

- Frontend: vanilla HTML, CSS and JavaScript with Vite.
- Database: Neon PostgreSQL.
- Store backend: existing Supabase order database, synchronised to Neon through an authenticated server-side endpoint.
- Backend: authenticated Neon Function.
- Search: Tavily Search API for licensed public-web discovery. Search results are candidate signals; human review is required before contact.
- AI: not required for lead scoring or customer replies. Growth recommendations should be evidence-based.
- Integrations: read-only Meta insights, Google Search Console, storefront events and store orders.
- Hosting: GitHub Pages for the dashboard and Neon Functions for the API.
- Domain target: `growth.embsparkly.com`.

## Run locally

1. Install the current Node.js LTS release.
2. Clone this private repository with GitHub Desktop and open the folder in VS Code.
3. Copy `.env.example` to `.env.local`.
4. In the VS Code terminal, run:

   ```bash
   npm install
   npm run dev
   ```

5. Open `http://localhost:5173`.

The dashboard requires a verified Neon Auth owner session. The API checks the owner role server-side before returning business and customer-enquiry data.

## Security

Never commit `.env`, database connection strings, OAuth tokens, API keys, customer information or production exports. Use environment variables and server-side secret storage for all credentials. The Growth database stores only the order/product summary needed for analytics, not customer contact fields.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the system boundaries and [docs/REMAINING_FEATURES.md](docs/REMAINING_FEATURES.md) for implementation status, external prerequisites and acceptance checks. Run `npm test` and `npm run build` before merging changes.
