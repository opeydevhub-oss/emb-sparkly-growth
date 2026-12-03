# Growth API

The API is deployed as a Neon Function from this directory. The Neon CLI bundles npm dependencies during deployment; uploading the source file alone is not enough.

## Endpoints

- `GET /health` — public health check; no business data.
- `GET /api/overview?days=7|30|90` — requires a Neon Auth bearer JWT and an `owner_profiles` row matching the JWT subject with role `owner`.
- `POST /meta/oauth/start` — owner-only; returns the Meta authorisation URL and stores a short-lived, one-use OAuth state.
- `GET /meta/oauth/callback` — validates and consumes the OAuth state, exchanges the authorisation code, locates the configured EMB SPARKLY Page/Instagram pair, encrypts the Page token, and stores one `meta` connection record.

The overview is read-only. It returns aggregate metrics, recent opportunities and insights, approval counts, and safe connection status fields. It never returns OAuth tokens or customer contact/payment details.

## Runtime security

Neon injects `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL`. The handler verifies the JWT signature and exact issuer, checks the owner role, restricts browser origins, and uses read-only GET routes. The Postgres pool is attached to the Neon Functions lifecycle.

All 19 application tables have RLS enabled with no browser policies. Browser code must call this API; it must not connect directly to Postgres.

## Deploy from the repository

The function bundle must be built by the Neon CLI so dependencies are included. The GitHub Actions workflow in `.github/workflows/deploy-growth-api.yml` can do this after the repository secret `NEON_API_KEY` is configured.

Target development branch: `growth-api-dev` (`br-sparkling-field-bh3u7v1i`).

## Owner setup still required

1. The authorised EMB SPARKLY owner signs up through the production login page and completes email verification.
2. Confirm the account is the correct business owner.
3. Add that user's exact Neon Auth ID to `owner_profiles` with role `owner` using a controlled admin step. Do not grant owner role automatically to the first public signup.
4. Test unauthenticated, signed-in non-owner, and owner requests before production API deployment.

## Business platform integrations

Meta, Google Search Console, and storefront connections require the business owner's OAuth consent and provider credentials. Tokens must stay server-side in encrypted storage or a managed secret store. Never put access tokens in browser code, Git, or screenshots.


## Meta OAuth connection

The dashboard connects the Facebook Page and linked Instagram professional account in one Facebook Login flow. The connection is read-only and requests only:

- `pages_show_list`
- `pages_read_engagement`
- `read_insights`
- `instagram_basic`
- `instagram_manage_insights`

Production callback URL:

`https://br-aged-recipe-bhlh0dw4-growthapi.compute.c-10.eu-central-1.aws.neon.tech/meta/oauth/callback`

Add this URL to Meta's **Valid OAuth Redirect URIs** list. Keep any other project's redirect URLs; add this as another entry.

The production function requires these server-side environment variables before the connect button will start:

- `META_APP_SECRET` — the Meta app secret. Never place it in frontend code or Git.
- `META_TOKEN_ENCRYPTION_KEY` — 64 hexadecimal characters (32 random bytes), used for AES-256-GCM encryption of the Page access token.

The Meta App ID is configured as `1154581374193244` in the backend. Optional server settings are `META_TARGET_PAGE_NAME` (default `Emb_sparkly`), `META_TARGET_IG_USERNAME` (default `emb_sparkly`), and `META_DASHBOARD_URL`.

OAuth state records are one-use and expire after 10 minutes. The callback rechecks the owner's role and stores no access token in the browser. The encrypted Page token is stored in `connected_accounts.token_ciphertext`; token material is never returned by the overview API.

Apply `migrations/20261203_meta_oauth_states.sql` to any new database branch before deploying this OAuth handler.
