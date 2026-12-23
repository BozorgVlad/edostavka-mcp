import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openBrowser } from "../src/browser.js";
import { LoginRequired } from "../src/errors.js";
import { LoginAttempt } from "../src/login.js";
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
