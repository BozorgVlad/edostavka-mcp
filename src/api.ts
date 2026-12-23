import { setTimeout as sleep } from "node:timers/promises";
import { Blocked, LoginRequired, ShopError, SiteChanged, Unreachable } from "./errors.js";
import { PAUSE_MS, readPause, savePause } from "./pause.js";
import { readToken } from "./token.js";

export const SITE = "https://edostavka.by";
const CACHE_MS = 5 * 60_000;

interface CallOptions {
  body?: unknown;
  /** Works without a login: falls back to a guest session. */
  guest?: boolean;
  /** Repeats of the same request within a few minutes get the same answer. */
  cache?: boolean;
  /** Stops before the next request; a request already sent is never cut off. */
  signal?: AbortSignal | undefined;
}
interface ApiOptions {
  pause?: { read: () => number; save: (until: number) => void };
  /**
   * Time between the starts of two requests.
   * ponytail: counted per process; share it through a file if several clients at once still get blocked.
   */
  intervalMs?: number;
}
interface Answer { status: number; ok: boolean; cookies: string[]; text: string }

/** HTTP access to the site: tokens, guest session, errors. Knows nothing about products. */
export class Api {
  #guestToken: string | undefined;
  /** Probably an expired login. Searches skip it for a while, or each of them would cost one more request. */
  #refused: { token: string; until: number } | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #blockedUntil = 0;
  /** Shared with the login window, which has its own Api. */
  static #nextRequestAt = 0;
  #cache = new Map<string, { until: number; data: unknown }>();
  readonly #pause: NonNullable<ApiOptions["pause"]>;
  readonly #intervalMs: number;

  constructor(
    private readonly getToken: () => string | undefined = readToken,
    private readonly fetchFn: typeof fetch = fetch,
    { pause = { read: readPause, save: savePause }, intervalMs = 500 }: ApiOptions = {},
  ) {
    this.#pause = pause;
    this.#intervalMs = intervalMs;
  }

  /** After a login the same search may give another store's prices. */
  clearCache() {
    // A new map, so that a request already on its way stores its answer in the old one.
    this.#cache = new Map();
    this.#refused = undefined;
  }

  /** One request at a time, to stay gentle with the site. */
  call<T>(method: string, path: string, options: CallOptions = {}): Promise<T> {
    const run = this.#queue.then(() => this.#send(method, path, options));
    this.#queue = run.catch(() => {});
    return run as Promise<T>;
  }

  async #send(method: string, path: string, { body, guest, cache, signal }: CallOptions): Promise<unknown> {
    if (signal?.aborted) throw new ShopError("Запрос отменён.");
    const own = this.#ownToken(guest);
    const answers = this.#cache;
    const key = JSON.stringify([own, method, path, body]);
    for (const [k, { until }] of answers) if (until <= Date.now()) answers.delete(k);
    const cached = cache && answers.get(key);
    if (cached) return cached.data;
    const data = await this.#request(own, method, path, { body, guest });
    if (cache) answers.set(key, { until: Date.now() + CACHE_MS, data });
    return data;
  }

  async #request(own: string | undefined, method: string, path: string, { body, guest }: Pick<CallOptions, "body" | "guest">): Promise<unknown> {
    const request = (token: string, mayBeExpired = false) =>
      this.#fetch(`${SITE}/api/v2?path=${encodeURIComponent(path)}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", Cookie: `apiToken=${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }, mayBeExpired);

    // An old session, own or guest, may be refused with an HTML page too, so its refusal does not prove a block.
    const skip = guest && own === this.#refused?.token && Date.now() < (this.#refused?.until ?? 0);
    let answer = own && !skip ? await request(own, true) : undefined;
    if (own && answer && rejected(answer)) this.#refused = { token: own, until: Date.now() + CACHE_MS };
    // It works after all: drop what was found as a guest meanwhile.
    else if (answer && this.#refused) this.clearCache();
    if (guest && (!answer || rejected(answer))) {
      const cached = this.#guestToken;
      answer = await request((this.#guestToken ??= await this.#newGuestToken()), Boolean(cached));
      // The cached guest session may have expired: open a new one once.
      if (rejected(answer) && cached) answer = await request((this.#guestToken = await this.#newGuestToken()));
      if (rejected(answer)) {
        this.#guestToken = undefined;
        // Even a new visitor is refused.
        throw this.#block();
      }
    }
    if (!answer || rejected(answer)) {
      // Expired login or a block? If the same data is still open to guests, it is the login.
      if (answer && isPage(answer)) await this.#request(undefined, "GET", "user/short-profile", { guest: true });
      throw new LoginRequired();
    }
    return parse(answer);
  }

  #ownToken(guest: boolean | undefined) {
    try {
      return this.getToken();
    } catch (e) {
      if (guest && e instanceof LoginRequired) return undefined;
      throw e;
    }
  }

  /** The same anonymous session any visitor gets from the home page. */
  async #newGuestToken(): Promise<string> {
    const { cookies, status } = await this.#fetch(SITE);
    const token = cookies.find((c) => c.startsWith("apiToken="))?.slice("apiToken=".length).split(";")[0];
    // Every visitor gets a session here, unless the site shows a check or a refusal instead.
    if (!token && status < 500) throw this.#block();
    if (!token) throw new Unreachable();
    return token;
  }

  /** Without `init` this is the home page: only its cookies matter, so its body is not read. */
  async #fetch(url: string, init?: RequestInit, mayBeExpired = false): Promise<Answer> {
    const until = Math.max(this.#blockedUntil, this.#pause.read());
    if (until > Date.now()) throw new Blocked(until);
    const now = performance.now();
    const start = Math.max(now, Api.#nextRequestAt);
    Api.#nextRequestAt = start + this.#intervalMs;
    await sleep(start - now);
    let answer: Answer;
    try {
      const res = await this.fetchFn(url, {
        ...init,
        headers: { ...(init?.headers as Record<string, string>), "User-Agent": "edostavka-mcp/0.1 (unofficial)" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!init) await res.body?.cancel();
      answer = { status: res.status, ok: res.ok, cookies: res.headers.getSetCookie(), text: init ? await res.text() : "" };
    } catch {
      throw new Unreachable();
    }
    if (blocked(answer) && !(mayBeExpired && rejected(answer))) throw this.#block();
    return answer;
  }

  #block() {
    this.#blockedUntil = Date.now() + PAUSE_MS;
    this.#pause.save(this.#blockedUntil);
    return new Blocked(this.#blockedUntil);
  }
}

const rejected = ({ status }: Answer) => status === 401 || status === 403;
const isPage = ({ text }: Answer) => text.trimStart().startsWith("<");
/** A page instead of data is the site's check for programs. */
const blocked = (answer: Answer) => answer.status === 429 || ((answer.status === 200 || answer.status === 403) && isPage(answer));

function parse({ status, ok, text }: Answer): unknown {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SiteChanged(`HTTP ${status}`);
  }
  if (ok) return data;
  const message = Array.isArray(data) ? data.map((x) => x?.message).filter(Boolean).join("; ") : "";
  // Marked and cut: this text is written by the site, not by this server.
  throw new ShopError(message ? `Сообщение сайта: ${message.slice(0, 300)}` : `Ошибка Едоставки: HTTP ${status}.`);
}
