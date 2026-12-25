# 11. Russian README by default

Date: 2026-12-23 · Status: accepted

## Context

[Decision 10](0010-english-readme.md) made the English README the one that GitHub opens first.

## Decision

`README.md` is Russian and `README.en.md` is English. `README.ru.md` is gone. `INSTALL.md`, commit messages and code comments stay in English.

## Why

The owner of the project asked for it. The reason was not recorded.

## Consequences

- Both files have to be changed together.
- Tool descriptions and messages are in Russian too, which the English README points out.
