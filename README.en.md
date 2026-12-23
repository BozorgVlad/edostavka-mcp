# edostavka-mcp

[Русский](README.md) | **English**

Unofficial local MCP server for [edostavka.by](https://edostavka.by), a grocery delivery service in Belarus. It finds products and fills the cart. It never places or pays for an order: you do that yourself at https://edostavka.by/cart.

This project is not affiliated with Edostavka or Eurotorg. It uses the site's internal API, which may change without notice.

Tool descriptions, messages and product data are in Russian. You can talk to your agent in any language.

## Examples

Just say it in your own words:

- "Put together a week of groceries for three, about 200 roubles"
- "Look at my past orders and add what I usually buy"
- "I want to make borscht for four, get me the ingredients"
- "Which cottage cheese do people like in the reviews? Add two packs"
- "The cart came out expensive. What can we swap for something cheaper?"

## Tools

| Tool | What it does | Login |
|---|---|---|
| `login` | opens a window where you sign in and set a delivery address if you have none | |
| `search_products` | searches for a list of queries: pages, sorting, ratings, price per litre or kilogram | not needed |
| `get_product` | product card: ingredients, nutrition, ratings and latest reviews without author names | not needed |
| `get_cart` | cart, total and link | required |
| `update_cart` | sets the final quantity, 0 removes the product | login and delivery address required |
| `get_orders` | products from past orders | required |

`get_orders` has not been tested on real orders yet.

## Installation

Works with any agent that can run local MCP servers: Claude Code, Codex, Gemini CLI, Pi, Cursor, VS Code, opencode, Claude Desktop and others.

Ask your agent:

> Read https://raw.githubusercontent.com/BozorgVlad/edostavka-mcp/master/INSTALL.md and follow the instructions.

The guide itself, with settings for each client: [INSTALL.md](INSTALL.md).

Or do it by hand. You need Node.js 22+, git and Chrome or Edge:

```bash
git clone https://github.com/BozorgVlad/edostavka-mcp.git
cd edostavka-mcp
npm ci
npm run build
```

Then connect the server. The command is `node`, the argument is the full path to `dist/src/index.js`.

```bash
# Claude Code
claude mcp add --scope user edostavka -- node "<path>/edostavka-mcp/dist/src/index.js"
# Codex
codex mcp add edostavka -- node "<path>/edostavka-mcp/dist/src/index.js"
# Gemini CLI
gemini mcp add --scope user edostavka node "<path>/edostavka-mcp/dist/src/index.js"
# Pi 0.99+
pi mcp add edostavka -- node "<path>/edostavka-mcp/dist/src/index.js"
```

Then restart the agent. For other clients see [INSTALL.md](INSTALL.md).

## Login

There is no separate login step: when the cart is needed, the agent calls `login`. A separate Chrome or Edge window opens with a temporary profile. Sign in there with your phone number and code. If you have no delivery address yet, click «Укажите адрес» (Set address) at the top of the page and fill in the form. Then the window closes by itself and the token is saved to `~/.edostavka-mcp/token`. The agent sees neither the token, nor the number, nor the code, nor the address.

If you are signed in but have no address, the same window opens already signed in.

The same without an agent: `npm run login`. On systems other than Windows, set `CHROME_PATH` to the path of the browser.

The token gives access to your account, so treat it as a password. Do not paste it into a chat or commit it to git. To sign out, delete the file.

The contents of your cart and past orders become part of the model's context.

## API behaviour worth knowing

- `POST basket` answers 200 even if the product was not added, for example when there is no delivery address.
- The site rounds quantities to the pack size and cuts them to the stock, sometimes without a warning.

That is why `update_cart` compares the cart before and after and returns a status for each product:

- `ok`: the cart holds the requested quantity;
- `adjusted`: the site changed the quantity;
- `unchanged`: the quantity stayed the same;
- `failed`: the change was not applied;
- `unknown`: the cart could not be checked, call `get_cart`.

## When the site blocks requests

Sometimes the site returns a browser check or a refusal instead of data. The server does not bypass it. It:

- reports that the store is unavailable instead of asking you to sign in again;
- leaves the site alone for an hour, then tries once. The time is kept in `~/.edostavka-mcp/blocked-until`, so all your agents wait together. To try sooner, delete that file and restart the agent.

To go easy on the site, each agent sends at most two requests per second, and a repeated search is answered from memory for 5 minutes. The cart and product cards are always fresh.

## Code

| File | Responsibility |
|---|---|
| `src/index.ts` | MCP tool descriptions and startup |
| `src/edostavka.ts` | products, cart, orders |
| `src/api.ts` | requests to the site, guest session, queue |
| `src/login.ts` | login through a browser window |
| `src/browser.ts` | starting and controlling the browser |
| `src/token.ts` | token file |
| `src/pause.ts` | pause after a block |
| `src/errors.ts` | errors the model can understand |

## Tests

`npm test` runs against a fake API and never contacts the site.

## License

[MIT](LICENSE)
