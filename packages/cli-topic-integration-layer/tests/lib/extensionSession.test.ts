import { describe, expect, it } from "vitest";
import {
  SessionEnvError,
  extensionSessionFromEnv,
  pickSessionEnv,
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
});

describe("pickSessionEnv", () => {
  it("keeps only the non-empty EXTENSION_SESSION_* keys", () => {
    expect(
      pickSessionEnv({ EXTENSION_SESSION_SHOPPER: "customer", EXTENSION_SESSION_LOCALE: "", PATH: "/bin" }),
    ).toEqual({ EXTENSION_SESSION_SHOPPER: "customer" });
  });
});
