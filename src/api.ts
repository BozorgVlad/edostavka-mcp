import { LoginRequired, ShopError, SiteChanged, Unreachable } from "./errors.js";
import { readToken } from "./token.js";

export const SITE = "https://edostavka.by";

interface CallOptions {
  body?: unknown;
  /** Works without a login: falls back to a guest session. */
  guest?: boolean;
  /** Stops before the next request; a request already sent is never cut off. */
  signal?: AbortSignal | undefined;
}
interface Answer { status: number; ok: boolean; cookies: string[]; text: string }

/** HTTP access to the site: tokens, guest session, errors. Knows nothing about products. */
export class Api {
  #guestToken: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly getToken: () => string | undefined = readToken,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** One request at a time, to stay gentle with the site. */
  call<T>(method: string, path: string, options: CallOptions = {}): Promise<T> {
    const run = this.#queue.then(() => this.#send(method, path, options));
    this.#queue = run.catch(() => {});
    return run as Promise<T>;
  }

  async #send(method: string, path: string, { body, guest, signal }: CallOptions): Promise<unknown> {
    if (signal?.aborted) throw new ShopError("Запрос отменён.");
    const request = (token: string) =>
      this.#fetch(`${SITE}/api/v2?path=${encodeURIComponent(path)}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", Cookie: `apiToken=${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    const own = this.#ownToken(guest);
    let answer = own ? await request(own) : undefined;
    if (guest && (!answer || rejected(answer))) {
      const cached = this.#guestToken;
      answer = await request((this.#guestToken ??= await this.#newGuestToken()));
      // The cached guest session may have expired: open a new one once.
      if (rejected(answer) && cached) answer = await request((this.#guestToken = await this.#newGuestToken()));
      if (rejected(answer)) {
        this.#guestToken = undefined;
        throw new ShopError("Едоставка отклонила гостевой запрос. Попробуй позже.");
      }
    }
    if (!answer || rejected(answer)) throw new LoginRequired();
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
    const { cookies } = await this.#fetch(SITE, {}, false);
    const token = cookies.find((c) => c.startsWith("apiToken="))?.slice("apiToken=".length).split(";")[0];
    if (!token) throw new ShopError("Не удалось открыть гостевую сессию Едоставки.");
    return token;
  }

  async #fetch(url: string, init: RequestInit, readBody = true): Promise<Answer> {
    try {
      const res = await this.fetchFn(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), "User-Agent": "edostavka-mcp/0.1 (unofficial)" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!readBody) await res.body?.cancel();
      return { status: res.status, ok: res.ok, cookies: res.headers.getSetCookie(), text: readBody ? await res.text() : "" };
    } catch {
      throw new Unreachable();
    }
  }
}

const rejected = ({ status }: Answer) => status === 401 || status === 403;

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
