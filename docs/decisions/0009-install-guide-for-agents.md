# 9. An installation guide written for agents

Date: 2026-12-23 · Status: accepted

## Context

Installing takes several steps, and each MCP client is configured in its own way. The first README had one command for one client, with a path from the author's computer.

## Decision

`INSTALL.md` is a guide for the agent, not for the person. The user gives the agent one link, and the agent checks the environment, builds, connects the server to its own client and tries a search. It exists in English only, and tells the agent to talk to the user in their language.

## Why

The user already has an agent that can follow such steps. A single version was enough because an agent reads it, so it does not need a translation as the README does.

## Consequences

- The README links to the raw file on GitHub, so `INSTALL.md` must keep its name and place on `master`.
- The guide also sets limits: do not install programs without consent, do not ask for the token, the number or the code.
- Each client has its own section to keep up to date. When it was written, the commands for Claude Code, Codex and Pi were tried; the others were not.
