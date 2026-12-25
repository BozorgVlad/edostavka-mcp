# 12. Do not depend on how one MCP client behaves

Date: 2026-12-23 · Status: accepted

## Context

The server was first written with one client in mind. Others differ: some do not show the server's general instructions to the model, some stop a tool call after 60 seconds, and some reject less common keywords in tool schemas.

## Decision

- Every rule that matters is in the description of the tool it concerns. The general instructions only repeat the basics.
- `login` waits 30 seconds per call, not 45. While the user is still signing in, it answers `waiting`, and the agent calls it again. The window stays open for up to 10 minutes.
- Tool schemas use only plain keywords. A test checks that `anyOf`, `oneOf`, `$ref` and `exclusiveMinimum` do not appear.

## Why

The server is meant for any client that can run local MCP servers, not for one. The shorter wait stays below the limit of the strictest client that was checked.

## Consequences

- Tool descriptions are longer than they would be otherwise.
- An agent may have to call `login` many times during one login.
- A whole conversation was not tried in every client that `INSTALL.md` names.
