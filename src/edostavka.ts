import { Api, SITE } from "./api.js";
import { AddressRequired, LoginRequired, ShopError, SiteChanged, Unreachable } from "./errors.js";

export const CART_URL = `${SITE}/cart`;

// Only the fields we use; the site returns many more.
interface RawProduct {
  productId: number;
  productName: string;
  packagingInfo?: string;
  messages?: string[];
  price?: { discountedPrice?: number; basePrice?: number; measurePrice?: string | number; orderAmount?: number };
  restInformation?: { isAvailable?: boolean; deliveryCountMax?: number };
  quantityInfo?: { quantityInBasket?: number; quantityInOrder?: number; startOrderFrom?: number; division?: number; measure?: string };
  legalInfo?: { trademarkName?: string; manufacturerName?: string; countryOfManufacture?: string };
  description?: { composition?: string; productDescription?: string; storagePeriod?: string };
  additionalProperties?: { groupProperty?: RawProperty[] }[];
  customPropertyGroup?: RawProperty[];
  productRating?: { productRating?: number; productRatingCount?: number };
}
interface RawReviews {
  ratings?: Record<string, number>;
  reviews?: { rating?: number; reviewDate?: number; review?: string }[];
}
interface RawProperty { propertyName: string; propertyValue?: string[] | null }
interface RawBasket {
  availableItems: RawProduct[];
  unavailableItems: RawProduct[];
  basketPrice?: { paymentAmount?: number };
}
interface RawSearch { listing?: { products?: RawProduct[]; productsAmount?: number; pageAmount?: number }; correction?: string }
interface RawOrder { id: number; createdAt?: number; totalPrice?: number; products?: RawProduct[] }
interface RawProfile { currentRecipient?: unknown; dateRegistration?: unknown }

/** What the account still lacks before the cart can be changed. */
export type AccountState = "signed_out" | "no_address" | "ready";

/** Sort ids of the site. */
const SORTS = { expensive: 1, cheap: 2, rating: 3, popular: 4, relevance: 5 };
export type Sort = keyof typeof SORTS;
export const SORT_NAMES = Object.keys(SORTS) as [Sort, ...Sort[]];
export interface SearchOptions { limit: number; page: number; sort: Sort }

export interface CartChange { id: number; quantity: number }

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const productUrl = (id: number) => `${SITE}/product/${id}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Long texts only waste the model's context. */
const text = (s: string | undefined, max = 2_000) => (s && s.length > max ? `${s.slice(0, max)}…` : s || undefined);

/** A missing list means the site changed. Never show it as "nothing found". */
function list<T>(value: T[] | undefined, name: string): T[] {
  if (!Array.isArray(value)) throw new SiteChanged(`нет поля ${name}`);
  return value;
}

const minskDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Minsk" });
function day(seconds: number | undefined) {
  const date = new Date((seconds ?? NaN) * 1000);
  return Number.isNaN(date.getTime()) ? undefined : minskDay.format(date);
}

function brief(p: RawProduct) {
  const { price, quantityInfo: q } = p;
  return {
    id: p.productId,
    name: p.productName,
    price: price?.discountedPrice,
    // Goods sold by weight come with "0" here: their price is already per kilogram.
    pricePerMeasure: Number(price?.measurePrice) === 0 ? undefined : price?.measurePrice,
    oldPrice: price?.basePrice !== price?.discountedPrice ? price?.basePrice : undefined,
    rating: p.productRating?.productRatingCount ? p.productRating.productRating : undefined,
    ratingCount: p.productRating?.productRatingCount || undefined,
    unit: q?.measure,
    minQuantity: q?.startOrderFrom,
    step: q?.division,
    packaging: p.packagingInfo || undefined,
    available: p.restInformation?.isAvailable ?? false,
    maxQuantity: p.restInformation?.deliveryCountMax,
    url: productUrl(p.productId),
  };
}

/** What buyers wrote. Their names are never returned. */
function reviewsView({ ratings = {}, reviews = [] }: RawReviews = {}) {
  const stars = [5, 4, 3, 2, 1].map((n) => [n, ratings[`rating${n}Count`] ?? 0] as const).filter(([, count]) => count);
  return {
    ratingsByStars: stars.length ? Object.fromEntries(stars) : undefined,
    latestReviews: reviews.filter((r) => r.review?.trim()).map((r) => ({ rating: r.rating, date: day(r.reviewDate), text: text(r.review!.trim(), 300) })),
  };
}

const quantityOf = (items: RawProduct[], id: number) => items.find((p) => p.productId === id)?.quantityInfo?.quantityInBasket ?? 0;

const cartLine = (p: RawProduct) => ({
  id: p.productId,
  name: p.productName,
  quantity: p.quantityInfo?.quantityInBasket ?? 0,
  unit: p.quantityInfo?.measure,
  price: p.price?.discountedPrice,
  url: productUrl(p.productId),
});

const cartView = (b: RawBasket) => ({
  items: b.availableItems.map(cartLine),
  unavailable: b.unavailableItems.map(cartLine),
  total: b.basketPrice?.paymentAmount,
  currency: "BYN",
  cartUrl: CART_URL,
});

export class Edostavka {
  #cartQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly api = new Api()) {}

  async search(queries: string[], { limit, page, sort }: SearchOptions, signal?: AbortSignal) {
    const results = [];
    let failure: unknown;
    for (const query of queries) {
      try {
        // After a network failure the rest would only wait for more timeouts.
        if (failure instanceof Unreachable) throw failure;
        // Always send the sort: the site remembers the last one for the session.
        const body = { query, limit, pageNumber: page, sortId: SORTS[sort] };
        const { listing, correction } = await this.api.call<RawSearch>("POST", "search/full", { body, guest: true, cache: true, signal });
        results.push({
          query,
          correctedTo: correction || undefined,
          total: listing?.productsAmount,
          page,
          pages: listing?.pageAmount,
          products: list(listing?.products, "listing.products").map(brief),
        });
      } catch (e) {
        if (!(e instanceof ShopError)) throw e;
        failure = e;
        results.push({ query, error: e.message });
      }
    }
    if (failure && results.every((r) => r.error)) throw failure;
    return results;
  }

  async product(id: number, signal?: AbortSignal) {
    const { product: p, review } = await this.api.call<{ product?: RawProduct; review?: RawReviews }>("GET", `product/${id}`, { guest: true, signal });
    if (!p) throw new SiteChanged("нет поля product");
    const properties = [...(p.additionalProperties ?? []).flatMap((g) => g.groupProperty ?? []), ...(p.customPropertyGroup ?? [])];
    return {
      ...brief(p),
      brand: p.legalInfo?.trademarkName || undefined,
      country: p.legalInfo?.countryOfManufacture || undefined,
      manufacturer: p.legalInfo?.manufacturerName || undefined,
      composition: text(p.description?.composition),
      description: text(p.description?.productDescription),
      storage: text(p.description?.storagePeriod),
      properties: Object.fromEntries(properties.map((x) => [x.propertyName, text((x.propertyValue ?? []).join(", "))])),
      ...reviewsView(review),
    };
  }

  /** Products only: the address and recipient in the raw order are never returned. */
  async orders(last: number, signal?: AbortSignal) {
    const r = await this.api.call<{ orders?: RawOrder[] }>("GET", "orders", { signal });
    // One page holds 8 orders. Their order is not documented, so sort them here.
    const newest = [...list(r.orders, "orders")].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.id - a.id);
    const result = [];
    for (const { id } of newest.slice(0, last)) {
      try {
        const o = await this.api.call<RawOrder>("GET", `orders/${id}`, { signal });
        result.push({
          id,
          date: day(o.createdAt),
          total: o.totalPrice,
          products: list(o.products, "products").map((p) => ({
            id: p.productId,
            name: p.productName,
            quantity: p.quantityInfo?.quantityInOrder,
            unit: p.quantityInfo?.measure,
            paid: p.price?.orderAmount,
          })),
        });
      } catch (e) {
        if (!(e instanceof ShopError) || e instanceof LoginRequired || e instanceof Unreachable) throw e;
        result.push({ id, error: e.message });
      }
    }
    return result;
  }

  /** Prices and stock may differ after a login or a new address. */
  forgetSearches() {
    this.api.clearCache();
  }

  async accountState(signal?: AbortSignal): Promise<AccountState> {
    try {
      const profile = await this.api.call<RawProfile>("GET", "user/short-profile", { signal });
      // Guests get a profile too, but without a registration date.
      if (!profile.dateRegistration) return "signed_out";
      return profile.currentRecipient ? "ready" : "no_address";
    } catch (e) {
      if (e instanceof LoginRequired) return "signed_out";
      throw e;
    }
  }

  async cart(signal?: AbortSignal) {
    return cartView(await this.#basket(signal));
  }

  /**
   * `quantity` is the final amount in the cart, 0 removes the product.
   * Whole updates run one after another, otherwise their reports would mix.
   */
  updateCart(changes: CartChange[], signal?: AbortSignal) {
    const run = this.#cartQueue.then(() => this.#updateCart(changes, signal));
    this.#cartQueue = run.catch(() => {});
    return run;
  }

  async #updateCart(changes: CartChange[], signal?: AbortSignal) {
    const state = await this.accountState(signal);
    if (state === "signed_out") throw new LoginRequired();
    if (state === "no_address") throw new AddressRequired();
    const before = await this.#basket(signal);

    // From here on the cart may change, so nothing may throw: the caller must
    // learn what did and did not land.
    const errors = new Map<number, string>();
    let stop: string | undefined;
    const write = async (ids: number[], method: string, body: unknown) => {
      let error = stop;
      if (!error) {
        try {
          await this.api.call(method, "basket", { body, signal });
          return;
        } catch (e) {
          error = message(e);
          // The remaining writes would fail the same way: do not send them.
          if (e instanceof Unreachable || e instanceof LoginRequired) stop = `не отправлено: ${error}`;
        }
      }
      for (const id of ids) errors.set(id, error);
    };

    const inBasket = new Set([...before.availableItems, ...before.unavailableItems].map((p) => p.productId));
    const wanted = changes.filter((c) => c.quantity > 0);
    for (const { id, quantity } of wanted) await write([id], "POST", { productId: id, quantityInBasket: quantity, gtmItemListId: "", gtmItemListName: "" });
    // Removed last, and only if everything new is in the cart: otherwise a failed swap would lose the old product too.
    const removed = changes.filter((c) => c.quantity === 0 && inBasket.has(c.id)).map((c) => c.id);
    if (removed.length) {
      const held = stop || !wanted.length ? undefined : await this.#whyNotRemove(wanted, errors, signal);
      if (held) for (const id of removed) errors.set(id, held);
      else await write(removed, "DELETE", { productIds: removed });
    }

    let after: RawBasket;
    try {
      after = await this.#basket(signal);
    } catch (e) {
      return {
        warning: `Корзина могла измениться, но проверить её не удалось: ${message(e)} Вызови get_cart, прежде чем повторять.`,
        changes: changes.map(({ id, quantity }) => ({ id, requested: quantity, status: "unknown", reason: errors.get(id) })),
        cartUrl: CART_URL,
      };
    }
    return { changes: changes.map((c) => outcome(c, before, after, errors.get(c.id))), cart: cartView(after) };
  }

  /** The site says OK also for a product it did not add, so only the cart tells. */
  async #whyNotRemove(wanted: CartChange[], errors: Map<number, string>, signal?: AbortSignal): Promise<string | undefined> {
    try {
      const now = await this.#basket(signal);
      const arrived = wanted.every(({ id }) => !errors.has(id) && quantityOf(now.availableItems, id) > 0);
      return arrived ? undefined : "не удалено: не все нужные товары попали в корзину. Если их не ждать, повтори только удаление";
    } catch (e) {
      return `не удалено: не удалось проверить, попали ли в корзину нужные товары. ${message(e)}`;
    }
  }

  async #basket(signal?: AbortSignal): Promise<RawBasket> {
    const b = await this.api.call<RawBasket>("GET", "basket", { signal });
    list(b.availableItems, "availableItems");
    list(b.unavailableItems, "unavailableItems");
    return b;
  }
}

/**
 * HTTP 200 proves nothing here: the site silently skips products and rounds
 * quantities, so compare what the cart held before and holds now.
 */
function outcome({ id, quantity: requested }: CartChange, before: RawBasket, after: RawBasket, error: string | undefined) {
  const line = after.availableItems.find((p) => p.productId === id);
  const gone = after.unavailableItems.find((p) => p.productId === id);
  const inCart = quantityOf(after.availableItems, id);
  const wasInCart = quantityOf(before.availableItems, id);
  const result = { id, name: line?.productName ?? gone?.productName, requested, wasInCart, inCart };

  if (same(inCart, requested) && !(requested === 0 && gone)) return { ...result, status: "ok", reason: undefined };
  const unchanged = same(inCart, wasInCart);
  const status = requested === 0 || inCart === 0 || (error && unchanged) ? "failed" : unchanged ? "unchanged" : "adjusted";
  const known = [error, requested > 0 && gone ? "нет в наличии" : undefined, ...(line?.messages ?? [])].filter(Boolean).join("; ");
  const guess = {
    failed: "сайт не применил изменение",
    unchanged: "количество осталось прежним: фасовка, остаток или сайт не применил изменение",
    adjusted: "сайт изменил количество: фасовка или остаток",
  }[status];
  return { ...result, status, reason: known || guess };
}
