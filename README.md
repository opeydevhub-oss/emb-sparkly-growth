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
- [x] Customer reply drafts enter the existing approval queue
- [ ] Direct Instagram, Facebook Messenger and WhatsApp messaging permissions and sending
- [ ] Automatic enquiry ingestion from social messaging channels
- [ ] Prospect discovery and lead scoring
- [ ] Campaign creation, attribution and performance reporting
- [ ] Broader AI growth analysis and approved action workflows
- [ ] PWA install and offline shell verification
- [ ] Custom dashboard domain

The dashboard uses connected production data for the integrations that are live. Modules marked as pending are not presented as completed capabilities. No sample business metrics are used as real figures.

## Customer engagement boundaries

Customer enquiries can currently be recorded manually in the private workspace. The social media manager handles replies directly in the original channel. The existing Meta integration is read-only: it imports Facebook and Instagram insights but does not ingest messages, publish content or manage advertising.

Automated lead intake requires an approved source such as a consent-based storefront form, Meta lead forms or authorised messaging webhooks. The current dashboard does not yet have a working lead-discovery or lead-ingestion engine.

## Product principles

1. **One business first:** the first release is for EMB SPARKLY and its owner, not a multi-tenant SaaS.
2. **Human ownership:** the social media manager handles customer replies. Any public publishing, spending or account change requires explicit business-owner approval and a separately authorised connection.
3. **Protect the storefront:** tracking is asynchronous and minimal; it does not block checkout or capture form/payment details.
4. **Keep secrets server-side:** database credentials, Meta tokens, Google credentials and AI Gateway tokens must never be placed in browser code or committed to Git.
5. **Provider-neutral commerce:** store orders are read from the connected Supabase project and synchronised to the Growth database without copying customer contact fields.
6. **Mobile-first PWA:** the workspace should work well on phones and be installable.
7. **Auditable operations:** syncs, approvals, failures and important changes should be logged.

## Technology direction

- Frontend: vanilla HTML, CSS and JavaScript with Vite.
- Database: Neon PostgreSQL.
- Store backend: existing Supabase order database, synchronised to Neon through an authenticated server-side endpoint.
- Backend: authenticated Neon Function.
- AI: not required for customer replies. Growth recommendations should be evidence-based and should not be presented as leads unless a real source supports them.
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

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the initial system boundaries and delivery sequence.
