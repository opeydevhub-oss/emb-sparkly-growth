# Growth API

The API is deployed as a Neon Function from this directory. The Neon CLI bundles npm dependencies during deployment; uploading the source file alone is not enough.

## Endpoints

- `GET /health` — public health check; no business data.
- `GET /api/overview?days=7|30|90` — requires a Neon Auth bearer JWT and an `owner_profiles` row matching the JWT subject with role `owner`.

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

Meta and Google Search Console are connected through owner-authorised server-side OAuth.

Storefront activity is collected through the first-party `POST /api/storefront/events` endpoint. It accepts only page views, product views, add-to-cart clicks, and checkout starts from the EMB SPARKLY website origin. It does not collect customer form contents, payment details, or order records.

Supabase order syncing remains a separate pending integration. Do not mark order reporting as live until a secure server-side sync is added.
