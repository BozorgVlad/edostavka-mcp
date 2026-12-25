# 5. Search as a guest when there is no working login

Date: 2026-12-23 · Status: accepted

## Context

The site lets any visitor search. It gives each one an anonymous session from the home page. In the early code a saved token that no longer worked broke the search too: a check on the live site with a made-up token answered "login required", while a visitor without one searched normally.

## Decision

`search_products` and `get_product` use the saved login if there is one. If there is none, or the site refuses it, they open a guest session and go on. The cart and past orders never use a guest session.

## Why

Search needs no account, so an expired login is no reason to stop it. The saved login still goes first, because the same search may give other prices for the user's store.

## Consequences

- Search works right after installation.
- Guest prices and stock may not be those for the user's address, and the answer does not say that it came from a guest session. beldostavki-mcp adds such a note; this server does not.
- Since 24 December a refused login is skipped by searches for five minutes, so that a list of queries does not try it every time.
