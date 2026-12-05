# Public lead discovery setup

This guide connects the dashboard's Lead discovery screen to Tavily's Search API using its free Researcher allowance. The key is a server-side credential; it must never be placed in frontend JavaScript, a `VITE_*` variable, a public repository file, or a chat message.

## 1. Create a free Tavily API key

1. Open [Tavily's account dashboard](https://app.tavily.com/).
2. Create an account or sign in. Follow the service's account eligibility and terms; ask a parent/guardian or other responsible adult to help with the account if needed.
3. Open the API Keys area of the dashboard and copy your key privately.
4. Stay on the **Researcher / Free** plan. Tavily currently lists 1,000 API credits each month and says no credit card is required. Basic, fast and ultra-fast Search requests each use 1 credit. When the free allowance is exhausted, requests stop until the next monthly reset unless the account owner chooses to upgrade. **No upgrade is needed for this project.**

Check [Tavily's current pricing](https://www.tavily.com/pricing) before use because provider terms and allowances can change.

## 2. Add it as a GitHub Actions secret

1. Open this repository: [opeydevhub-oss/emb-sparkly-growth](https://github.com/opeydevhub-oss/emb-sparkly-growth).
2. Select **Settings**.
3. In the left menu, open **Secrets and variables → Actions**.
4. Select **New repository secret**.
5. Enter this exact name: `TAVILY_API_KEY`.
6. Paste the key into the secret value field and save.

Do not add the key to `.env.example`, `index.html`, `assets/js/app.js`, or any `VITE_*` variable.

## 3. Deploy the key to the private API

1. In the repository, open **Actions**.
2. Select **Deploy Growth API (production)**.
3. Select **Run workflow** and confirm the `main` branch.
4. Start the workflow. The deployment job passes the GitHub secret to the Neon Function as a server-side environment secret.

The key is not sent to the browser. If you do not add a key, the dashboard remains usable, but live public search stays disconnected.

## 4. Use and conserve the free allowance

1. Open the [EMB SPARKLY Growth dashboard](https://opeydevhub-oss.github.io/emb-sparkly-growth/).
2. Sign in and open **Lead discovery**.
3. The status should read **PUBLIC SEARCH READY** after the API is deployed with the key.
4. The default is **Worldwide**, all fashion products and **Past 30 days**. Choose the United States or another market when you want to narrow discovery.
5. **All fashion products** runs five focused basic searches, one each for clothing, bags, shoes, jewellery/chains and fabrics, using up to five credits. Choosing one product category runs one basic search using one credit. The source filter narrows each query to the selected public source.
6. Open each original result and verify the post and its context before deciding whether any contact is appropriate.

The API uses Tavily's basic search mode, at one credit per request. All fashion products uses five focused requests; selecting one category uses one request. It does not enable advanced search or extraction.

## What the search does and does not do

Tavily searches worldwide for publicly indexed web pages, including some public social posts and discussions. The intent matcher recognises direct buying requests, store recommendations and descriptions of unmet product needs. It cannot guarantee coverage of every post, comment, profile or platform. Private or login-restricted spaces and hidden comment threads are not accessed. Results are unverified prospects, not confirmed customers or permission to contact. Outreach remains manual; this system does not send messages.

## If the key is changed later

Update the existing `TAVILY_API_KEY` repository secret and rerun **Deploy Growth API (production)**.
