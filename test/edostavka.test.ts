import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Api } from "../src/api.js";
import { Edostavka } from "../src/edostavka.js";
import { AddressRequired, Blocked, LoginRequired, SiteChanged, Unreachable } from "../src/errors.js";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const brokenBody = () => new ReadableStream({ pull: (c) => c.error(new Error("reset")) }, { highWaterMark: 0 });

interface Options {
  address?: boolean;
  token?: string | null;
  /** Shared by several sites to imitate several server processes. */
  pause?: { until: number };
  /** Replaces the home page, where guest sessions come from. */
  home?: () => Response;
  intervalMs?: number;
  /** Return a response, or throw, to replace the normal answer to a request. */
  intercept?: (request: { method: string; path: string; cookie: string; body: any }, seen: { method: string }[]) => Response | undefined;
}

const review = {
  ratings: { rating5Count: 3, rating4Count: 0, rating3Count: 0, rating2Count: 0, rating1Count: 1 },
  reviews: [
    { userName: "СЕКРЕТ", reviewDate: Date.parse("2026-12-22T22:30:00Z") / 1000, review: " Вкусно ".concat("а".repeat(400)), rating: 5 },
    { userName: "СЕКРЕТ", reviewDate: null, review: "", rating: 1 },
  ],
};

/** Imitates what the live site was seen doing on 2026-12-23. */
function fakeSite({ address = true, token = "user", pause = { until: 0 }, intervalMs = 0, home, intercept }: Options = {}) {
  const catalog: Record<number, { name: string; step: number; max: number; unit: string }> = {
    1: { name: "Сметана", step: 1, max: 100, unit: "шт" },
    2: { name: "Картофель", step: 2.6, max: 100, unit: "кг" },
    3: { name: "Икра", step: 1, max: 70, unit: "шт" },
    4: { name: "Молча пропущен", step: 1, max: 0, unit: "шт" },
  };
  const cart = new Map<number, number>();
  const soldOut = new Set<number>();
  const seen: { method: string; path: string; cookie: string; body: any }[] = [];
  const raw = (id: number) => {
    const p = catalog[id]!;
    return {
      productId: id, productName: p.name, messages: [], price: { discountedPrice: 2, basePrice: 2, measurePrice: p.unit === "кг" ? "0" : "9.2" },
      productRating: { productRating: 4, productRatingCount: 4 },
      restInformation: { isAvailable: id !== 3, deliveryCountMax: p.max },
      quantityInfo: { quantityInBasket: cart.get(id) ?? 0, quantityInOrder: 1, startOrderFrom: p.step, division: p.step, measure: p.unit },
    };
  };
  const basket = () => ({
    availableItems: [...cart.keys()].filter((id) => !soldOut.has(id)).map(raw),
    unavailableItems: [...cart.keys()].filter((id) => soldOut.has(id)).map(raw),
    basketPrice: { paymentAmount: 5 },
  });

  let guests = 0;
  const session = { token };
  const fetchFn = (async (url: string, init: RequestInit) => {
    const path = new URL(url).searchParams.get("path");
    // Only the headers of the home page matter: its body must not be needed.
    if (!path && home) return (guests++, home());
    if (!path) return new Response(brokenBody(), { headers: { "set-cookie": `apiToken=guest${++guests}; Path=/; HttpOnly` } });
    const cookie = (init.headers as Record<string, string>).Cookie!;
    const method = init.method!;
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    seen.push({ method, path, cookie, body });
    const replaced = intercept?.({ method, path, cookie, body }, seen);
    if (replaced) return replaced;
    if (cookie === "apiToken=expired") return json({ unauthorized: true }, 401);
    if (path === "search/full") {
      const start = (body.pageNumber - 1) * body.limit;
      const products = [raw(1), raw(2), raw(3)].slice(start, start + body.limit);
      return json({ listing: { products, productsAmount: 3, pageAmount: Math.ceil(3 / body.limit) }, correction: body.query === "сметанна" ? "Сметана" : "" });
    }
    if (path.startsWith("product/")) return json({ product: { ...raw(1), customPropertyGroup: [{ propertyName: "Жирность", propertyValue: ["20%"] }, { propertyName: "Пусто", propertyValue: null }] }, review });
    if (path === "user/short-profile") return json({ dateRegistration: 1, currentRecipient: address ? { address: "СЕКРЕТ" } : null });
    if (path === "orders") return json({ orders: [{ id: 6 }, { id: 7 }] });
    if (path.startsWith("orders/")) {
      const createdAt = Date.parse("2026-12-22T22:30:00Z") / 1000;
      return json({ id: 7, createdAt, totalPrice: 9, recipient: "СЕКРЕТ", products: [raw(1)] });
    }
    if (path === "basket" && method === "POST") {
      const p = catalog[body.productId];
      if (!p) return json([{ message: "Данные не найдены" }], 404);
      const quantity = Math.min(p.max, p.step * Math.max(1, Math.floor(body.quantityInBasket / p.step + 1e-9)));
      if (address && quantity) cart.set(body.productId, quantity);
    }
    if (path === "basket" && method === "DELETE") for (const id of body.productIds) cart.delete(id);
    if (path === "basket") return json(basket());
    throw new Error(`unexpected ${method} ${path}`);
  }) as unknown as typeof fetch;

  const memory = { read: () => pause.until, save: (until: number) => void (pause.until = until) };
  const api = new Api(() => session.token ?? undefined, fetchFn, { pause: memory, intervalMs });
  return { shop: new Edostavka(api), api, cart, soldOut, seen, pause, session, homeVisits: () => guests };
}

const writes = (seen: { method: string; path: string }[]) => seen.filter((r) => r.path === "basket" && r.method !== "GET").length;
const statuses = (changes: { status: string }[]) => changes.map((c) => c.status);

const first5 = { limit: 5, page: 1, sort: "relevance" } as const;

test("search works as a guest, tells how much was found and reuses one session", async () => {
  const { shop, seen } = fakeSite({ token: null });
  const [first, second] = await shop.search(["сметанна", "a&b=c"], { limit: 2, page: 1, sort: "relevance" });
  assert.deepEqual(first!.products!.map((p) => p.name), ["Сметана", "Картофель"]);
  assert.deepEqual([first!.total, first!.page, first!.pages, first!.correctedTo], [3, 1, 2, "Сметана"]);
  assert.equal(second!.query, "a&b=c");
  assert.equal(second!.correctedTo, undefined);
  assert.equal(seen[1]!.body.query, "a&b=c");
  assert.ok(seen.every((r) => r.cookie === "apiToken=guest1"));
});

test("goods sold by weight do not claim a zero price per kilogram", async () => {
  const [result] = await fakeSite().shop.search(["сметана"], first5);
  assert.deepEqual(result!.products!.map((p) => p.pricePerMeasure), ["9.2", undefined, "9.2"]);
});

test("search passes the page and always the sort, which the site would remember", async () => {
  const { shop, seen } = fakeSite();
  const [result] = await shop.search(["сметана"], { limit: 2, page: 2, sort: "cheap" });
  assert.deepEqual(result!.products!.map((p) => p.name), ["Икра"]);
  await shop.search(["сметана"], first5);
  assert.deepEqual(seen.map((r) => [r.body.pageNumber, r.body.sortId]), [[2, 2], [1, 5]]);
});

test("search falls back to a guest when the saved login has expired", async () => {
  const [result] = await fakeSite({ token: "expired" }).shop.search(["сметана"], first5);
  assert.equal(result!.products!.length, 3);
});

test("an expired guest session is replaced, even if the refusal is not JSON", async () => {
  const { shop, seen } = fakeSite({
    token: null,
    intercept: ({ cookie }, all) => (cookie === "apiToken=guest1" && all.length > 1 ? new Response("<html>", { status: 403 }) : undefined),
  });
  await shop.search(["сметана"], first5);
  await shop.search(["творог"], first5);
  assert.equal(seen.at(-1)!.cookie, "apiToken=guest2");
});

test("one failing query keeps the other results, all failing is an error", async () => {
  const intercept: Options["intercept"] = ({ body }) => (body?.query === "bad" ? json({}, 500) : undefined);
  const [good, bad] = await fakeSite({ intercept }).shop.search(["ok", "bad"], first5);
  assert.equal(good!.products!.length, 3);
  assert.match(bad!.error!, /HTTP 500/);
  await assert.rejects(fakeSite({ intercept }).shop.search(["bad"], first5), /HTTP 500/);
});

test("a connection lost while reading the body is reported as a network problem", async () => {
  const intercept = () => new Response(brokenBody());
  await assert.rejects(fakeSite({ intercept }).shop.search(["ok"], first5), Unreachable);
});

test("a changed response is an error, not an empty cart or search", async () => {
  const { shop } = fakeSite({ intercept: () => json({}) });
  await assert.rejects(shop.cart(), SiteChanged);
  await assert.rejects(shop.search(["ok"], first5), SiteChanged);
  await assert.rejects(shop.product(1), SiteChanged);
});

test("product card survives empty properties", async () => {
  const product = await fakeSite().shop.product(1);
  assert.equal(product.name, "Сметана");
  assert.deepEqual(product.properties, { Жирность: "20%", Пусто: undefined });
});

test("product card shows ratings and reviews without the names of their authors", async () => {
  const product = await fakeSite().shop.product(1);
  assert.deepEqual([product.rating, product.ratingCount], [4, 4]);
  assert.deepEqual(product.ratingsByStars, { 5: 3, 1: 1 });
  assert.equal(product.latestReviews.length, 1);
  assert.equal(product.latestReviews[0]!.date, "2026-12-23");
  assert.match(product.latestReviews[0]!.text!, /^Вкусно а{293}…$/);
  assert.ok(!JSON.stringify(product).includes("СЕКРЕТ"));
  const unrated = await fakeSite({ intercept: () => json({ product: { productId: 1, productRating: { productRating: 0, productRatingCount: 0 } } }) }).shop.product(1);
  assert.deepEqual([unrated.rating, unrated.latestReviews], [undefined, []]);
});

test("cart changes set the final quantity and leave other products alone", async () => {
  const { shop, cart } = fakeSite();
  cart.set(3, 5);
  await shop.updateCart([{ id: 1, quantity: 3 }]);
  const { changes } = await shop.updateCart([{ id: 1, quantity: 2 }]);
  assert.deepEqual(changes, [{ id: 1, name: "Сметана", requested: 2, wasInCart: 3, inCart: 2, status: "ok", reason: undefined }]);
  assert.deepEqual([...cart], [[3, 5], [1, 2]]);
});

test("the report tells rounded, skipped, unknown and sold out products apart", async () => {
  const { shop, cart, soldOut } = fakeSite();
  soldOut.add(3);
  const { changes } = await shop.updateCart([2, 4, 2_000, 3].map((id) => ({ id, quantity: 3 })));
  assert.deepEqual(statuses(changes), ["adjusted", "failed", "failed", "failed"]);
  assert.match(changes[2]!.reason!, /Сообщение сайта: Данные не найдены/);
  assert.match(changes[3]!.reason!, /нет в наличии/);
  assert.equal(cart.get(2), 2.6);
});

test("a quantity that did not move is not called adjusted", async () => {
  const intercept: Options["intercept"] = ({ method }) => (method === "POST" ? json({}, 500) : undefined);
  const broken = fakeSite({ intercept });
  broken.cart.set(1, 2);
  assert.deepEqual(statuses((await broken.shop.updateCart([{ id: 1, quantity: 5 }])).changes), ["failed"]);

  const limited = fakeSite();
  limited.cart.set(3, 70);
  assert.deepEqual(statuses((await limited.shop.updateCart([{ id: 3, quantity: 71 }])).changes), ["unchanged"]);
});

test("zero removes a product, also a sold out one, and skips absent ones", async () => {
  const { shop, cart, soldOut, seen } = fakeSite();
  cart.set(1, 2).set(2, 2.6);
  soldOut.add(2);
  const { changes } = await shop.updateCart([1, 2].map((id) => ({ id, quantity: 0 })));
  assert.deepEqual(statuses(changes), ["ok", "ok"]);
  assert.equal(cart.size, 0);
  await shop.updateCart([{ id: 1, quantity: 0 }]);
  assert.equal(writes(seen), 1);
});

test("a swap removes the old product only after the new one is in the cart", async () => {
  const swap = [{ id: 1, quantity: 0 }, { id: 2, quantity: 2.6 }];
  const good = fakeSite();
  good.cart.set(1, 1);
  assert.deepEqual(statuses((await good.shop.updateCart(swap)).changes), ["ok", "ok"]);
  assert.deepEqual(good.seen.map((r) => r.method).filter((m) => m !== "GET"), ["POST", "DELETE"]);

  // The site refuses the new product, or says OK and does not add it.
  for (const answer of [json({}, 500), json({})]) {
    const bad = fakeSite({ intercept: ({ method }) => (method === "POST" ? answer : undefined) });
    bad.cart.set(1, 1);
    const { changes } = await bad.shop.updateCart(swap);
    assert.deepEqual(statuses(changes), ["failed", "failed"]);
    assert.match(changes[0]!.reason!, /не удалено/);
    assert.deepEqual([...bad.cart], [[1, 1]]);
  }

  // Whether the new product arrived is unknown.
  const blind = fakeSite({ intercept: ({ method, path }, seen) => (path === "basket" && method === "GET" && writes(seen as never) ? json({}, 500) : undefined) });
  blind.cart.set(1, 1);
  await blind.shop.updateCart(swap);
  assert.equal(blind.cart.get(1), 1);
});

test("a failed removal does not cancel the additions", async () => {
  const { shop, cart, soldOut } = fakeSite({ intercept: ({ method }) => (method === "DELETE" ? json({}, 500) : undefined) });
  cart.set(1, 1);
  const { changes } = await shop.updateCart([{ id: 1, quantity: 0 }, { id: 2, quantity: 2.6 }]);
  assert.deepEqual(statuses(changes), ["failed", "ok"]);

  soldOut.add(1);
  const again = await shop.updateCart([{ id: 1, quantity: 0 }]);
  assert.deepEqual(statuses(again.changes), ["failed"]);
});

test("when the final check fails, the caller still learns that the cart may have changed", async () => {
  const { shop, cart } = fakeSite({
    intercept: ({ method, path }, seen) => (path === "basket" && method === "GET" && writes(seen as never) ? json({}, 500) : undefined),
  });
  const result = await shop.updateCart([{ id: 1, quantity: 1 }]);
  assert.equal(cart.get(1), 1);
  assert.deepEqual(statuses(result.changes), ["unknown"]);
  assert.match(result.warning!, /get_cart/);
});

test("writing stops after a network failure and after cancellation", async () => {
  const items = [1, 2, 3].map((id) => ({ id, quantity: 1 }));
  const offline = fakeSite({
    intercept: ({ method }) => {
      if (method === "POST") throw new Error("offline");
      return undefined;
    },
  });
  const { changes } = await offline.shop.updateCart(items);
  assert.equal(writes(offline.seen), 1);
  assert.match(changes[2]!.reason!, /не отправлено/);

  const cancel = new AbortController();
  const cancelled = fakeSite({ intercept: ({ method }) => void (method === "POST" && cancel.abort()) });
  await cancelled.shop.updateCart(items, cancel.signal);
  assert.equal(writes(cancelled.seen), 1);
});

test("parallel updates do not mix their reports", async () => {
  const { shop } = fakeSite();
  const results = await Promise.all([1, 3].map((quantity) => shop.updateCart([{ id: 1, quantity }])));
  assert.deepEqual(results.map((r) => r.changes[0]!.status), ["ok", "ok"]);
});

test("without an address nothing is written", async () => {
  const { shop, seen } = fakeSite({ address: false });
  await assert.rejects(shop.updateCart([{ id: 1, quantity: 1 }]), AddressRequired);
  assert.equal(await shop.accountState(), "no_address");
  assert.equal(writes(seen), 0);
});

test("missing and expired tokens ask to sign in and never leak the token", async () => {
  await assert.rejects(fakeSite({ token: null }).shop.cart(), LoginRequired);
  await assert.rejects(fakeSite({ token: "expired" }).shop.cart(), (e: Error) => e instanceof LoginRequired && !e.message.includes("expired"));
  assert.equal(await fakeSite({ token: "expired" }).shop.accountState(), "signed_out");
});

test("orders come newest first, with the Minsk date and no personal data", async () => {
  const { shop, seen } = fakeSite();
  const orders = await shop.orders(1);
  assert.equal(seen.at(-1)!.path, "orders/7");
  assert.equal(orders[0]!.date, "2026-12-23");
  assert.equal(orders[0]!.products![0]!.name, "Сметана");
  assert.ok(!JSON.stringify(orders).includes("СЕКРЕТ"));
});

test("one broken order keeps the others", async () => {
  const orders = await fakeSite({ intercept: ({ path }) => (path === "orders/7" ? json({}, 404) : undefined) }).shop.orders(2);
  assert.match(orders[0]!.error!, /HTTP 404/);
  assert.equal(orders[1]!.total, 9);
});

const checkPage = (status = 200) => new Response("<!DOCTYPE html><title>Verification</title>", { status });
const items3 = [1, 2, 3].map((id) => ({ id, quantity: 1 }));

for (const [name, page] of [
  ["a browser check", () => checkPage()],
  ["an HTML refusal", () => checkPage(403)],
  ["a rate limit", () => json({}, 429)],
] as const) {
  test(`${name} is a block, not a missing login`, async () => {
    const { shop, seen } = fakeSite({ intercept: page, home: checkPage });
    await assert.rejects(shop.cart(), (e: Error) => e instanceof Blocked && !(e instanceof LoginRequired) && /не вызывай login/.test(e.message));
    await assert.rejects(shop.accountState(), Blocked);
    assert.equal(seen.length, 1);
  });
}

test("a JSON refusal still means a missing login, and a failing server is not a block", async () => {
  await assert.rejects(fakeSite({ intercept: () => json({}, 403) }).shop.cart(), LoginRequired);
  const { shop, pause } = fakeSite({ intercept: () => checkPage(502) });
  await assert.rejects(shop.cart(), SiteChanged);
  assert.equal(pause.until, 0);
});

test("a blocked search sends one request, not one per query", async () => {
  const { shop, seen } = fakeSite({ intercept: () => checkPage() });
  await assert.rejects(shop.search(Array.from({ length: 20 }, (_, i) => `q${i}`), first5), Blocked);
  assert.equal(seen.length, 1);
});

test("an expired login refused with a page still leads to a new login, not to a pause", async () => {
  const intercept: Options["intercept"] = ({ cookie }) => (cookie === "apiToken=old" ? checkPage(403) : undefined);
  const { shop, pause } = fakeSite({ token: "old", intercept });
  assert.equal((await shop.search(["ok"], first5))[0]!.products!.length, 3);
  await assert.rejects(shop.cart(), LoginRequired);
  assert.equal(await shop.accountState(), "signed_out");
  assert.equal(pause.until, 0);
});

test("an expired login is not tried again for every query", async () => {
  const { shop, seen } = fakeSite({ token: "expired" });
  await shop.search(["a", "b", "c"], first5);
  assert.equal(seen.filter((r) => r.cookie === "apiToken=expired").length, 1);
});

test("a login refused once by mistake is used again after it works", async () => {
  let refuse = true;
  const { shop, seen } = fakeSite({ intercept: ({ cookie }) => (refuse && cookie === "apiToken=user" ? json({}, 403) : undefined) });
  await shop.search(["ok"], first5);
  refuse = false;
  await shop.cart();
  await shop.search(["later"], first5);
  assert.deepEqual([seen.at(-1)!.path, seen.at(-1)!.cookie], ["search/full", "apiToken=user"]);
});

test("a login refused once by mistake is tried again by searches after a while", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    let refuse = true;
    const { shop, seen } = fakeSite({ intercept: ({ cookie }) => (refuse && cookie === "apiToken=user" ? json({}, 403) : undefined) });
    await shop.search(["ok"], first5);
    refuse = false;
    mock.timers.tick(5 * 60_000);
    await shop.search(["ok"], first5);
    assert.equal(seen.at(-1)!.cookie, "apiToken=user");
  } finally {
    mock.timers.reset();
  }
});

test("a block of the data alone is not an expired login, even if the home page works", async () => {
  const { shop, pause, homeVisits } = fakeSite({ intercept: () => checkPage(403) });
  await assert.rejects(shop.cart(), Blocked);
  assert.equal(homeVisits(), 1);
  assert.ok(pause.until > Date.now());
});

test("writing stops when neither the cart nor the home page answers", async () => {
  const { shop, seen } = fakeSite({
    home: () => new Response("", { status: 503 }),
    intercept: ({ method }) => (method === "POST" ? checkPage(403) : undefined),
  });
  await shop.updateCart(items3);
  assert.equal(writes(seen), 1);
});

test("a new guest session refused in JSON is a block too, not a loop", async () => {
  const { shop, seen, homeVisits } = fakeSite({ token: null, intercept: () => json({}, 403) });
  await assert.rejects(shop.search(["a", "b", "c"], first5), Blocked);
  assert.deepEqual([seen.length, homeVisits()], [1, 1]);
});

test("a search from before a login is not reused after it", async () => {
  const site = fakeSite({ token: null, intercept: ({ body }) => void (body.query === "later" && site.api.clearCache()) });
  const { shop, session, seen } = site;
  await shop.search(["ok"], first5);
  session.token = "user";
  await shop.search(["ok"], first5);
  assert.equal(seen.at(-1)!.cookie, "apiToken=user");

  await shop.search(["later"], first5);
  await shop.search(["later"], first5);
  assert.equal(seen.length, 4);
});

test("a guest refused twice is blocked after at most two searches", async () => {
  const { shop, seen } = fakeSite({ token: null, intercept: (_, all) => (all.length > 1 ? checkPage(403) : undefined) });
  await shop.search(["ok"], first5);
  await assert.rejects(shop.search(["a", "b", "c"], first5), Blocked);
  assert.equal(seen.length, 3);
});

test("a home page without a guest session is a block", async () => {
  let requests = 0;
  const pause = { read: () => 0, save: () => {} };
  const fetchFn = (async () => (requests++, checkPage())) as unknown as typeof fetch;
  const shop = new Edostavka(new Api(() => undefined, fetchFn, { pause, intervalMs: 0 }));
  await assert.rejects(shop.search(["a", "b"], first5), Blocked);
  assert.equal(requests, 1);
});

test("a block in the middle of a search keeps the results found before it", async () => {
  const { shop, seen } = fakeSite({ intercept: ({ body }) => (body.query === "bad" ? checkPage() : undefined) });
  const [good, bad, unsent] = await shop.search(["ok", "bad", "later"], first5);
  assert.equal(good!.products!.length, 3);
  assert.match(bad!.error!, /не принимает запросы/);
  assert.match(unsent!.error!, /не принимает запросы/);
  assert.equal(seen.length, 2);
});

test("a block stops cart writes and past orders", async () => {
  const cart = fakeSite({ intercept: ({ method }) => (method === "POST" ? checkPage() : undefined) });
  const result = await cart.shop.updateCart(items3);
  assert.equal(writes(cart.seen), 1);
  assert.deepEqual(statuses(result.changes), ["unknown", "unknown", "unknown"]);
  assert.match(result.changes[2]!.reason!, /не отправлено/);

  const orders = fakeSite({ intercept: ({ path }) => (path.startsWith("orders/") ? checkPage() : undefined) });
  await assert.rejects(orders.shop.orders(2), Blocked);
  assert.equal(orders.seen.length, 2);
});

test("after a block every process leaves the site alone for an hour, then tries once", async () => {
  const pause = { until: 0 };
  const first = fakeSite({ pause, intercept: () => checkPage() });
  await assert.rejects(first.shop.cart(), Blocked);
  assert.ok(Math.abs(pause.until - Date.now() - 3_600_000) < 5_000);

  const second = fakeSite({ pause });
  await assert.rejects(second.shop.search(["ok"], first5), Blocked);
  assert.equal(second.seen.length, 0);

  pause.until = Date.now() - 1;
  assert.equal((await second.shop.search(["ok"], first5))[0]!.products!.length, 3);
});

test("requests keep a distance from each other, also between the shop and the login window", async () => {
  const times: number[] = [];
  const intercept = () => void times.push(performance.now());
  const [shop, login] = [fakeSite({ intervalMs: 40, intercept }).shop, fakeSite({ intervalMs: 40, intercept }).shop];
  await Promise.all([shop.search(["a", "b"], first5), login.accountState()]);
  times.sort((a, b) => a - b);
  assert.equal(times.length, 3);
  // Timers may fire a moment early.
  assert.ok(times[1]! - times[0]! >= 30 && times[2]! - times[1]! >= 30, times.join());
});

test("the same search is not sent twice, until the cache is cleared", async () => {
  const { shop, api, seen } = fakeSite();
  const again = [await shop.search(["ok"], first5), await shop.search(["ok"], first5)];
  assert.deepEqual(again[0], again[1]);
  assert.equal(seen.length, 1);
  await shop.search(["ok"], { ...first5, page: 2 });
  assert.equal(seen.length, 2);
  api.clearCache();
  await shop.search(["ok"], first5);
  assert.equal(seen.length, 3);
});

test("a cached search is asked again after five minutes", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const { shop, seen } = fakeSite();
    await shop.search(["ok"], first5);
    mock.timers.tick(5 * 60_000 - 1);
    await shop.search(["ok"], first5);
    assert.equal(seen.length, 1);
    mock.timers.tick(1);
    await shop.search(["ok"], first5);
    assert.equal(seen.length, 2);
  } finally {
    mock.timers.reset();
  }
});

test("a failed search and the cart are never cached", async () => {
  let fail = true;
  const { shop, seen } = fakeSite({ intercept: ({ path }) => (path === "search/full" && fail ? json({}, 500) : undefined) });
  await assert.rejects(shop.search(["ok"], first5));
  fail = false;
  await shop.search(["ok"], first5);
  await shop.cart();
  await shop.cart();
  assert.equal(seen.length, 4);
});
