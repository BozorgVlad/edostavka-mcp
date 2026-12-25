# 2. Never place or pay for an order

Date: 2026-12-23 · Status: accepted

## Context

The server can change the cart of a real account. The next step on the site is an order that costs money.

## Decision

There is no tool for placing or paying for an order. `get_cart` and `update_cart` return a link to the cart, and the user finishes the order on the site. `INSTALL.md` tells agents not to call the site's API around the server.

## Why

The rule is in the first commit. The reason was not recorded.

## Consequences

- The worst mistake of an agent is a wrong cart, which the user sees before paying.
- The delivery time, the payment method and the final total are always checked by the user.
- The user has to open the site for every order, signed in to the same account.
