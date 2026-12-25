# 4. Control the login window through a private pipe

Date: 2026-12-23 · Status: accepted

## Context

To notice that the user has signed in, the server must read the cookies of the login window. Chrome offers this through its debugging protocol, over a network port or over a pipe. The version before the first commit used a port, and kept the temporary profile in the system's temporary folder.

## Decision

The browser starts with `--remote-debugging-pipe`. The server talks to it through two pipes that only the two processes hold. The profile is created inside `~/.edostavka-mcp`.

## Why

A review of the early code found that the debugging port has no password, and that other accounts of the same computer could read the temporary folder on the machine where it was checked. Either could expose a login in progress. The attack itself was not tried. A pipe is closed to other processes.

## Consequences

- The browser exits when the server does, so a login window does not outlive the agent.
- The server has its own small client for the protocol in `src/browser.ts`, under 80 lines, instead of a library.
- If the process is killed, a profile can stay on disk. The next login deletes those older than 20 minutes.
