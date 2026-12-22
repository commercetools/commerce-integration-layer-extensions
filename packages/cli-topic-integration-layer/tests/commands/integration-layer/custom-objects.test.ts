import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import CustomObjectsDelete from "../../../src/commands/integration-layer/custom-objects/delete.js";
import CustomObjectsGet from "../../../src/commands/integration-layer/custom-objects/get.js";
import CustomObjectsRemoveContainer from "../../../src/commands/integration-layer/custom-objects/remove-container.js";
import CustomObjectsSet from "../../../src/commands/integration-layer/custom-objects/set.js";
import CustomObjectsSetContainer from "../../../src/commands/integration-layer/custom-objects/set-container.js";
import { containersOf, parseContainerSchema } from "../../../src/lib/customObjects.js";
import type { IlContext } from "../../../src/lib/base.js";

const BASE = "https://extensions.integration-layer.eu-central-1.aws.commercetools.com";
const PROJECT = "my-project";
const ROUTE = `${BASE}/${PROJECT}/main/schema/custom-objects`;

const SDL = `type COV_SiteBanners @container(name: "site-banners") { title: String! target: COV_Target }
type COV_Target { url: String! }
type COV_Promotions @container(name: "promotions") { title: String! }`;

const STORED = {
  uploaded: true,
  sdl: SDL,
  uploadedAt: "2026-12-22T09:00:00.000Z",
  uploadedBy: "jane@example.com",
  revisions: 3,
  version: 7,
};

type Command =
  | typeof CustomObjectsGet
  | typeof CustomObjectsSet
  | typeof CustomObjectsSetContainer
  | typeof CustomObjectsRemoveContainer
  | typeof CustomObjectsDelete;

async function runCommand(Cmd: Command, argv: string[], fetchImpl: typeof fetch) {
  const ctx: IlContext = { baseUrl: BASE, projectKey: PROJECT, authFetch: fetchImpl };
  const proto = Cmd.prototype as unknown as {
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
  let error: (Error & { oclif?: { exit?: number } }) | undefined;
  try {
    await Cmd.run(argv);
  } catch (e) {
    error = e as Error;
  } finally {
    initSpy.mockRestore();
    ctxSpy.mockRestore();
    logSpy.mockRestore();
  }
  return { out: out.join("\n"), error };
}

function schemaFetch(stored: unknown = STORED, publishPending = false) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method === undefined) return new Response(JSON.stringify(stored), { status: 200 });
    return new Response(JSON.stringify({ version: 8, publishPending }), { status: 200 });
  });
}
const asFetch = (f: ReturnType<typeof schemaFetch>) => f as unknown as typeof fetch;
const writeOf = (f: ReturnType<typeof schemaFetch>) => f.mock.calls.find(([, i]) => i?.method !== undefined)!;

function tempFile(name: string, content: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "cil-custom-objects-")), name);
  writeFileSync(file, content);
  return file;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("containersOf", () => {
  it("lists the containers of the root types in document order", () => {
    expect(containersOf(SDL)).toEqual(["site-banners", "promotions"]);
  });
  it("is empty for an empty SDL", () => {
    expect(containersOf("  ")).toEqual([]);
  });
});

describe("parseContainerSchema", () => {
  it("accepts a JSON object", () => {
    expect(parseContainerSchema('{"type":"object"}')).toEqual({ type: "object" });
  });
  it.each([["nope", /not valid JSON/], ["[]", /must be a JSON object/], ["3", /must be a JSON object/]])(
    "rejects %s",
    (doc, message) => {
      expect(() => parseContainerSchema(doc)).toThrow(message);
    },
  );
});

describe("integration-layer custom-objects get", () => {
  it("prints the version and the exposed containers", async () => {
    const { out } = await runCommand(CustomObjectsGet, [], asFetch(schemaFetch()));
    expect(out).toContain("version 7, 3 revision(s)");
    expect(out).toContain("site-banners");
    expect(out).toContain("promotions");
  });

  it("says so when nothing is uploaded", async () => {
    const { out } = await runCommand(CustomObjectsGet, [], asFetch(schemaFetch({ uploaded: false })));
    expect(out).toContain("No custom object schema is uploaded");
  });

  it("--sdl prints only the SDL", async () => {
    const { out } = await runCommand(CustomObjectsGet, ["--sdl"], asFetch(schemaFetch()));
    expect(out).toBe(SDL);
  });

  it("refuses --sdl with --json", async () => {
    const { error } = await runCommand(CustomObjectsGet, ["--sdl", "--json"], asFetch(schemaFetch()));
    expect(error?.message).toMatch(/either --sdl or --json/);
  });
});

describe("integration-layer custom-objects set", () => {
  it("sends the SDL with the version it read", async () => {
    const f = schemaFetch();
    const { error, out } = await runCommand(
      CustomObjectsSet,
      ["--file", tempFile("s.graphql", SDL), "--force"],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    const [url, init] = writeOf(f);
    expect(String(url)).toBe(ROUTE);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ sdl: SDL, version: 7 });
    expect(out).toContain("version 8");
    expect(out).toContain("The schema was republished.");
  });

  it("sends a null version when nothing is uploaded", async () => {
    const f = schemaFetch({ uploaded: false });
    await runCommand(CustomObjectsSet, ["--file", tempFile("s.graphql", SDL), "--force"], asFetch(f));
    expect(JSON.parse(String(writeOf(f)[1]?.body)).version).toBeNull();
  });

  it("exits 2 when the republish failed", async () => {
    const { error } = await runCommand(
      CustomObjectsSet,
      ["--file", tempFile("s.graphql", SDL), "--force"],
      asFetch(schemaFetch(STORED, true)),
    );
    expect(error?.oclif?.exit).toBe(2);
    expect(error?.message).toMatch(/republishing the schema failed/);
  });

  it("refuses an empty SDL and invalid GraphQL before any request", async () => {
    const f = schemaFetch();
    const empty = await runCommand(CustomObjectsSet, ["--file", tempFile("e.graphql", " "), "--force"], asFetch(f));
    expect(empty.error?.message).toMatch(/SDL is empty/);
    const bad = await runCommand(CustomObjectsSet, ["--file", tempFile("b.graphql", "type {"), "--force"], asFetch(f));
    expect(bad.error?.message).toMatch(/not valid GraphQL/);
    expect(f).not.toHaveBeenCalled();
  });

  it("without --force and without a TTY, refuses and stores nothing", async () => {
    const f = schemaFetch();
    const { error } = await runCommand(CustomObjectsSet, ["--file", tempFile("s.graphql", SDL)], asFetch(f));
    expect(error?.message).toMatch(/--force/);
    expect(f.mock.calls.some(([, i]) => i?.method === "PUT")).toBe(false);
  });

  it("surfaces a 409 conflict", async () => {
    const f = vi.fn(async (_u: unknown, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Response('{"message":"changed"}', { status: 409 })
        : new Response(JSON.stringify(STORED), { status: 200 }),
    );
    const { error } = await runCommand(
      CustomObjectsSet,
      ["--file", tempFile("s.graphql", SDL), "--force"],
      f as unknown as typeof fetch,
    );
    expect(error?.message).toMatch(/\(409\)/);
  });
});

describe("integration-layer custom-objects set-container", () => {
  it("sends the JSON Schema to the container route", async () => {
    const f = schemaFetch();
    const { error, out } = await runCommand(
      CustomObjectsSetContainer,
      ["site banners", "--file", tempFile("c.json", '{"type":"object"}')],
      asFetch(f),
    );
    expect(error).toBeUndefined();
    const [url, init] = writeOf(f);
    expect(String(url)).toBe(`${ROUTE}/containers/site%20banners`);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ schema: { type: "object" } });
    expect(out).toContain("set the container 'site banners'");
  });

  it("refuses a file that is not a JSON object before any request", async () => {
    const f = schemaFetch();
    const { error } = await runCommand(CustomObjectsSetContainer, ["c", "--file", tempFile("c.json", "[]")], asFetch(f));
    expect(error?.message).toMatch(/must be a JSON object/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("integration-layer custom-objects remove-container", () => {
  it("deletes the container", async () => {
    const f = schemaFetch();
    const { error, out } = await runCommand(CustomObjectsRemoveContainer, ["promotions", "--force"], asFetch(f));
    expect(error).toBeUndefined();
    const [url, init] = writeOf(f);
    expect(String(url)).toBe(`${ROUTE}/containers/promotions`);
    expect(init?.method).toBe("DELETE");
    expect(out).toContain("removed the container 'promotions'");
  });

  it("refuses without a TTY and --force", async () => {
    const f = schemaFetch();
    const { error } = await runCommand(CustomObjectsRemoveContainer, ["promotions"], asFetch(f));
    expect(error?.message).toMatch(/--force/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("integration-layer custom-objects delete", () => {
  it("uploads an empty SDL with the version it read", async () => {
    const f = schemaFetch();
    const { error, out } = await runCommand(CustomObjectsDelete, ["--force"], asFetch(f));
    expect(error).toBeUndefined();
    expect(JSON.parse(String(writeOf(f)[1]?.body))).toEqual({ sdl: "", version: 7 });
    expect(out).toContain("deleted the custom object schema");
  });

  it("does nothing when nothing is uploaded", async () => {
    const f = schemaFetch({ uploaded: false });
    const { out } = await runCommand(CustomObjectsDelete, ["--force"], asFetch(f));
    expect(out).toContain("Nothing to delete");
    expect(f.mock.calls.some(([, i]) => i?.method === "PUT")).toBe(false);
  });
});
