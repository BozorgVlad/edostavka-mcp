/** An error whose message is safe and useful to show to the model and the user. */
export class ShopError extends Error {}

/** The site did not answer. Whether it applied the request is unknown. */
export class Unreachable extends ShopError {
  constructor(message = "Едоставка не отвечает. Проверь интернет и попробуй ещё раз.") {
    super(message);
  }
}

const minskTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Minsk", hour: "2-digit", minute: "2-digit" });

/**
 * The site refuses requests from programs. Signing in does not help, and more
 * requests may only prolong it. Everything that stops when the site is
 * unreachable stops here too.
 */
export class Blocked extends Unreachable {
  constructor(readonly until: number) {
    super(
      "Едоставка сейчас не принимает запросы от этого сервера: сайт требует проверку браузера или ограничил частоту. " +
        `Вход тут ни при чём, не вызывай login. До ${minskTime.format(until)} по Минску сервер не обращается к сайту: ` +
        "скажи об этом пользователю и не повторяй вызов раньше.",
    );
  }
}

export class LoginRequired extends ShopError {
  constructor() {
    super(
      "Нужен вход в Едоставку. Предупреди пользователя, что откроется окно браузера, и вызови инструмент login. " +
        "Не проси прислать токен, номер телефона или код в чат.",
    );
  }
}

export class AddressRequired extends ShopError {
  constructor() {
    super(
      "В Едоставке не указан адрес доставки, без него корзину не изменить. Предупреди пользователя, что откроется окно браузера, " +
        "и вызови инструмент login: адрес пользователь заполнит там сам. Не проси прислать адрес или телефон в чат.",
    );
  }
}

/** The user closed the login window. */
export class WindowClosed extends ShopError {
  constructor() {
    super("Окно браузера закрыто.");
  }
}

export class SiteChanged extends ShopError {
  constructor(detail: string) {
    super(`Едоставка вернула неожиданный ответ (${detail}). Возможно, сайт изменился.`);
  }
}
