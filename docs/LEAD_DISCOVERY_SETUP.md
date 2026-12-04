# Public lead discovery setup

This guide connects the dashboard's Lead discovery screen to the Brave Search API. The key is a server-side credential; it must never be placed in frontend JavaScript, a `VITE_*` variable, a public repository file, or a chat message.

## 1. Create a Brave Search API key

1. Open [Brave Search API](https://brave.com/search/api/).
2. Sign in or create an account. An adult account owner should review and authorise the service terms and any billing choice.
3. Choose the **Search API** product and review the current plan and billing details before activating it.
4. Open the API dashboard, create or reveal the Search API key, and copy it privately.

Brave's published Search API pricing and included credits can change. Check the plan shown in the dashboard before running repeated searches.

## 2. Add it as a GitHub Actions secret

1. Open this repository on GitHub: [opeydevhub-oss/emb-sparkly-growth](https://github.com/opeydevhub-oss/emb-sparkly-growth).
2. Select **Settings**.
3. In the left menu, open **Secrets and variables → Actions**.
4. Select **New repository secret**.
5. Enter this exact name: `BRAVE_SEARCH_API_KEY`.
6. Paste the key into the secret value field and save.

Do not add the key to `.env.example`, `index.html`, `assets/js/app.js`, or any `VITE_*` variable.

## 3. Deploy the key to the private API

1. In the repository, open **Actions**.
2. Select **Deploy Growth API (production)**.
3. Select **Run workflow** and confirm the `main` branch.
4. Wait for the deployment job to complete successfully.

The workflow passes the GitHub secret to the Neon Function as a server-side environment secret. It is not sent to the browser.

## 4. Confirm it in the dashboard

1. Open the [EMB SPARKLY Growth dashboard](https://opeydevhub-oss.github.io/emb-sparkly-growth/).
2. Sign in and open **Lead discovery**.
3. The status should read **PUBLIC SEARCH READY**.
4. Start with **United States**, select a product category and freshness window, then choose **Search public web**.
5. Check the saved results. Open each original source and verify the post and its context before deciding whether any contact is appropriate.

## What the search does and does not do

The search provider can return publicly indexed web pages, including some public social posts and discussions. It cannot guarantee coverage of every post, comment, profile, or platform. Private or login-restricted spaces and hidden comment threads are not accessed. Results are unverified prospects, not confirmed customers or permission to contact. Outreach remains manual; this system does not send messages.

## If the key is changed later

Update the existing `BRAVE_SEARCH_API_KEY` repository secret and rerun **Deploy Growth API (production)**.
