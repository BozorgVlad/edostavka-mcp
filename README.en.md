# edostavka-mcp

[Русский](README.md) | **English**

Unofficial MCP server for [edostavka.by](https://edostavka.by), a grocery delivery service in Belarus: a program on your computer that lets an AI agent find products, read past orders and fill the cart. It never places or pays for an order: you do that yourself at https://edostavka.by/cart.

This project is not affiliated with Edostavka or Eurotorg. It uses the same internal requests as the site itself and may break when the site changes.

> The newer [beldostavki-mcp](https://github.com/BozorgVlad/beldostavki-mcp) does the same for three stores at once (Edostavka, Gippo, Green), and also compares baskets and brings an earlier cart back. New work goes there. This server is still useful if you need only Edostavka and want a small code base with tool descriptions in Russian.

## Installation

Works with any agent that can run local MCP servers: Claude Code, Codex, Gemini CLI, Pi, Cursor, VS Code, opencode, Claude Desktop and others.

Ask your agent:

> Read https://raw.githubusercontent.com/BozorgVlad/edostavka-mcp/master/INSTALL.md and follow the instructions.

[INSTALL.md](INSTALL.md) has the settings for each client.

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

Do not connect this server together with beldostavki-mcp if that one also serves Edostavka: neither knows about the other's changes, and they can get in each other's way in the cart.

## What to ask first

Just say it in your own words, in any language. Tool descriptions, messages and product data are in Russian.

- "Put together a week of groceries for three, about 200 roubles"
- "Look at my past orders and add what I usually buy"
- "I want to make borscht for four, get me the ingredients"
- "Which cottage cheese do people like in the reviews? Add two packs"
- "The cart came out expensive. What can we swap for something cheaper?"

## Tools

| Tool | What it does | Login |
|---|---|---|
| `login` | opens a window where you sign in and set a delivery address if you have none | |
| `search_products` | searches for a list of up to 20 queries: pages, sorting, ratings, price per litre or kilogram if the site gives it | not needed |
| `get_product` | product card: ingredients, nutrition, ratings and latest reviews without author names | not needed |
| `get_cart` | cart, total and link | required |
| `update_cart` | sets the final quantity, 0 removes the product, other products stay as they are | login and delivery address required |
| `get_orders` | products, date and total of the latest orders, 8 at most | required |

## Signing in and where the login is kept

You do not need to sign in beforehand: when the cart is needed, the agent calls `login`. A separate Chrome or Edge window opens with a temporary profile. Sign in there with your phone number and code. If you have no delivery address yet, click «Укажите адрес» (Set address) at the top of the page and fill in the form. Then the window closes by itself. You have 10 minutes for all of it.

If you are signed in but have no address, the same window opens already signed in. If you close it before setting the address, the login is kept, and only changing the cart will not work.

The server takes only the token from the window, the key by which the site knows your account, and keeps it in `~/.edostavka-mcp/token`. All agents on this computer share the file, and beldostavki-mcp uses it too. The agent sees neither the token, nor the number, nor the code, nor the address.

Treat the token as a password. Do not paste it into a chat or commit it to git. To sign out or switch accounts, delete the file.

To sign in without an agent, run `npm run login`. The server finds Chrome and Edge by itself only on Windows. On other systems, set `CHROME_PATH` to the path of the browser.

## What to know

**What the model sees.** The contents of your cart and past orders become part of its context. The server leaves out the address and the recipient of an order.

**Prices.** Without a login, or with an expired one, the search runs as an ordinary guest of the site. Prices and stock may then not be those for your address, and the answer does not say so.

**Quantities.** The site rounds them to the pack size and cuts them to the stock, sometimes silently. It can answer "success" even if the product was not added. That is why `update_cart` compares the cart before and after and returns a status for each product:

- `ok`: the cart holds the requested quantity;
- `adjusted`: the site changed the quantity;
- `unchanged`: the quantity stayed the same;
- `failed`: the change was not applied;
- `unknown`: the cart could not be checked, call `get_cart`.

If the site did not answer a change in time and the product is not in the cart yet, the status is `failed`, although the product may appear later. Ask the agent to look at the cart before it repeats the change.

**When the site blocks requests.** Sometimes the site returns a browser check or a refusal instead of data. The server does not bypass it. It:

- reports that the store is unavailable instead of asking you to sign in again;
- leaves the site alone for an hour, then tries again. The time is kept in `~/.edostavka-mcp/blocked-until`, so all your agents wait together. To try sooner, delete that file and restart the agent.

**Load on the site.** Each agent sends its requests one by one, at most two per second. A repeated search is answered from memory for 5 minutes. The cart and product cards are always fresh.

## Limits

- The server does not place or pay for an order, does not choose a delivery time and does not show coupons or the status of an order.
- You set the delivery address yourself on the site. The server cannot switch between addresses.
- At a time: up to 20 search queries with 30 products each, up to 50 products in a cart change, up to 8 past orders.
- Signing in has 10 minutes and needs Chrome or Edge.
- The store may not answer a program for an hour or longer, even while it opens in a browser. If the first request after the pause is refused too, the hour starts again. Signing in does not work during that time either.
- An earlier cart cannot be brought back: the server does not keep it.
- If even one new product did not get into the cart, the server removes nothing and says so. The removal then has to be repeated on its own.
- Two agents that change the cart at the same time do not know about each other.

## How it works inside

The agent starts the server on your computer and talks to it over standard input and output (stdio). A request goes this way:

1. `index.ts` checks what the agent sent.
2. `edostavka.ts` decides what to ask the site and keeps only the useful fields of the answer.
3. `api.ts` puts the request in a queue, checks for a pause, adds the token or a guest session and sends it to `edostavka.by`.

The browser is needed only for signing in.

| File | Responsibility |
|---|---|
| `src/index.ts` | MCP tool descriptions and startup |
| `src/edostavka.ts` | products, cart, orders |
| `src/api.ts` | requests to the site, guest session, queue, search memory |
| `src/login.ts` | login through a browser window |
| `src/browser.ts` | starting and controlling the browser |
| `src/token.ts` | token file |
| `src/pause.ts` | pause after a block |
| `src/errors.ts` | errors the model can understand |

Main safeguards:

- the login window is controlled over a private channel that other programs cannot connect to;
- after a lost connection, a block or a cancellation, the remaining cart changes are not sent;
- if the format of the site's answer has changed, you get an error, not "the cart is empty";
- texts from the site are marked for the model as data, not instructions.

**Checked on the live site** on 23 and 24 December 2026: search, product card, signing in through the window on Windows, reading the cart, adding, changing and removing a product.

**Not checked:** `get_orders` on real orders (the account used for checking had none), signing in on macOS and Linux. The pause after a block was tested only on a fake site.

## Development

```bash
npm test         # builds and runs the tests on a fake site, never contacts the real one
npm run build    # only builds into dist
```

Why things are the way they are is written down in [docs/decisions](docs/decisions/README.md).

## License

[MIT](LICENSE)
