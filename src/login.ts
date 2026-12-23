import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Api, SITE } from "./api.js";
import { openBrowser } from "./browser.js";
import { Edostavka } from "./edostavka.js";
import { ShopError } from "./errors.js";
import { DATA_DIR, saveToken } from "./token.js";

const LOGIN_TIMEOUT_MS = 10 * 60_000;
const PROFILE_PREFIX = "login-";

function removeProfile(path: string) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // Windows may still hold a file; the next login tries again.
    console.error(`Не удалось удалить временный профиль ${path}`);
  }
}

/** Profiles left by a killed process. Younger ones may belong to a login that is still running. */
function removeOldProfiles() {
  for (const name of readdirSync(DATA_DIR)) {
    const path = join(DATA_DIR, name);
    if (name.startsWith(PROFILE_PREFIX) && Date.now() - statSync(path).birthtimeMs > 2 * LOGIN_TIMEOUT_MS) removeProfile(path);
  }
}

/**
 * The user signs in by hand in a separate, temporary browser profile; only the
 * apiToken cookie is kept. The token is never printed.
 */
export async function login(signal: AbortSignal): Promise<void> {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  removeOldProfiles();
  const profile = mkdtempSync(join(DATA_DIR, PROFILE_PREFIX));
  let browser: ReturnType<typeof openBrowser> | undefined;
  try {
    browser = openBrowser(profile, [`${SITE}/login`]);
    const deadline = Date.now() + LOGIN_TIMEOUT_MS;
    let siteError = "";
    while (Date.now() < deadline) {
      await sleep(3_000, undefined, { signal });
      const { targetInfos } = await browser.send<{ targetInfos: { type: string }[] }>("Target.getTargets");
      if (!targetInfos.some((t) => t.type === "page")) throw new ShopError("Окно браузера закрыто, вход не выполнен.");
      const { cookies } = await browser.send<{ cookies: { name: string; value: string; domain: string }[] }>("Storage.getCookies");
      const token = cookies.find((c) => c.name === "apiToken" && /(^|\.)edostavka\.by$/.test(c.domain))?.value;
      if (!token) continue;
      try {
        if (!(await new Edostavka(new Api(() => token)).signedIn())) continue;
      } catch (e) {
        // A short outage must not close the window while the user is typing.
        siteError = e instanceof Error ? ` Последняя ошибка: ${e.message}` : "";
        continue;
      }
      saveToken(token);
      return;
    }
    throw new ShopError(`Вход не выполнен за 10 минут.${siteError}`);
  } finally {
    await browser?.close();
    removeProfile(profile);
  }
}

/** Lets short tool calls follow one long login. */
export class LoginAttempt {
  #running: Promise<unknown> | undefined;
  #failure: unknown;

  constructor(
    private readonly run: () => Promise<void>,
    // Some clients give up on a tool call after 60 seconds.
    private readonly waitMs = 30_000,
  ) {}

  get active() {
    return Boolean(this.#running || this.#failure);
  }

  /** Starts a login or joins the current one. False means it is still going on. */
  async wait(): Promise<boolean> {
    // A failure nobody has seen is reported before a new window opens.
    let failure = this.#failure;
    if (!failure) {
      // The promise carries the failure, so every waiting call learns about it.
      this.#running ??= this.run()
        .then(() => undefined, (e: unknown) => (this.#failure = e))
        .finally(() => (this.#running = undefined));
      const finished = this.#running.then((error) => ({ error }));
      const result = await Promise.race([finished, sleep(this.waitMs, undefined, { ref: false })]);
      if (!result) return false;
      failure = result.error;
    }
    this.#failure = undefined;
    if (failure) throw failure;
    return true;
  }
}
