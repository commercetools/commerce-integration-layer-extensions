/**
 * `ctx.session`: the shopper's session context a deployed subgraph resolver receives.
 * Matches `SessionContext` in the extensions sandbox (`auth/sessionContext.ts` in octolog).
 */
export type SessionContext = {
  shopper: { kind: "anonymous" } | { kind: "customer" };
  scope:
    | { kind: "none" }
    | { kind: "store"; storeKey: string }
    | { kind: "businessUnit"; businessUnitKey: string; storeKey: string };
  presentment: { locale: string; currency: string; country: string } | null;
};

export const EXTENSION_SESSION_PREFIX = "EXTENSION_SESSION_";

const KEYS = [
  "SHOPPER",
  "STORE_KEY",
  "BUSINESS_UNIT_KEY",
  "LOCALE",
  "CURRENCY",
  "COUNTRY",
] as const;

/** Thrown for a fake session production can't produce; `message` names the variables. */
export class SessionEnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionEnvError";
  }
}

/** The `EXTENSION_SESSION_*` entries of an env-shaped record, empty values dropped. */
export function pickSessionEnv(env: Record<string, string | undefined>): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of KEYS) {
    const value = env[EXTENSION_SESSION_PREFIX + key];
    if (value) picked[EXTENSION_SESSION_PREFIX + key] = value;
  }
  return picked;
}

/**
 * The fake `ctx.session` for `extension serve`, or undefined when no `EXTENSION_SESSION_*`
 * is set. Refuses what the platform never mints, so a local run can't pass on a session
 * production can't send.
 */
export function extensionSessionFromEnv(
  env: Record<string, string | undefined>,
): SessionContext | undefined {
  const v = (key: (typeof KEYS)[number]) => env[EXTENSION_SESSION_PREFIX + key] || undefined;
  if (KEYS.every((key) => v(key) === undefined)) return undefined;

  const shopperKind = v("SHOPPER");
  if (shopperKind !== "anonymous" && shopperKind !== "customer") {
    throw new SessionEnvError(
      `${EXTENSION_SESSION_PREFIX}SHOPPER must be 'anonymous' or 'customer' when any ${EXTENSION_SESSION_PREFIX}* is set (got ${shopperKind === undefined ? "nothing" : `'${shopperKind}'`})`,
    );
  }

  const storeKey = v("STORE_KEY");
  const businessUnitKey = v("BUSINESS_UNIT_KEY");
  let scope: SessionContext["scope"] = { kind: "none" };
  if (businessUnitKey !== undefined) {
    if (shopperKind === "anonymous") {
      throw new SessionEnvError(
        `an anonymous shopper can't have a Business Unit: unset ${EXTENSION_SESSION_PREFIX}BUSINESS_UNIT_KEY or set ${EXTENSION_SESSION_PREFIX}SHOPPER=customer`,
      );
    }
    if (storeKey === undefined) {
      throw new SessionEnvError(
        `a Business Unit scope always includes its Store: set ${EXTENSION_SESSION_PREFIX}STORE_KEY too`,
      );
    }
    scope = { kind: "businessUnit", businessUnitKey, storeKey };
  } else if (storeKey !== undefined) {
    scope = { kind: "store", storeKey };
  }

  const [locale, currency, country] = [v("LOCALE"), v("CURRENCY"), v("COUNTRY")];
  const set = [locale, currency, country].filter((x) => x !== undefined).length;
  if (set !== 0 && set !== 3) {
    throw new SessionEnvError(
      `set all of ${EXTENSION_SESSION_PREFIX}LOCALE, _CURRENCY and _COUNTRY, or none of them`,
    );
  }
  const presentment = set === 3 ? { locale: locale!, currency: currency!, country: country! } : null;

  return { shopper: { kind: shopperKind }, scope, presentment };
}
