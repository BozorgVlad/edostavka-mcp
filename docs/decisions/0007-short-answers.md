# 7. Return short answers without personal data

Date: 2026-12-23 · Status: accepted

## Context

The site returns far more than an agent needs. One raw product card was about 51,000 characters. Raw orders contain the address and the recipient, and raw reviews contain the names of their authors.

## Decision

- Each answer is built from a list of chosen fields; everything else is dropped. Long texts are cut.
- The address and the recipient of an order and the names of review authors are never returned.
- Texts written by the site or by buyers are described to the model as data, not instructions.

## Why

Everything a tool returns fills the model's context and goes to its provider. With the chosen fields the same card took about 800 characters. Personal data does not help to choose a product.

## Consequences

- A useful new field of the site stays invisible until somebody adds it.
- Products of the cart and of past orders still reach the model. The README says so.
- Links stay in every search result, although they were estimated at a fifth of its size: without them the agent would open a card just to give a link.
