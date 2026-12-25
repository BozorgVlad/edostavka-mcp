# 6. Report what the cart really holds

Date: 2026-12-23 · Status: accepted

## Context

A successful answer of the site proves nothing: it returns HTTP 200 even when a product was not added. It rounds quantities to the pack size and cuts them to the stock, sometimes silently. In the early code the report could be wrong or lost: a failed final check hid changes that had been made, a failed removal cancelled all additions, and a failed write was called `adjusted`.

## Decision

`update_cart` reads the cart, writes, and reads it again. For each product it returns the requested, the earlier and the present quantity with a status: `ok`, `adjusted`, `unchanged`, `failed` or `unknown`. After the first write nothing is thrown as a bare error. Quantities are final amounts, not additions.

## Why

- The server compares the carts itself instead of asking the model to do it, because code does not forget.
- A final amount can be sent twice without doubling the order. The tool description tells the agent to read the cart first when the user wants to add to what is there.

## Consequences

- Each change costs three extra requests: the account, the cart before and the cart after.
- On the live site a rounded weight was reported as `adjusted`, as intended.
- Known gap: if a write gets no answer in time and the product is not in the cart yet, the status is `failed`, but the product may still appear. beldostavki-mcp calls this `unknown`.
- Removals are sent before additions, so when the new product of a swap fails, the old one is already gone.
