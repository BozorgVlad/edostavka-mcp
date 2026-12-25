# 15. Space requests out and remember searches

Date: 2026-12-24 · Status: accepted

## Context

The first version already sent one request at a time, but without a gap between them. After the block of [decision 14](0014-pause-after-a-block.md) the likely cause seemed to be the number of requests. An open login window alone asked the site every 3 seconds, up to 200 times in 10 minutes.

## Decision

- Requests of one process start at least half a second apart, including those of the login window.
- The same search is answered from memory for five minutes. The memory is cleared after a login. The cart and product cards are never remembered.
- The login window is looked at every 2 seconds, but the site is asked only about a new token or once in 10 seconds.

## Why

At first this was to be put off until blocks came back: the cause was not known, a delay would not help if the site refuses all programs, and a remembered price can be old. It was done at once because earlier requests had passed and the restrictions had grown step by step, which fits a limit on frequency.

## Consequences

- A list of 20 queries takes about 10 seconds or more.
- A price or stock in a repeated search can be five minutes old.
- The gap is counted per process. Several agents at once can still send more; a comment in `src/api.ts` names sharing it through a file as the next step.
- No block has been recorded since, but nothing proves that frequency was the cause.
