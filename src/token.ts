import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { LoginRequired, ShopError } from "./errors.js";

export const DATA_DIR = join(homedir(), ".edostavka-mcp");
export const TOKEN_FILE = join(DATA_DIR, "token");

/** The token goes into a Cookie header: refuse anything that could alter it. */
const isValid = (token: string) => /^[\w-]+$/.test(token);

/** Read on every call, so a new login works without a restart. */
export function readToken(file = TOKEN_FILE): string | undefined {
  let token: string;
  try {
    token = readFileSync(file, "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
  if (token && !isValid(token)) throw new LoginRequired();
  return token || undefined;
}

export function saveToken(token: string, file = TOKEN_FILE) {
  if (!isValid(token)) throw new ShopError("Сайт выдал токен в неизвестном формате. Возможно, сайт изменился.");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // A new file replaces the old one, so loose permissions are not inherited.
  const fresh = `${file}.${process.pid}.new`;
  writeFileSync(fresh, token, { mode: 0o600 });
  renameSync(fresh, file);
}
