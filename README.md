# EMB SPARKLY Growth Intelligence

A private, mobile-first business growth workspace for EMB SPARKLY. It will bring storefront activity, marketing performance, search visibility, customer trends, campaign planning, and AI-assisted recommendations into one place.

## Current status

- [x] Neon project provisioned in AWS EU Central 1
- [x] Initial PostgreSQL schema created and verified (19 application tables)
- [x] Private GitHub repository created
- [x] Responsive vanilla HTML/CSS/JavaScript dashboard shell
- [x] Neon Managed Better Auth provisioned on the production branch
- [x] Local development origin trusted by Neon Auth
- [ ] Initial owner account creation and sign-in verification
- [ ] Secure API / server functions
- [ ] Meta and Google Search Console integrations
- [ ] Storefront event collection (isolated and lightweight)
- [ ] Gemini-powered insights with manual approval
- [ ] PWA install and offline shell verification
- [ ] Production deployment and custom domain

The dashboard currently uses clearly labelled preview data. It is not yet connected to live orders, analytics, social accounts, or AI services.

## Product principles

1. **One business first:** the first release is for EMB SPARKLY and its owner, not a multi-tenant SaaS.
2. **Human approval:** AI can analyse, recommend, and prepare drafts. External actions require explicit approval.
3. **Protect the storefront:** tracking must be asynchronous, minimal, and must never block or alter checkout.
4. **Keep secrets server-side:** database credentials, Meta tokens, Google credentials, and Gemini keys must never be placed in browser code or committed to Git.
5. **Provider-neutral commerce:** no payment provider is assumed until EMB SPARKLY confirms one.
6. **Mobile-first PWA:** the workspace should work well on phones and be installable.
7. **Auditable operations:** sync jobs, approved actions, failures, and important changes should be logged.

## Technology direction

- Frontend: vanilla HTML, CSS, and JavaScript.
- Database: Neon PostgreSQL.
- Backend: authenticated server-side endpoints / Neon Functions, selected and enabled during the backend phase.
- AI: Gemini through a server-side integration.
- Integrations: Meta platform APIs, Google Search Console, and available storefront/order data.
- Hosting: to be selected before deployment. Neon is the data/backend platform, not the static frontend host.
- Domain target: `growth.embsparkly.com`.

## Run locally

1. Install the current Node.js LTS release.
2. Check out the `feature/secure-api-foundation` branch in GitHub Desktop (Current branch → choose `feature/secure-api-foundation`) and open the repository folder in VS Code.
3. Copy `.env.example` to `.env.local` in the project root. The example points to the isolated development Neon branch, where email verification is disabled for initial setup. Do not replace it with production credentials.
4. In the VS Code terminal, run:

   ```bash
   npm install
   npm run dev
   ```

5. Open `http://localhost:5173`.

The Vite development server bundles the Neon Auth browser SDK. Do not open `index.html` directly with `file://`.

The dashboard currently displays preview placeholders. On the isolated development branch, create the initial owner account from the sign-up tab; email OTP verification is disabled there, so after account creation sign in with the same email and password if the session does not start automatically. This development workspace is not the production account. Restrict sign-ups after the owner account has been created and before public deployment.

## Security

Never commit `.env`, database connection strings, OAuth tokens, API keys, customer information, or production exports. Use environment variables and server-side secret storage for all credentials.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the initial system boundaries and delivery sequence.
