# 16. Keep this server next to beldostavki-mcp

Date: 2026-12-24 · Status: accepted

## Context

This server and those for Gippo and Green were joined into one, [beldostavki-mcp](https://github.com/BozorgVlad/beldostavki-mcp). The first plan was to archive the three old repositories once the new server had proved itself.

## Decision

The repository stays, works and can be connected on its own. New work goes to beldostavki-mcp, and fixes made there do not come here by themselves. Decisions [14](0014-pause-after-a-block.md) and [15](0015-pacing-and-cache.md) were still made here, because this server was in use while the new one was being written, and were then carried over.

## Why

The owner wanted to keep a way to connect Edostavka alone. beldostavki-mcp can do that too, with `--stores edostavka`, and that was the recommended way, since its code is maintained.

## Consequences

- What this server lacks: comparing baskets, delivery terms and minimum orders, undoing cart changes, saved shopping rules, switching accounts, and, on Windows, a lock between several agents.
- Known gaps, such as those in [5](0005-guest-search.md) and [6](0006-report-the-real-cart.md), stay unless somebody fixes them here.
- Both servers use the same folder, `~/.edostavka-mcp`, so they share the login and the pause.
- They must not serve Edostavka at the same time: this one ignores the lock of the other.
