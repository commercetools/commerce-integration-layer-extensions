import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import FieldVisibilityAllowWrite from "../../../src/commands/integration-layer/field-visibility/allow-write.js";
import FieldVisibilityHide from "../../../src/commands/integration-layer/field-visibility/hide.js";
import FieldVisibilityList from "../../../src/commands/integration-layer/field-visibility/list.js";
import FieldVisibilityReadOnly from "../../../src/commands/integration-layer/field-visibility/read-only.js";
import FieldVisibilitySet from "../../../src/commands/integration-layer/field-visibility/set.js";
import FieldVisibilityShow from "../../../src/commands/integration-layer/field-visibility/show.js";
import { parseCoordinates } from "../../../src/lib/fieldVisibility.js";
import type { FieldVisibilityRow, SourceCoordinate, VisibilityMode } from "../../../src/lib/ilClient.js";
import type { IlContext } from "../../../src/lib/base.js";

const BASE = "https://extensions.integration-layer.eu-central-1.aws.commercetools.com";
const PROJECT = "my-project";

const coord = (
  fieldName: string,
  typeKey = "internal-ops",
  space = "customField",
  mode?: VisibilityMode,
): SourceCoordinate => (mode ? { space, typeKey, fieldName, mode } : { space, typeKey, fieldName });

// costPrice: hidden and in force. marginBand: visible (read-only, canWrite). deliveryNote:
// writable and in force. localizedNote: writable rule that cannot be written (notInSchema).
// ghost: a hidden rule for a field that does not exist. internalCode: a hidden product attribute.
const ROWS: FieldVisibilityRow[] = [
  { coordinate: coord("costPrice"), fieldType: "Money", active: true },
  { coordinate: coord("marginBand"), fieldType: "String", active: false, canWrite: true },
  {
    coordinate: coord("deliveryNote", "internal-ops", "customField", "writable"),
    fieldType: "String",
    active: true,
    canWrite: true,
  },
  {
    coordinate: coord("localizedNote", "internal-ops", "customField", "writable"),
    fieldType: "LocalizedString",
    active: false,
    reason: "notInSchema",
  },
  { coordinate: coord("ghost"), active: false, reason: "noSuchField" },
  { coordinate: coord("internalCode", "shoes", "attribute"), fieldType: "text", active: true },
];

async function runCommand(
  Command:
    | typeof FieldVisibilityList
    | typeof FieldVisibilityHide
    | typeof FieldVisibilityShow
    | typeof FieldVisibilityAllowWrite
    | typeof FieldVisibilityReadOnly
    | typeof FieldVisibilitySet,
  argv: string[],
  fetchImpl: typeof fetch,
): Promise<{ out: string; error?: Error }> {
  const ctx: IlContext = { baseUrl: BASE, projectKey: PROJECT, authFetch: fetchImpl };
  const proto = Command.prototype as unknown as {
    init: () => Promise<void>;
    resolveIlContext: () => Promise<IlContext>;
    log: (...a: unknown[]) => void;
  };
  const initSpy = vi.spyOn(proto, "init").mockResolvedValue(undefined);
  const ctxSpy = vi.spyOn(proto, "resolveIlContext").mockResolvedValue(ctx);
  const out: string[] = [];
  const logSpy = vi.spyOn(proto, "log").mockImplementation((...a: unknown[]) => {
    out.push(a.map(String).join(" "));
  });
  let error: Error | undefined;
  try {
    await Command.run(argv);
  } catch (e) {
    error = e as Error;
  } finally {
    initSpy.mockRestore();
    ctxSpy.mockRestore();
    logSpy.mockRestore();
  }
  return { out: out.join("\n"), error };
}

function visibilityFetch(publishPending = false, rows: FieldVisibilityRow[] = ROWS) {
  return vi.fn(async (url: unknown, init?: RequestInit) => {
    expect(String(url)).toBe(`${BASE}/${PROJECT}/main/schema/visibility`);
    if (init?.method === "PUT") {
      return new Response(
        JSON.stringify({ hiddenFields: JSON.parse(String(init.body)), version: 8, publishPending }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ fields: rows, version: 7 }), { status: 200 });
  });
}

const asFetch = (f: ReturnType<typeof visibilityFetch>) => f as unknown as typeof fetch;
const putOf = (f: ReturnType<typeof visibilityFetch>) => f.mock.calls.find(([, i]) => i?.method === "PUT");
const putBody = (f: ReturnType<typeof visibilityFetch>) => JSON.parse(String(putOf(f)![1]?.body));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseCoordinates", () => {
  it("accepts a bare array or { hiddenFields }, normalizes modes, and drops identical duplicates", () => {
    const doc = [
      coord("a"),
      coord("a", "internal-ops", "customField", "hidden"),
      coord("b", "internal-ops", "customField", "writable"),
      coord("b", "internal-ops", "customField", "writable"),
    ];
    expect(parseCoordinates(JSON.stringify(doc))).toEqual([
      coord("a"),
      coord("b", "internal-ops", "customField", "writable"),
    ]);
    expect(parseCoordinates(JSON.stringify({ hiddenFields: [coord("a")] }))).toEqual([coord("a")]);
    expect(parseCoordinates("[]")).toEqual([]);
  });

  it("accepts the limits exactly: 256-character identifiers and 500 rules", () => {
    const edge = { ...coord("f".repeat(256)), typeKey: "k".repeat(256) };
    expect(parseCoordinates(JSON.stringify([edge]))).toEqual([edge]);
    const many = Array.from({ length: 500 }, (_, i) => coord(`f${i}`));
    expect(parseCoordinates(JSON.stringify(many))).toHaveLength(500);
  });

  it.each([
    ["nope", /not valid JSON/],
    ['{"x":1}', /Expected a JSON array/],
    ['[{"space":"customField","typeKey":"t"}]', /Rule 1: 'fieldName'/],
    ['[{"space":"","typeKey":"t","fieldName":"f"}]', /Rule 1: 'space'/],
    [JSON.stringify([{ ...coord("f"), typeKey: "k".repeat(257) }]), /longer than 256 characters/],
    [JSON.stringify([{ ...coord("f"), fieldName: "f".repeat(257) }]), /longer than 256 characters/],
    [
      JSON.stringify(Array.from({ length: 501 }, (_, i) => coord(`f${i}`))),
      /At most 500 visibility rules are supported \(got 501\)/,
    ],
    ['[{"space":"column","typeKey":"t","fieldName":"f"}]', /'space' must be customField or attribute, not 'column'/],
    ['[{"space":"customField","typeKey":"t","fieldName":"f","mode":"readOnly"}]', /'mode' must be hidden or writable, not 'readOnly'/],
    ['[{"space":"customField","typeKey":"t","fieldName":"f","mode":null}]', /'mode' must be hidden or writable, not 'null'/],
    ['[{"space":"attribute","typeKey":"shoes","fieldName":"size","mode":"writable"}]', /'mode' cannot be 'writable' for attribute rules/],
    ['[{"space":"customField","typeKey":"t","fieldName":"f","modes":"writable"}]', /unknown field\(s\) 'modes'/],
    ["[null]", /Rule 1: expected a JSON object/],
    ['["str"]', /Rule 1: expected a JSON object/],
    [
      JSON.stringify([coord("note"), coord("note", "internal-ops", "customField", "writable")]),
      /cannot be both 'hidden' and 'writable'/,
    ],
  ])("rejects %s", (doc, message) => {
    expect(() => parseCoordinates(doc)).toThrow(message);
  });
});

describe("integration-layer field-visibility list", () => {
  it("groups fields by type and marks hidden, read-only, visible, and writable fields plus inactive reasons", async () => {
    const rows: FieldVisibilityRow[] = [
      ...ROWS,
      { coordinate: coord("color", "shoes", "attribute"), fieldType: "text", active: false },
    ];
    const { out } = await runCommand(FieldVisibilityList, [], asFetch(visibilityFetch(false, rows)));
    expect(out).toContain("5 rule(s): 3 hidden, 2 writable");
    expect(out).toContain("internal-ops (customField)");
    expect(out).toContain("[hidden   ] costPrice : Money");
    expect(out).toContain("[read-only] marginBand : String");
    expect(out).toContain("[writable ] deliveryNote : String");
    expect(out).toContain(
      "[writable ] localizedNote : LocalizedString  — rule not in force: the field is not writable in the schema",
    );
    expect(out).toContain("[hidden   ] ghost  — rule not in force: the field does not exist on that type");
    expect(out).toContain("shoes (attribute)");
    expect(out).toContain("[visible  ] color : text");
  });

  it("--hidden filters to hidden rules only (excluding writable fields)", async () => {
    const { out } = await runCommand(FieldVisibilityList, ["--hidden"], asFetch(visibilityFetch()));
    expect(out).toContain("costPrice");
    expect(out).toContain("ghost");
    expect(out).toContain("internalCode");
    expect(out).not.toContain("marginBand");
    expect(out).not.toContain("deliveryNote");
    expect(out).not.toContain("localizedNote");
  });

  it("--writable filters to writable rules only (excluding hidden and visible fields)", async () => {
    const { out } = await runCommand(FieldVisibilityList, ["--writable"], asFetch(visibilityFetch()));
    expect(out).toContain("deliveryNote");
    expect(out).toContain("localizedNote");
    expect(out).not.toContain("costPrice");
    expect(out).not.toContain("marginBand");
    expect(out).not.toContain("internalCode");
  });

  it("--hidden --writable shows both hidden and writable rules and handles empty states", async () => {
    const { out } = await runCommand(FieldVisibilityList, ["--hidden", "--writable"], asFetch(visibilityFetch()));
    expect(out).toContain("costPrice");
    expect(out).toContain("deliveryNote");
    expect(out).not.toContain("marginBand");

    const noRules = [{ coordinate: coord("marginBand"), fieldType: "String", active: false, canWrite: true }];
    const emptyWritable = await runCommand(
      FieldVisibilityList,
      ["--writable"],
      asFetch(visibilityFetch(false, noRules)),
    );
    expect(emptyWritable.out).toContain("No fields are writable");
    const emptyBoth = await runCommand(
      FieldVisibilityList,
      ["--hidden", "--writable"],
      asFetch(visibilityFetch(false, noRules)),
    );
    expect(emptyBoth.out).toContain("No fields have visibility rules");
  });

  it("--json returns the filtered rows with mode and canWrite intact", async () => {
    const { out } = await runCommand(FieldVisibilityList, ["--writable", "--json"], asFetch(visibilityFetch()));
    const parsed = JSON.parse(out) as FieldVisibilityRow[];
    expect(parsed.map((r) => r.coordinate.fieldName)).toEqual(["deliveryNote", "localizedNote"]);
    expect(parsed[0].coordinate.mode).toBe("writable");
    expect(parsed[0].canWrite).toBe(true);
  });
});

describe("integration-layer field-visibility hide", () => {
  it("adds the fields to the stored rules, keeping existing hidden and writable rules", async () => {
    const f = visibilityFetch();
    const { error, out } = await runCommand(
      FieldVisibilityHide,
      ["--type-key", "internal-ops", "marginBand"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("costPrice"),
      coord("deliveryNote", "internal-ops", "customField", "writable"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
      coord("marginBand"),
    ]);
    expect(out).toContain("version 8");
  });

  it("replaces an active writable rule with a hidden rule instead of treating it as already hidden", async () => {
    const f = visibilityFetch();
    const { error, out } = await runCommand(
      FieldVisibilityHide,
      ["--type-key", "internal-ops", "deliveryNote"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(out).toContain("was writable");
    expect(out).toContain("hid 1 field(s)");
    expect(putBody(f)).toEqual([
      coord("costPrice"),
      coord("deliveryNote"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
    ]);
  });

  it("distinguishes inactive and pre-declared writable rules when replacing them with hidden rules", async () => {
    const f1 = visibilityFetch();
    const res1 = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", "localizedNote"], asFetch(f1));
    expect(res1.error).toBeUndefined();
    expect(res1.out).toContain("had an inactive writable rule");
    expect(res1.out).not.toContain("revokes shopper write access");
    expect(res1.out).not.toContain("has no field");
    expect(putBody(f1)).toContainEqual(coord("localizedNote"));

    const rowsWithDanglingWritable: FieldVisibilityRow[] = [
      ...ROWS,
      {
        coordinate: coord("futureWritable", "internal-ops", "customField", "writable"),
        active: false,
        reason: "noSuchField",
      },
    ];
    const f2 = visibilityFetch(false, rowsWithDanglingWritable);
    const res2 = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", "futureWritable"], asFetch(f2));
    expect(res2.error).toBeUndefined();
    expect(res2.out).toContain("had an inactive writable rule");
    expect(res2.out).toContain("has no field 'futureWritable' yet");
    expect(putBody(f2)).toContainEqual(coord("futureWritable"));
  });

  it("stores a rule for a field that does not exist yet, with a note", async () => {
    const f = visibilityFetch();
    const { out } = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", "future"], asFetch(f));
    expect(out).toContain("has no field 'future' yet");
    expect(putBody(f)).toContainEqual(coord("future"));
  });

  it("supports the attribute space", async () => {
    const f = visibilityFetch();
    await runCommand(FieldVisibilityHide, ["--space", "attribute", "--type-key", "shoes", "sku"], asFetch(f));
    expect(putBody(f)).toContainEqual(coord("sku", "shoes", "attribute"));
  });

  it("rejects an over-long identifier or too many rules without calling the API", async () => {
    const long = visibilityFetch();
    const a = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", "f".repeat(257)], asFetch(long));
    expect(a.error?.message).toMatch(/longer than 256 characters/);
    expect(putOf(long)).toBeUndefined();

    // 5 stored rules + 496 new ones = 501.
    const full = visibilityFetch();
    const names = Array.from({ length: 496 }, (_, i) => `n${i}`);
    const b = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", ...names], asFetch(full));
    expect(b.error?.message).toMatch(/At most 500 visibility rules/);
    expect(putOf(full)).toBeUndefined();
  });

  it("does not PUT when everything is already hidden", async () => {
    const f = visibilityFetch();
    const { out } = await runCommand(FieldVisibilityHide, ["--type-key", "internal-ops", "costPrice"], asFetch(f));
    expect(out).toContain("already hidden");
    expect(putOf(f)).toBeUndefined();
  });

  it("confirms the republish on success", async () => {
    const { out } = await runCommand(
      FieldVisibilityHide,
      ["--type-key", "internal-ops", "marginBand"],
      asFetch(visibilityFetch()),
    );
    expect(out).toContain("The schema was republished.");
  });

  it("fails with exit code 2 when the rules are saved but the republish failed", async () => {
    const f = visibilityFetch(true);
    const { out, error } = await runCommand(
      FieldVisibilityHide,
      ["--type-key", "internal-ops", "marginBand"],
      asFetch(f),
    );
    expect(putOf(f)).toBeDefined();
    expect(out).toContain("hid 1 field(s)");
    expect(error?.message).toMatch(/republishing the schema failed/);
    expect(error?.message).not.toMatch(/Re-running/);
    expect((error as { oclif?: { exit?: number } }).oclif?.exit).toBe(2);
  });
});

describe("integration-layer field-visibility show", () => {
  it("removes only the named hidden rule, keeping other hidden and writable rules", async () => {
    const f = visibilityFetch();
    const { error } = await runCommand(
      FieldVisibilityShow,
      ["--type-key", "internal-ops", "costPrice", "--force"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("deliveryNote", "internal-ops", "customField", "writable"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
    ]);
  });

  it("does not remove active or inactive writable rules and distinguishes them", async () => {
    const active = visibilityFetch();
    const resActive = await runCommand(
      FieldVisibilityShow,
      ["--type-key", "internal-ops", "deliveryNote", "--force"],
      asFetch(active),
    );
    expect(resActive.error).toBeUndefined();
    expect(resActive.out).toContain("already visible (writable)");
    expect(resActive.out).toContain("field-visibility read-only");
    expect(resActive.out).toContain("Nothing to show");
    expect(putOf(active)).toBeUndefined();

    const inactive = visibilityFetch();
    const resInactive = await runCommand(
      FieldVisibilityShow,
      ["--type-key", "internal-ops", "localizedNote", "--force"],
      asFetch(inactive),
    );
    expect(resInactive.error).toBeUndefined();
    expect(resInactive.out).toContain("has an inactive writable rule (the field is not writable in the schema)");
    expect(resInactive.out).toContain("field-visibility read-only");
    expect(resInactive.out).not.toContain("already visible (writable)");
    expect(resInactive.out).toContain("Nothing to show");
    expect(putOf(inactive)).toBeUndefined();
  });

  it("can drop a hidden rule whose field no longer exists", async () => {
    const f = visibilityFetch();
    await runCommand(FieldVisibilityShow, ["--type-key", "internal-ops", "ghost", "--force"], asFetch(f));
    expect(putBody(f)).not.toContainEqual(coord("ghost"));
  });

  it("does nothing for a field that is not hidden", async () => {
    const f = visibilityFetch();
    const { out } = await runCommand(
      FieldVisibilityShow,
      ["--type-key", "internal-ops", "marginBand", "--force"],
      asFetch(f),
    );
    expect(out).toContain("Nothing to show");
    expect(putOf(f)).toBeUndefined();
  });

  it("refuses to prompt without a TTY unless --force", async () => {
    const f = visibilityFetch();
    const { error } = await runCommand(FieldVisibilityShow, ["--type-key", "internal-ops", "costPrice"], asFetch(f));
    expect(error?.message).toMatch(/--force/);
    expect(putOf(f)).toBeUndefined();
  });
});

describe("integration-layer field-visibility allow-write", () => {
  it("adds a writable rule while keeping existing hidden and writable rules", async () => {
    const f = visibilityFetch();
    const { error, out } = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "marginBand", "--force"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("costPrice"),
      coord("deliveryNote", "internal-ops", "customField", "writable"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
      coord("marginBand", "internal-ops", "customField", "writable"),
    ]);
    expect(out).toContain("allowed writes on 1 field(s)");
    expect(out).toContain("The schema was republished.");
  });

  it("replaces a hidden rule with a writable rule without duplicating the coordinate", async () => {
    const rows: FieldVisibilityRow[] = [
      ...ROWS,
      { coordinate: coord("hiddenNote"), fieldType: "String", active: true, canWrite: true },
    ];
    const f = visibilityFetch(false, rows);
    const { error } = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "hiddenNote", "--force"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("costPrice"),
      coord("deliveryNote", "internal-ops", "customField", "writable"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
      coord("hiddenNote", "internal-ops", "customField", "writable"),
    ]);
  });

  it("refuses missing or non-writable fields unless --allow-inactive is passed", async () => {
    const fMissing = visibilityFetch();
    const missing = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "futureNote", "--force"],
      asFetch(fMissing),
    );
    expect(missing.error?.message).toMatch(/has no field 'futureNote'.*--allow-inactive/);
    expect(putOf(fMissing)).toBeUndefined();

    const fNonWritable = visibilityFetch();
    const nonWritable = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "costPrice", "--force"],
      asFetch(fNonWritable),
    );
    expect(nonWritable.error?.message).toMatch(/not currently writable in the schema.*--allow-inactive/);
    expect(putOf(fNonWritable)).toBeUndefined();

    const fAllowedMissing = visibilityFetch();
    const allowedMissing = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "futureNote", "--allow-inactive", "--force"],
      asFetch(fAllowedMissing),
    );
    expect(allowedMissing.error).toBeUndefined();
    expect(allowedMissing.out).toContain("Warning: 'internal-ops' has no field 'futureNote' yet");
    expect(putBody(fAllowedMissing)).toContainEqual(coord("futureNote", "internal-ops", "customField", "writable"));

    const fAllowedNonWritable = visibilityFetch();
    const allowedNonWritable = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "costPrice", "--allow-inactive", "--force"],
      asFetch(fAllowedNonWritable),
    );
    expect(allowedNonWritable.error).toBeUndefined();
    expect(allowedNonWritable.out).toContain("Warning: 'costPrice' is not currently writable in the schema");
    expect(putBody(fAllowedNonWritable)).toContainEqual(coord("costPrice", "internal-ops", "customField", "writable"));
  });

  it("does not PUT when the field already has a writable rule, distinguishing active from inactive", async () => {
    const active = visibilityFetch();
    const resActive = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "deliveryNote", "--force"],
      asFetch(active),
    );
    expect(resActive.out).toContain("already writable");
    expect(putOf(active)).toBeUndefined();

    const inactive = visibilityFetch();
    const resInactive = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "localizedNote", "--force"],
      asFetch(inactive),
    );
    expect(resInactive.out).toContain("already has a writable rule, but it is not in force");
    expect(resInactive.out).toContain("the field is not writable in the schema");
    expect(resInactive.out).not.toContain("already writable");
    expect(putOf(inactive)).toBeUndefined();
  });

  it("refuses to prompt without a TTY unless --force, and warns in preview when unhiding", async () => {
    const rows: FieldVisibilityRow[] = [
      ...ROWS,
      { coordinate: coord("hiddenNote"), fieldType: "String", active: true, canWrite: true },
    ];
    const f = visibilityFetch(false, rows);
    const { error, out } = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "hiddenNote"],
      asFetch(f),
    );
    expect(error?.message).toMatch(/--force/);
    expect(out).toContain("currently hidden and will also become publicly readable");
    expect(putOf(f)).toBeUndefined();
  });

  it("rejects over-long identifiers or too many rules without logging warnings or calling the API", async () => {
    const long = visibilityFetch();
    const a = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "f".repeat(257), "--allow-inactive", "--force"],
      asFetch(long),
    );
    expect(a.error?.message).toMatch(/longer than 256 characters/);
    expect(a.out).not.toContain("Warning:");
    expect(putOf(long)).toBeUndefined();

    // 5 stored rules + 496 new ones = 501.
    const full = visibilityFetch();
    const names = Array.from({ length: 496 }, (_, i) => `n${i}`);
    const b = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", ...names, "--allow-inactive", "--force"],
      asFetch(full),
    );
    expect(b.error?.message).toMatch(/At most 500 visibility rules/);
    expect(b.out).not.toContain("Warning:");
    expect(putOf(full)).toBeUndefined();
  });

  it("fails with exit code 2 when the rules are saved but the republish failed", async () => {
    const f = visibilityFetch(true);
    const { out, error } = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "marginBand", "--force"],
      asFetch(f),
    );
    expect(putOf(f)).toBeDefined();
    expect(out).toContain("allowed writes on 1 field(s)");
    expect(error?.message).toMatch(/republishing the schema failed/);
    expect((error as { oclif?: { exit?: number } }).oclif?.exit).toBe(2);
  });
});

describe("integration-layer field-visibility read-only", () => {
  it("removes only the named writable rule without prompting, keeping hidden and other writable rules", async () => {
    const f = visibilityFetch();
    const { error, out } = await runCommand(
      FieldVisibilityReadOnly,
      ["--type-key", "internal-ops", "deliveryNote"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("costPrice"),
      coord("localizedNote", "internal-ops", "customField", "writable"),
      coord("ghost"),
      coord("internalCode", "shoes", "attribute"),
    ]);
    expect(out).toContain("revoked write access on 1 field(s)");
    expect(out).toContain("The schema was republished.");
  });

  it("can remove an inactive writable rule", async () => {
    const f = visibilityFetch();
    const { error } = await runCommand(
      FieldVisibilityReadOnly,
      ["--type-key", "internal-ops", "localizedNote"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).not.toContainEqual(coord("localizedNote", "internal-ops", "customField", "writable"));
  });

  it("does not unhide a hidden field and points to show", async () => {
    const f = visibilityFetch();
    const { error, out } = await runCommand(
      FieldVisibilityReadOnly,
      ["--type-key", "internal-ops", "costPrice"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(out).toContain("is hidden (not writable)");
    expect(out).toContain("field-visibility show");
    expect(out).toContain("Nothing to change");
    expect(putOf(f)).toBeUndefined();
  });

  it("does nothing for a field that is already read-only", async () => {
    const f = visibilityFetch();
    const { out } = await runCommand(
      FieldVisibilityReadOnly,
      ["--type-key", "internal-ops", "marginBand"],
      asFetch(f),
    );
    expect(out).toContain("Nothing to change");
    expect(putOf(f)).toBeUndefined();
  });

  it("fails with exit code 2 when the rules are saved but the republish failed", async () => {
    const f = visibilityFetch(true);
    const { out, error } = await runCommand(
      FieldVisibilityReadOnly,
      ["--type-key", "internal-ops", "deliveryNote"],
      asFetch(f),
    );
    expect(putOf(f)).toBeDefined();
    expect(out).toContain("revoked write access on 1 field(s)");
    expect(error?.message).toMatch(/republishing the schema failed/);
    expect((error as { oclif?: { exit?: number } }).oclif?.exit).toBe(2);
  });
});

describe("integration-layer field-visibility set", () => {
  const file = (content: string) => {
    const path = join(mkdtempSync(join(tmpdir(), "vis-")), "rules.json");
    writeFileSync(path, content);
    return path;
  };

  it("replaces the whole rule set from the file, preserving writable rules and normalizing hidden rules", async () => {
    const f = visibilityFetch();
    const input = [
      coord("marginBand", "internal-ops", "customField", "hidden"),
      coord("deliveryNote", "internal-ops", "customField", "writable"),
    ];
    const { error, out } = await runCommand(
      FieldVisibilitySet,
      ["--file", file(JSON.stringify(input)), "--force"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    expect(putBody(f)).toEqual([
      coord("marginBand"),
      coord("deliveryNote", "internal-ops", "customField", "writable"),
    ]);
    expect(out).toContain("set 2 visibility rule(s)");
  });

  it("accepts an empty list to reset every field to default", async () => {
    const f = visibilityFetch();
    await runCommand(FieldVisibilitySet, ["--file", file("[]"), "--force"], asFetch(f));
    expect(putBody(f)).toEqual([]);
  });

  it("confirms the republish, and fails when it did not go through", async () => {
    const ok = await runCommand(FieldVisibilitySet, ["--file", file("[]"), "--force"], asFetch(visibilityFetch()));
    expect(ok.out).toContain("The schema was republished.");
    const pending = await runCommand(FieldVisibilitySet, ["--file", file("[]"), "--force"], asFetch(visibilityFetch(true)));
    expect(pending.error?.message).toMatch(/republishing the schema failed/);
    expect(pending.error?.message).toMatch(/Re-running this command also retries it/);
  });

  it("rejects malformed, attribute-writable, or conflicting files without calling the API", async () => {
    for (const [content, pattern] of [
      ['[{"space":"customField","typeKey":"t"}]', /'fieldName'/],
      ['[{"space":"attribute","typeKey":"shoes","fieldName":"size","mode":"writable"}]', /cannot be 'writable' for attribute/],
      [
        JSON.stringify([coord("note"), coord("note", "internal-ops", "customField", "writable")]),
        /cannot be both 'hidden' and 'writable'/,
      ],
    ] as const) {
      const f = visibilityFetch();
      const { error } = await runCommand(FieldVisibilitySet, ["--file", file(content), "--force"], asFetch(f));
      expect(error?.message).toMatch(pattern);
      expect(f).not.toHaveBeenCalled();
    }
  });

  it("fails loudly when the backend PUT response strips mode: writable", async () => {
    const strippingFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const stripped = (JSON.parse(String(init.body)) as SourceCoordinate[]).map(({ space, typeKey, fieldName }) => ({
          space,
          typeKey,
          fieldName,
        }));
        return new Response(JSON.stringify({ hiddenFields: stripped, version: 8, publishPending: false }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ fields: ROWS, version: 7 }), { status: 200 });
    });

    const allowRes = await runCommand(
      FieldVisibilityAllowWrite,
      ["--type-key", "internal-ops", "marginBand", "--force"],
      strippingFetch as unknown as typeof fetch,
    );
    expect(allowRes.error?.message).toMatch(/did not preserve mode "writable"/);
    expect(allowRes.out).not.toContain("allowed writes");

    const setRes = await runCommand(
      FieldVisibilitySet,
      ["--file", file(JSON.stringify([coord("marginBand", "internal-ops", "customField", "writable")])), "--force"],
      strippingFetch as unknown as typeof fetch,
    );
    expect(setRes.error?.message).toMatch(/did not preserve mode "writable"/);
    expect(setRes.out).not.toContain("set 1 visibility rule");
  });
});
