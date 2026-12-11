# Calque OAuth Exchange Worker

Stateless Cloudflare Worker that exchanges a GitHub OAuth authorization `code` for an `access_token` on behalf of the Calque Chrome extension (`chrome.identity.launchWebAuthFlow`).

- **Zero persistence:** does not store tokens, codes, or user data; sets `Cache-Control: no-store` on every response.
- **Origin-locked:** only accepts browser requests from `chrome-extension://gnpmmikjnlkkolmaoanmdalcdciijpjn` and strictly validates `redirect_uri === https://gnpmmikjnlkkolmaoanmdalcdciijpjn.chromiumapp.org/github`.

## Deploy in 3 steps

1. **Configure the GitHub OAuth App (`Calque`):**
   - Set **Authorization callback URL** (Redirect URI) to:
     ```
     https://gnpmmikjnlkkolmaoanmdalcdciijpjn.chromiumapp.org/github
     ```
   - Generate a new **Client secret** and copy it.

2. **Deploy the worker to Cloudflare:**
   ```bash
   cd workers/oauth-exchange
   npx wrangler login
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler deploy
   ```

3. **Connect Calque to the worker:**
   - Paste your deployed `https://calque-oauth-exchange.<account>.workers.dev` URL into **Calque Settings → OAuth Exchange Worker URL**,
   - **or** set `DEFAULT_GITHUB_OAUTH_EXCHANGE_URL` in `src/shared/types.ts` and rebuild so every user gets 1-click GitHub sign-in out of the box.
