import { extensionConfigFromEnv } from "./extensionConfig.js";

export type Presentment = {
  readonly locale: string;
  readonly currency: string;
  readonly country: string;
};
type SharedScope =
  | { readonly kind: "none" }
  | { readonly kind: "store"; readonly storeKey: string };
type BusinessUnitScope = {
  readonly kind: "businessUnit";
  readonly businessUnitKey: string;
  readonly storeKey: string;
};

/**
 * `ctx.session`: the shopper's session context a deployed subgraph resolver receives.
 * Matches `SessionContext` in the extensions sandbox (`auth/sessionContext.ts` in octolog),
 * readonly included; {@link resolveDevState} also freezes it, since `serve` shares one
 * object across requests.
 */
export type SessionContext =
  | {
      readonly shopper: { readonly kind: "anonymous" };
      readonly scope: SharedScope;
      readonly presentment: Presentment | null;
    }
  | {
      readonly shopper: { readonly kind: "customer" };
      readonly scope: SharedScope | BusinessUnitScope;
      readonly presentment: Presentment | null;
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

/**
 * The `EXTENSION_SESSION_*` entries of an env-shaped record. An empty value is kept: it
 * still marks the variable as set, so a shell `X=` takes the session over from the file.
 */
export function pickSessionEnv(env: Record<string, string | undefined>): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const key of KEYS) {
    const value = env[EXTENSION_SESSION_PREFIX + key];
    if (value !== undefined) picked[EXTENSION_SESSION_PREFIX + key] = value;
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
  // Empty reads as unset.
  const v = (key: (typeof KEYS)[number]) => env[EXTENSION_SESSION_PREFIX + key] || undefined;
  if (KEYS.every((key) => v(key) === undefined)) return undefined;

  const [locale, currency, country] = [v("LOCALE"), v("CURRENCY"), v("COUNTRY")];
  let presentment: Presentment | null = null;
  // The router uppercases the currency before signing the session; match it.
  if (locale && currency && country) {
    presentment = { locale, currency: currency.toUpperCase(), country };
  }
  else if (locale || currency || country) {
    throw new SessionEnvError(
      `set all of ${EXTENSION_SESSION_PREFIX}LOCALE, _CURRENCY and _COUNTRY, or none of them`,
    );
  }

  const storeKey = v("STORE_KEY");
  const businessUnitKey = v("BUSINESS_UNIT_KEY");
  const shared: SharedScope = storeKey ? { kind: "store", storeKey } : { kind: "none" };

  switch (v("SHOPPER")) {
    case "anonymous":
      if (businessUnitKey) {
        throw new SessionEnvError(
          `an anonymous shopper can't have a Business Unit: unset ${EXTENSION_SESSION_PREFIX}BUSINESS_UNIT_KEY or set ${EXTENSION_SESSION_PREFIX}SHOPPER=customer`,
        );
      }
      return { shopper: { kind: "anonymous" }, scope: shared, presentment };
    case "customer":
      if (!businessUnitKey) return { shopper: { kind: "customer" }, scope: shared, presentment };
      if (!storeKey) {
        throw new SessionEnvError(
          `a Business Unit scope always includes its Store: set ${EXTENSION_SESSION_PREFIX}STORE_KEY too`,
        );
      }
      return {
        shopper: { kind: "customer" },
        scope: { kind: "businessUnit", businessUnitKey, storeKey },
        presentment,
      };
    default: {
      const got = v("SHOPPER");
      throw new SessionEnvError(
        `${EXTENSION_SESSION_PREFIX}SHOPPER must be 'anonymous' or 'customer' when any ${EXTENSION_SESSION_PREFIX}* is set (got ${got === undefined ? "nothing" : `'${got}'`})`,
      );
    }
  }
}

/** What the shell set, captured before any `.env` is loaded. */
export type ShellEnv = {
  config: Readonly<Record<string, string>>;
  sessionEnv: Readonly<Record<string, string>>;
};

/** One snapshot of what `serve` hands resolvers. */
export type DevState = {
  config: Readonly<Record<string, string>>;
  session: SessionContext | undefined;
};

/**
 * Merge a `.env` under the shell. Config merges per key; the session is taken as a whole
 * from the shell when it sets any `EXTENSION_SESSION_*`, else from the file, so one
 * session is never stitched from both. Throws SessionEnvError and returns nothing partial.
 */
export function resolveDevState(fileEnv: Record<string, string>, shell: ShellEnv): DevState {
  const sessionEnv =
    Object.keys(shell.sessionEnv).length > 0 ? shell.sessionEnv : pickSessionEnv(fileEnv);
  return {
    config: { ...extensionConfigFromEnv(fileEnv), ...shell.config },
    session: deepFreeze(extensionSessionFromEnv(sessionEnv)),
  };
}

/** Freeze a plain-data value in place, all the way down. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** One line for the startup and reload logs. */
export function describeSession(session: SessionContext | undefined): string {
  if (!session) return "undefined (set EXTENSION_SESSION_* to fake one)";
  const { scope } = session;
  let where = "no scope";
  if (scope.kind === "store") where = `Store ${scope.storeKey}`;
  if (scope.kind === "businessUnit") {
    where = `Business Unit ${scope.businessUnitKey} (Store ${scope.storeKey})`;
  }
  const p = session.presentment;
  const presentment = p ? `${p.locale}/${p.currency}/${p.country}` : "no presentment";
  return `${session.shopper.kind}, ${where}, ${presentment}`;
}
