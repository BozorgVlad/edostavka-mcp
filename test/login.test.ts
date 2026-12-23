import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openBrowser } from "../src/browser.js";
import { Blocked, LoginRequired, Unreachable, WindowClosed } from "../src/errors.js";
import type { AccountState } from "../src/edostavka.js";
import { LoginAttempt, waitUntilReady } from "../src/login.js";
import { readPause, savePause } from "../src/pause.js";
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

test("an old block does not fail a login started after the pause", async () => {
  let opened = 0;
  let fail = (_: Error) => {};
  const attempt = new LoginAttempt(() => (opened++, opened === 1 ? new Promise((_, reject) => (fail = reject)) : Promise.resolve()), 20);
  assert.equal(await attempt.wait(), false);
  fail(new Blocked(Date.now() - 1));
  await new Promise(setImmediate);
  assert.equal(await attempt.wait(), true);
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
function fakeWindow(steps: (AccountState | "offline" | "blocked")[], { token = "member", askMs = 0 } = {}) {
  const saved: string[] = [];
  let asked = 0;
  let step = -1;
  const send = async (method: string): Promise<any> => {
    if (method === "Target.getTargets") {
      if (++step >= steps.length) throw new WindowClosed();
      return { targetInfos: [{ type: "page" }] };
    }
    return { cookies: [{ name: "apiToken", value: "stranger", domain: "example.com" }, { name: "apiToken", value: token, domain: "edostavka.by" }] };
  };
  const state = async (): Promise<AccountState> => {
    asked++;
    const now = steps[Math.min(step, steps.length - 1)]!;
    if (now === "offline") throw new Unreachable();
    if (now === "blocked") throw new Blocked(Date.now());
    return now;
  };
  const done = waitUntilReady(send, new AbortController().signal, { state, save: (t) => void saved.push(t), pollMs: 1, askMs });
  return { done, saved, polls: () => step + 1, asked: () => asked };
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

test("a blocked site ends the login instead of polling for ten minutes", async () => {
  const { done, polls } = fakeWindow(["signed_out", "blocked", "ready"]);
  await assert.rejects(done, Blocked);
  assert.equal(polls(), 2);
});

test("the pause is kept in a file, and a damaged or distant one is ignored", () => {
  const dir = mkdtempSync(join(tmpdir(), "edostavka-test-"));
  try {
    const file = join(dir, "new", "blocked-until");
    assert.equal(readPause(file), 0);
    const until = Date.now() + 60_000;
    savePause(until, file);
    assert.equal(readPause(file), until);
    writeFileSync(file, "nonsense");
    assert.equal(readPause(file), 0);
    // A wrong clock must not block the store for years.
    writeFileSync(file, String(Date.now() + 1e10));
    assert.equal(readPause(file), 0);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the site is not asked on every look at the window", async () => {
  const { done, asked } = fakeWindow(["signed_out", "signed_out", "signed_out", "signed_out"], { askMs: 60_000 });
  await assert.rejects(done, /вход не выполнен/);
  // Once at the start and once more after the window was closed.
  assert.equal(asked(), 2);
});

test("a login made just before the window was closed is kept", async () => {
  const { done, saved } = fakeWindow(["signed_out", "ready"], { askMs: 60_000 });
  await done;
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
