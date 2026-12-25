# 3. Sign in in a separate browser window

Date: 2026-12-23 · Status: accepted

## Context

The cart and past orders need a login. The site signs users in by phone number and an SMS code and keeps the result in a cookie, `apiToken`. That token gives full access to the account. Before the first published version it could also come from an environment variable, and the login was a terminal command only.

## Decision

- The agent calls the `login` tool. It opens Chrome or Edge with a new temporary profile on the site's own login page. The user types the number and the code there.
- The server takes only the `apiToken` cookie, saves it to `~/.edostavka-mcp/token`, closes the window and deletes the profile.
- The file is the only source of the token. It is read on every call, so a new login works without a restart.
- `npm run login` does the same without an agent.

## Why

- **Token in the chat, rejected.** It is as good as a password. It would stay in the chat history and go to the provider of the model.
- **Environment variable, removed.** It took priority over the file, so with an old token in it a new login looked successful and changed nothing.
- **Copying the cookie from the developer tools, rejected.** It has to be repeated by hand each time the token expires.

## Consequences

- The agent never sees the token, the number, the code or the address.
- All agents of the same user on the computer share one login. There is no way to keep two accounts.
- The token is not encrypted. The file is created for the owner only, but Windows ignores that setting, and there the home folder has to protect it.
- A desktop with Chrome or Edge is needed, so the server cannot be used from a cloud agent. Browsers are found automatically only on Windows; elsewhere `CHROME_PATH` is required.
