# 13. Set the delivery address in the login window

Date: 2026-12-23 · Status: accepted

## Context

The site does not change the cart of an account without a delivery address. The first version only told the user to set one on the site.

## Decision

The login is finished when there is both a login and an address. If the address is missing, the window stays open and the user fills in the site's own form. If the user is already signed in, the window opens with that login. The login is saved as soon as it works, so closing the window before the address keeps it.

## Why

The owner of the project asked for a way to set a missing address. The address is typed into the site and not into the chat, like the phone number and the code. Why the site's form was chosen over a separate tool was not recorded.

## Consequences

- The agent learns only whether there is an address, not what it is.
- An address that already exists cannot be viewed or changed through this server.
- `login` ends with an error if the user closes the window without an address, although everything except changing the cart then works. The message says so.
