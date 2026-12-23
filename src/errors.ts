/** An error whose message is safe and useful to show to the model and the user. */
export class ShopError extends Error {}

/** The site did not answer. Whether it applied the request is unknown. */
export class Unreachable extends ShopError {
  constructor() {
    super("Едоставка не отвечает. Проверь интернет и попробуй ещё раз.");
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
