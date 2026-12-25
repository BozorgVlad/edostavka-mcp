# 14. Pause after a block, never get around it

Date: 2026-12-24 · Status: accepted

## Context

The site began to answer with a browser check instead of data, then with HTTP 403, and then stopped answering. The server took this for a missing login. The agent would have opened a login window for nothing, and a search for 20 products could send up to 60 requests to a site that was refusing them.

## Decision

- An HTML page instead of data, or HTTP 429, is a block and is reported as one. The agent is told not to call `login`.
- After a block nothing is sent for one hour. Then the next call tries again.
- The end of the pause is kept in `~/.edostavka-mcp/blocked-until`, because every client starts its own server and all of them must wait.
- A refused login can look like a block. The server then asks for the profile as a guest: if guests are served, it is the login.

## Why

More requests could only prolong the block. Forging cookies, posing as a browser and changing the address of the computer were rejected: that is getting around the site's protection, it breaks with every change of it, and it can cost the user the account. The honest ways out are waiting, official access, or filling the cart by hand.

Why one hour and not another length was not recorded.

## Consequences

- The store can be unavailable for up to an hour longer than necessary. Deleting the file and restarting the agent ends the pause.
- If the site closes itself to programs for good, this server stops working.
- The pause was tested on a fake site only. On the live site no block followed after the change.
