import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openBrowser } from "../src/browser.js";
import { LoginRequired, Unreachable, WindowClosed } from "../src/errors.js";
import type { AccountState } from "../src/edostavka.js";
import { LoginAttempt, waitUntilReady } from "../src/login.js";
import { readToken, saveToken } from "../src/token.js";

// LoginAttempt never keeps the process alive by itself; here nothing else does.
const keepAlive = setInterval(() => {}, 1_000);
after(() => clearInterval(keepAlive));

test("repeated calls join one login instead of opening more windows", async () => {
  let opened = 0;
  let finish = () => {};
  const attempt = new LoginAttempt(() => (opened++, new Promise((resolve) => (finish = resolve))), 20);
  assert.deepEqual(await Promise.all([attempt.wait(), attempt.wait()]), [false, false]);
  assert.equal(attempt.active, true);
  finish();
  assert.equal(await attempt.wait(), true);
  assert.equal(opened, 1);
  assert.equal(attempt.active, false);
});

test("a login that failed between calls is reported before a new window opens", async () => {
  let opened = 0;
  let fail = (_: Error) => {};
  const attempt = new LoginAttempt(() => (opened++, new Promise((_, reject) => (fail = reject))), 20);
  assert.equal(await attempt.wait(), false);
  fail(new Error("closed"));
  await new Promise(setImmediate);
  await assert.rejects(attempt.wait(), /closed/);
  assert.equal(opened, 1);
  assert.equal(await attempt.wait(), false);
  assert.equal(opened, 2);
});

test("a failed login is reported to every waiting call", async () => {
  const attempt = new LoginAttempt(async () => {
    throw new Error("closed");
  });
  const results = await Promise.allSettled([attempt.wait(), attempt.wait()]);
  assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected"]);
  assert.equal(attempt.active, false);
});

/** A window where every poll sees the next step; after the last one the user closes it. */
function fakeWindow(steps: (AccountState | "offline")[], token = "member") {
  const saved: string[] = [];
  let step = -1;
  const send = async (method: string): Promise<any> => {
    if (method === "Target.getTargets") {
      if (++step >= steps.length) throw new WindowClosed();
      return { targetInfos: [{ type: "page" }] };
    }
    return { cookies: [{ name: "apiToken", value: "stranger", domain: "example.com" }, { name: "apiToken", value: token, domain: "edostavka.by" }] };
  };
  const state = async (): Promise<AccountState> => {
    const now = steps[step]!;
    if (now === "offline") throw new Unreachable();
    return now;
  };
  const done = waitUntilReady(send, new AbortController().signal, { state, save: (t) => void saved.push(t), pollMs: 1 });
  return { done, saved, polls: () => step + 1 };
}

test("the window stays open until there is a login and an address", async () => {
  const { done, saved, polls } = fakeWindow(["signed_out", "no_address", "offline", "no_address", "ready", "ready"]);
  await done;
  assert.equal(polls(), 5);
  assert.deepEqual(saved, ["member"]);
});

test("a window closed before the address keeps the login", async () => {
  const { done, saved } = fakeWindow(["signed_out", "no_address"]);
  await assert.rejects(done, /адрес доставки не указан\. Вход сохранён/);
  assert.deepEqual(saved, ["member"]);
});

test("a window closed before the login saves nothing", async () => {
  const { done, saved } = fakeWindow(["signed_out"]);
  await assert.rejects(done, /вход не выполнен/);
  assert.deepEqual(saved, []);
});

test("a browser that cannot start is not reported as a closed window", async () => {
  const dir = mkdtempSync(join(tmpdir(), "edostavka-test-"));
  const previous = process.env.CHROME_PATH;
  process.env.CHROME_PATH = dir; // exists, but is not a program
  try {
    await assert.rejects(async () => {
      const browser = openBrowser(dir, []);
      try {
        await browser.send("Target.getTargets");
      } finally {
        await browser.close();
      }
    }, /Не удалось запустить браузер/);
  } finally {
    if (previous === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = previous;
    rmSync(dir, { recursive: true });
  }
});

test("the token file is replaced whole, and a damaged one asks to sign in", () => {
  const dir = mkdtempSync(join(tmpdir(), "edostavka-test-"));
  try {
    const file = join(dir, "token");
    assert.equal(readToken(file), undefined);
    saveToken("first", file);
    saveToken("second", file);
    assert.equal(readToken(file), "second");
    assert.deepEqual(readdirSync(dir), ["token"]);
    assert.throws(() => saveToken("a; b=c", file));
    writeFileSync(file, "a; b=c");
    assert.throws(() => readToken(file), LoginRequired);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
