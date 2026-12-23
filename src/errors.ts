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

export class SiteChanged extends ShopError {
  constructor(detail: string) {
    super(`Едоставка вернула неожиданный ответ (${detail}). Возможно, сайт изменился.`);
  }
}
