# 8. Stay an MCP server, not a skill with scripts

Date: 2026-12-23 · Status: accepted

## Context

After the first release a public skill for the same store was compared with this server. A skill is a text with instructions for the agent; that one calls the site with shell commands.

## Decision

Stay an MCP server. Two ideas were taken over in our own words: how to handle "buy the usual" from past orders, and installation from one link.

## Why

- In a skill the rules rest on the attention of the model. Here the code checks the cart, limits the input and hides personal data.
- The user signs in through a window instead of copying a cookie.
- Search needs no login, takes a whole list in one call, and the answers are much shorter.

## Consequences

- The skill is easier to install, and it can run where there is no desktop, for example in a cloud agent. This server cannot.
- Node.js, a build and an MCP client are required.
