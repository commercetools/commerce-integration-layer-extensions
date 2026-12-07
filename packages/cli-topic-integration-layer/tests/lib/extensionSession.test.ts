import { describe, expect, it } from "vitest";
import {
  SessionEnvError,
  describeSession,
  extensionSessionFromEnv,
  pickSessionEnv,
  resolveDevState,
  type SessionContext,
} from "../../src/lib/extensionSession.js";

const env = (vars: Record<string, string>) =>
  Object.fromEntries(Object.entries(vars).map(([k, v]) => [`EXTENSION_SESSION_${k}`, v]));

describe("extensionSessionFromEnv", () => {
  it("is undefined when nothing is set, as on hooks and API Extensions", () => {
    expect(extensionSessionFromEnv({ EXTENSION_CONFIG_X: "1" })).toBeUndefined();
    expect(extensionSessionFromEnv(env({ STORE_KEY: "" }))).toBeUndefined();
  });

  it.each([
    [{ SHOPPER: "anonymous" }, { shopper: { kind: "anonymous" }, scope: { kind: "none" }, presentment: null }],
    [
      { SHOPPER: "anonymous", STORE_KEY: "de", LOCALE: "de-DE", CURRENCY: "EUR", COUNTRY: "DE" },
      {
        shopper: { kind: "anonymous" },
        scope: { kind: "store", storeKey: "de" },
        presentment: { locale: "de-DE", currency: "EUR", country: "DE" },
      },
    ],
    [
      { SHOPPER: "customer", STORE_KEY: "de", BUSINESS_UNIT_KEY: "acme" },
      {
        shopper: { kind: "customer" },
        scope: { kind: "businessUnit", businessUnitKey: "acme", storeKey: "de" },
        presentment: null,
      },
    ],
  ])("builds %j", (vars, expected) => {
    expect(extensionSessionFromEnv(env(vars))).toEqual(expected);
  });

  it.each([
    [{ STORE_KEY: "de" }, "SHOPPER"],
    [{ SHOPPER: "guest" }, "SHOPPER"],
    [{ SHOPPER: "anonymous", STORE_KEY: "de", BUSINESS_UNIT_KEY: "acme" }, "anonymous"],
    [{ SHOPPER: "customer", BUSINESS_UNIT_KEY: "acme" }, "STORE_KEY"],
    [{ SHOPPER: "customer", LOCALE: "de-DE" }, "LOCALE"],
  ])("refuses %j, which the platform never mints", (vars, named) => {
    expect(() => extensionSessionFromEnv(env(vars))).toThrow(SessionEnvError);
    expect(() => extensionSessionFromEnv(env(vars))).toThrow(named);
  });

  it("uppercases the currency, as the router does", () => {
    const session = extensionSessionFromEnv(
      env({ SHOPPER: "anonymous", LOCALE: "de-DE", CURRENCY: "eur", COUNTRY: "DE" }),
    );
    expect(session?.presentment?.currency).toBe("EUR");
  });
});

describe("pickSessionEnv", () => {
  it("keeps the EXTENSION_SESSION_* keys that are set, empty ones included", () => {
    expect(
      pickSessionEnv({ EXTENSION_SESSION_SHOPPER: "customer", EXTENSION_SESSION_LOCALE: "", PATH: "/bin" }),
    ).toEqual({ EXTENSION_SESSION_SHOPPER: "customer", EXTENSION_SESSION_LOCALE: "" });
  });
});

describe("resolveDevState", () => {
  const noShell = { config: {}, sessionEnv: {} };

  it("merges config per key with the shell winning", () => {
    const state = resolveDevState(
      { EXTENSION_CONFIG_A: "file", EXTENSION_CONFIG_B: "file" },
      { config: { A: "shell" }, sessionEnv: {} },
    );
    expect(state.config).toEqual({ A: "shell", B: "file" });
  });

  it("takes the session from the shell alone when the shell sets any", () => {
    const state = resolveDevState(
      { EXTENSION_SESSION_SHOPPER: "customer", EXTENSION_SESSION_BUSINESS_UNIT_KEY: "acme" },
      { config: {}, sessionEnv: { EXTENSION_SESSION_SHOPPER: "anonymous" } },
    );
    expect(state.session).toEqual({ shopper: { kind: "anonymous" }, scope: { kind: "none" }, presentment: null });
  });

  it("lets an empty shell variable take the session over from the file", () => {
    const fileSession = {
      EXTENSION_SESSION_SHOPPER: "customer",
      EXTENSION_SESSION_STORE_KEY: "de",
      EXTENSION_SESSION_BUSINESS_UNIT_KEY: "acme",
    };
    const shell = { config: {}, sessionEnv: pickSessionEnv({ EXTENSION_SESSION_BUSINESS_UNIT_KEY: "" }) };
    expect(resolveDevState(fileSession, shell).session).toBeUndefined();
    const storeOnly = pickSessionEnv({
      EXTENSION_SESSION_SHOPPER: "customer",
      EXTENSION_SESSION_STORE_KEY: "de",
      EXTENSION_SESSION_BUSINESS_UNIT_KEY: "",
    });
    expect(resolveDevState(fileSession, { config: {}, sessionEnv: storeOnly }).session?.scope).toEqual({
      kind: "store",
      storeKey: "de",
    });
  });

  it("takes the session from the file when the shell sets none", () => {
    const state = resolveDevState({ EXTENSION_SESSION_SHOPPER: "customer" }, noShell);
    expect(state.session?.shopper.kind).toBe("customer");
  });

  it("freezes the session, which serve shares across requests", () => {
    const { session } = resolveDevState(
      {
        EXTENSION_SESSION_SHOPPER: "customer",
        EXTENSION_SESSION_STORE_KEY: "de",
        EXTENSION_SESSION_LOCALE: "de-DE",
        EXTENSION_SESSION_CURRENCY: "EUR",
        EXTENSION_SESSION_COUNTRY: "DE",
      },
      noShell,
    );
    expect(Object.isFrozen(session)).toBe(true);
    expect(Object.isFrozen(session?.scope)).toBe(true);
    expect(Object.isFrozen(session?.shopper)).toBe(true);
    expect(Object.isFrozen(session?.presentment)).toBe(true);
  });

  it("throws instead of returning new config with an invalid session", () => {
    expect(() =>
      resolveDevState({ EXTENSION_CONFIG_A: "new", EXTENSION_SESSION_SHOPPER: "guest" }, noShell),
    ).toThrow(SessionEnvError);
  });
});

describe("describeSession", () => {
  const presentment = { locale: "de-DE", currency: "EUR", country: "DE" };
  it.each<[SessionContext | undefined, string]>([
    [undefined, "undefined (set EXTENSION_SESSION_* to fake one)"],
    [{ shopper: { kind: "anonymous" }, scope: { kind: "none" }, presentment: null }, "anonymous, no scope, no presentment"],
    [{ shopper: { kind: "anonymous" }, scope: { kind: "store", storeKey: "de" }, presentment }, "anonymous, Store de, de-DE/EUR/DE"],
    [
      { shopper: { kind: "customer" }, scope: { kind: "businessUnit", businessUnitKey: "acme", storeKey: "de" }, presentment: null },
      "customer, Business Unit acme (Store de), no presentment",
    ],
  ])("%j", (session, line) => {
    expect(describeSession(session)).toBe(line);
  });
});

// @ts-expect-error an anonymous shopper can't have a Business Unit scope
const _anonymousWithBusinessUnit: SessionContext = {
  shopper: { kind: "anonymous" },
  scope: { kind: "businessUnit", businessUnitKey: "acme", storeKey: "de" },
  presentment: null,
};
