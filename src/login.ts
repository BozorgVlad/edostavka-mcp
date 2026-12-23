import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Api, SITE } from "./api.js";
import { openBrowser } from "./browser.js";
import { Edostavka, type AccountState } from "./edostavka.js";
import { Blocked, LoginRequired, ShopError, WindowClosed } from "./errors.js";
import { readPause } from "./pause.js";
import { DATA_DIR, readToken, saveToken } from "./token.js";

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

type Send = ReturnType<typeof openBrowser>["send"];
interface Cookie { name: string; value: string; domain: string }

const accountState = (token: string) => new Edostavka(new Api(() => token)).accountState();

/** The saved token, if its account only lacks an address. */
async function tokenWithoutAddress(): Promise<string | undefined> {
  try {
    const token = readToken();
    return token && (await accountState(token)) === "no_address" ? token : undefined;
  } catch (e) {
    if (e instanceof LoginRequired) return undefined;
    throw e;
  }
}

/** Opens the site already signed in, so that only the address is left to fill in. */
async function openSignedIn(send: Send, token: string) {
  const { targetInfos } = await send<{ targetInfos: { type: string; targetId: string }[] }>("Target.getTargets");
  await send("Storage.setCookies", { cookies: [{ name: "apiToken", value: token, url: `${SITE}/`, httpOnly: true, secure: true }] });
  await send("Target.createTarget", { url: SITE });
  for (const { type, targetId } of targetInfos) if (type === "page") await send("Target.closeTarget", { targetId });
}

/**
 * Follows the window until the user has signed in and has a delivery address.
 * The login is saved as soon as it works, so closing the window later keeps it.
 * The window is looked at often, the site is asked only for a new token or once in `askMs`.
 */
export async function waitUntilReady(
  send: Send,
  signal: AbortSignal,
  { state: stateOf = accountState, save = saveToken as (token: string) => void, pollMs = 2_000, askMs = 10_000, timeoutMs = LOGIN_TIMEOUT_MS } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let token: string | undefined;
  let saved: string | undefined;
  let asked: { token: string; at: number } | undefined;
  let siteError = "";
  const missing = () => (saved ? "адрес доставки не указан. Вход сохранён, всё, кроме изменения корзины, уже работает." : "вход не выполнен.");

  /** Saves a working login. True when there is an address too. */
  const check = async (current: string): Promise<boolean> => {
    asked = { token: current, at: Date.now() };
    let state: AccountState;
    try {
      state = await stateOf(current);
      siteError = "";
    } catch (e) {
      // Without the site there is no way to tell whether the login worked.
      if (e instanceof Blocked) throw e;
      // A short outage must not close the window while the user is typing.
      siteError = e instanceof Error ? ` Последняя ошибка: ${e.message}` : "";
      return false;
    }
    if (state === "signed_out") return false;
    if (current !== saved) save((saved = current));
    return state === "ready";
  };

  while (Date.now() < deadline) {
    await sleep(pollMs, undefined, { signal });
    try {
      const { targetInfos } = await send<{ targetInfos: { type: string }[] }>("Target.getTargets");
      if (!targetInfos.some((t) => t.type === "page")) throw new WindowClosed();
      const { cookies } = await send<{ cookies: Cookie[] }>("Storage.getCookies");
      token = cookies.find((c) => c.name === "apiToken" && /(^|\.)edostavka\.by$/.test(c.domain))?.value;
    } catch (e) {
      if (!(e instanceof WindowClosed)) throw e;
      // The user may have finished since the site was last asked.
      if (token && (await check(token))) return;
      throw new ShopError(`Окно браузера закрыто, ${missing()}`);
    }
    if (!token || (asked?.token === token && Date.now() - asked.at < askMs)) continue;
    if (await check(token)) return;
  }
  throw new ShopError(`Время ожидания вышло: ${missing()}${siteError}`);
}

/**
 * The user signs in and sets the address by hand in a separate, temporary
 * browser profile; only the apiToken cookie is kept. The token is never printed.
 */
export async function login(signal: AbortSignal): Promise<void> {
  const pausedUntil = readPause();
  if (pausedUntil > Date.now()) throw new Blocked(pausedUntil);
  const known = await tokenWithoutAddress();
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  removeOldProfiles();
  const profile = mkdtempSync(join(DATA_DIR, PROFILE_PREFIX));
  let browser: ReturnType<typeof openBrowser> | undefined;
  try {
    browser = openBrowser(profile, [known ? "about:blank" : `${SITE}/login`]);
    if (known) await openSignedIn(browser.send, known);
    await waitUntilReady(browser.send, signal);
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
    if (failure instanceof Blocked && failure.until <= Date.now()) failure = this.#failure = undefined;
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
