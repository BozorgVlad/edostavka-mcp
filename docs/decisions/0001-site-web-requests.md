# 1. Use the site's own web requests

Date: 2026-12-23 · Status: accepted

## Context

An agent needs products, prices, the cart and past orders of edostavka.by. This project has no official access to them.

## Decision

The server sends the same internal requests as the site's pages, to `edostavka.by/api/v2`, and reads the data they return. It does not open pages in a browser; a browser is used only for signing in. The project calls itself unofficial in the README, in the server's instructions and in the `User-Agent` of its requests.

## Why

The reason for this choice over others was not recorded. What was noted while using it: a product card takes about 0.4 seconds, nothing appears on the screen, and the cart is the same one the user sees on the site.

Asking the store for official access was named later as the only reliable way if the site stops serving programs. There is no record that it was tried.

## Consequences

- The site can change its requests without notice. A missing field is reported as a changed site, never as an empty cart or "nothing found".
- The site can refuse programs, and it did a day later: see [14](0014-pause-after-a-block.md).
- The tests use a fake site that imitates what the live one was seen doing, so they cannot notice a change of the real one.
