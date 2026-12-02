# Growth API foundation

This is the first server-side API slice for EMB SPARKLY Growth Intelligence.

## Endpoints

- `GET /health` — public process health check; contains no business data.
- `GET /api/overview` — requires a Neon Managed Auth bearer JWT and an `owner_profiles` row whose ID matches the JWT subject and whose role is `owner`.

The overview endpoint is read-only. It returns counts and recent growth records from the existing PostgreSQL schema. No customer contact details, payment details, or raw integration credentials are returned.

## Runtime environment

Neon Functions injects:

- `DATABASE_URL`
- `NEON_AUTH_BASE_URL`
- `NEON_AUTH_JWKS_URL`

The handler verifies the JWT signature against the injected JWKS and checks the issuer. It then performs a separate owner authorization check. A valid sign-in alone does not grant business-data access.

## Important setup still required

1. Create and verify the authorised owner's Neon Auth account.
2. Add that Auth user's exact ID to `owner_profiles` with role `owner` through a controlled setup step.
3. Configure the frontend origin and CORS when the frontend hosting origin is selected.
4. Deploy this function to a development branch and test unauthenticated, non-owner, and owner requests.
5. Review and migrate the RLS baseline to production only after the API path is verified.

Do not place database credentials, OAuth tokens, Gemini keys, or other secrets in browser code or Git.
