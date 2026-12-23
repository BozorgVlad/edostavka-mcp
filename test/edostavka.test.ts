import assert from "node:assert/strict";
import { test } from "node:test";
import { Api } from "../src/api.js";
import { Edostavka } from "../src/edostavka.js";
import { AddressRequired, LoginRequired, SiteChanged, Unreachable } from "../src/errors.js";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const brokenBody = () => new ReadableStream({ pull: (c) => c.error(new Error("reset")) }, { highWaterMark: 0 });

interface Options {
  address?: boolean;
  token?: string | null;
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
function fakeSite({ address = true, token = "user", intercept }: Options = {}) {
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
  const fetchFn = (async (url: string, init: RequestInit) => {
    const path = new URL(url).searchParams.get("path");
    // Only the headers of the home page matter: its body must not be needed.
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

  return { shop: new Edostavka(new Api(() => token ?? undefined, fetchFn)), cart, soldOut, seen };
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
  await shop.search(["сметана"], first5);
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
