import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

/** Runs the real server with an empty home folder, so no saved login is used and no request is sent. */
test("the server speaks MCP over stdio and exits with its client", { timeout: 20_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), "edostavka-test-"));
  const server = spawn(process.execPath, [join(import.meta.dirname, "../src/index.js")], {
    // CHROME_PATH exists but is not a program: a mistake must not open a real window.
    env: { ...process.env, HOME: home, USERPROFILE: home, CHROME_PATH: home },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise((resolve) => server.once("exit", resolve));
  try {
    const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const request = async (method: string, params: object) => {
      send({ id: ++id, method, params });
      return JSON.parse((await lines.next()).value).result;
    };
    await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    send({ method: "notifications/initialized" });

    const { tools } = await request("tools/list", {});
    assert.deepEqual(tools.map((t: { name: string }) => t.name).sort(), ["get_cart", "get_orders", "get_product", "login", "search_products", "update_cart"]);

    assert.doesNotMatch(JSON.stringify(tools), /anyOf|oneOf|\$ref|exclusiveM/);

    const cart = await request("tools/call", { name: "get_cart", arguments: {} });
    assert.equal(cart.isError, true);
    assert.match(cart.content[0].text, /вызови инструмент login/);

    const item = { id: 1, quantity: 1 };
    const twice = await request("tools/call", { name: "update_cart", arguments: { items: [item, item] } });
    assert.match(twice.content[0].text, /не должны повторяться/);

    mkdirSync(join(home, ".edostavka-mcp"));
    writeFileSync(join(home, ".edostavka-mcp", "blocked-until"), String(Date.now() + 60_000));
    const login = await request("tools/call", { name: "login", arguments: {} });
    assert.match(login.content[0].text, /не принимает запросы/);

    server.stdin.end();
    assert.equal(await exited, 0);
  } finally {
    server.kill();
    rmSync(home, { recursive: true, force: true });
  }
});
