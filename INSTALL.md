# Installing edostavka-mcp

Instructions for an AI agent. Follow the steps in order on the user's computer, and talk to the user in their language.

## 1. Check the environment

```bash
node --version
git --version
```

You need Node.js 22 or newer and git. Chrome or Edge is needed too: the user signs in to Edostavka through it. If something is missing, tell the user and do not install programs without their consent.

## 2. Download and build

Ask the user which folder to use, or suggest the home folder. In that folder:

```bash
git clone https://github.com/BozorgVlad/edostavka-mcp.git
cd edostavka-mcp
npm ci
npm test
```

`npm test` builds the project and checks it against a fake API; it never contacts the site. All tests must pass.

If the `edostavka-mcp` folder already exists, do not delete it. Update it: `git pull --ff-only`, then `npm ci` and `npm test`.

## 3. Connect the server

This is a standard local MCP server over stdio, so any client that can run local MCP servers can use it. Pick the section for the client you are running in. If you are not sure which client that is, ask the user.

Use the full path to the folder. On Windows, write it with `/`. If a config file already exists, add the `edostavka` entry to it and keep everything else.

### One command

| Client | Command |
|---|---|
| Claude Code | `claude mcp add --scope user edostavka -- node "<full path>/edostavka-mcp/dist/src/index.js"` |
| Codex | `codex mcp add edostavka -- node "<full path>/edostavka-mcp/dist/src/index.js"` |
| Gemini CLI | `gemini mcp add --scope user edostavka node "<full path>/edostavka-mcp/dist/src/index.js"` |
| Pi 0.99 or newer | `pi mcp add edostavka -- node "<full path>/edostavka-mcp/dist/src/index.js"`, check with `pi mcp list` |

### Config file with `mcpServers`

Cursor (`~/.cursor/mcp.json`), Claude Desktop (Settings, Developer, Edit Config) and most other clients:

```json
{
  "mcpServers": {
    "edostavka": {
      "command": "node",
      "args": ["<full path>/edostavka-mcp/dist/src/index.js"]
    }
  }
}
```

### VS Code

Run "MCP: Open User Configuration" from the Command Palette. The key here is `servers`:

```json
{
  "servers": {
    "edostavka": {
      "type": "stdio",
      "command": "node",
      "args": ["<full path>/edostavka-mcp/dist/src/index.js"]
    }
  }
}
```

### opencode

`~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "edostavka": {
      "type": "local",
      "command": ["node", "<full path>/edostavka-mcp/dist/src/index.js"],
      "enabled": true
    }
  }
}
```

### Another client

Look up how it adds a local (stdio) MCP server. The command is `node`, the only argument is the full path to `dist/src/index.js`.

### If it does not start

- `node` not found: desktop apps may not see your shell's `PATH`. Use the full path to `node` as the command.
- Login says there is no browser: on systems other than Windows, set the `CHROME_PATH` environment variable for this server to the Chrome executable.
- The client must run on the user's own computer. Cloud and web agents cannot start a local server or show the login window.

## 4. Verify

Ask the user to restart the client or start a new session. The server offers six tools: `login`, `search_products`, `get_product`, `get_cart`, `update_cart` and `get_orders`. Then call `search_products` with the query "молоко": it needs no login.

## 5. Login

Nothing to set up. When the cart is needed, warn the user and call `login`: a browser window opens where they enter their phone number and code and, if there is no delivery address yet, set it with the «Укажите адрес» button at the top of the page. Never ask for any of this in the chat.

## Boundaries

- Never ask for the token, phone number or code in the chat, and never read `~/.edostavka-mcp/token`.
- The server does not place or pay for orders. Do not call the site's API around it: the user completes the order at https://edostavka.by/cart.
