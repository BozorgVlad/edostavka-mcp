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

Use the full path to the folder. On Windows, write it with `/`.

Claude Code:

```bash
claude mcp add --scope user edostavka -- node "<full path>/edostavka-mcp/dist/src/index.js"
```

For another client, add this to its MCP settings:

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

On systems other than Windows, give the server a `CHROME_PATH` variable with the path to the Chrome executable.

## 4. Verify

Ask the user to restart the client. Then call `search_products` with the query "молоко": it needs no login.

## 5. Login

Nothing to set up. When the cart is needed, warn the user and call `login`: a browser window opens where they enter their phone number and code. The delivery address must be set on the site.

## Boundaries

- Never ask for the token, phone number or code in the chat, and never read `~/.edostavka-mcp/token`.
- The server does not place or pay for orders. Do not call the site's API around it: the user completes the order at https://edostavka.by/cart.
