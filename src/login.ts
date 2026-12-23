import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Api, SITE } from "./api.js";
import { openBrowser } from "./browser.js";
import { Edostavka, type AccountState } from "./edostavka.js";
import { LoginRequired, ShopError, WindowClosed } from "./errors.js";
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
 */
export async function waitUntilReady(
  send: Send,
  signal: AbortSignal,
  { state: stateOf = accountState, save = saveToken as (token: string) => void, pollMs = 3_000, timeoutMs = LOGIN_TIMEOUT_MS } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let saved: string | undefined;
  let siteError = "";
  const missing = () => (saved ? "адрес доставки не указан. Вход сохранён, всё, кроме изменения корзины, уже работает." : "вход не выполнен.");
  while (Date.now() < deadline) {
    await sleep(pollMs, undefined, { signal });
    let token: string | undefined;
    try {
      const { targetInfos } = await send<{ targetInfos: { type: string }[] }>("Target.getTargets");
      if (!targetInfos.some((t) => t.type === "page")) throw new WindowClosed();
      const { cookies } = await send<{ cookies: Cookie[] }>("Storage.getCookies");
      token = cookies.find((c) => c.name === "apiToken" && /(^|\.)edostavka\.by$/.test(c.domain))?.value;
    } catch (e) {
      if (e instanceof WindowClosed) throw new ShopError(`Окно браузера закрыто, ${missing()}`);
      throw e;
    }
    if (!token) continue;
    let state: AccountState;
    try {
      state = await stateOf(token);
      siteError = "";
    } catch (e) {
      // A short outage must not close the window while the user is typing.
      siteError = e instanceof Error ? ` Последняя ошибка: ${e.message}` : "";
      continue;
    }
    if (state === "signed_out") continue;
    if (token !== saved) save((saved = token));
    if (state === "ready") return;
  }
  throw new ShopError(`Время ожидания вышло: ${missing()}${siteError}`);
}

/**
 * The user signs in and sets the address by hand in a separate, temporary
 * browser profile; only the apiToken cookie is kept. The token is never printed.
 */
export async function login(signal: AbortSignal): Promise<void> {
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
