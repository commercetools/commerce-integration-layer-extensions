import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import ExtensionPush from "../../../../src/commands/integration-layer/extension/push.js";
import type { IlContext } from "../../../../src/lib/base.js";

const BASE = "https://extensions.integration-layer.eu-central-1.aws.commercetools.com";
const PROJECT = "my-project";

const VALID_BUNDLE = `
  module.exports = {
    typeDefs: 'type Query { ping: String }',
    resolvers: { Query: { ping: () => 'pong' } },
  };
`;

async function runPush(
  argv: string[],
  fetchImpl: typeof fetch,
): Promise<{ out: string; err: string; error?: Error }> {
  const ctx: IlContext = { baseUrl: BASE, projectKey: PROJECT, authFetch: fetchImpl };
  const proto = ExtensionPush.prototype as unknown as {
    init: () => Promise<void>;
    resolveIlContext: () => Promise<IlContext>;
    log: (...a: unknown[]) => void;
    logToStderr: (...a: unknown[]) => void;
  };
  const initSpy = vi.spyOn(proto, "init").mockResolvedValue(undefined);
  const ctxSpy = vi.spyOn(proto, "resolveIlContext").mockResolvedValue(ctx);
  const out: string[] = [];
  const err: string[] = [];
  const logSpy = vi.spyOn(proto, "log").mockImplementation((...a: unknown[]) => {
    out.push(a.map(String).join(" "));
  });
  const errSpy = vi.spyOn(proto, "logToStderr").mockImplementation((...a: unknown[]) => {
    err.push(a.map(String).join(" "));
  });
  let error: Error | undefined;
  try {
    await ExtensionPush.run(argv);
  } catch (e) {
    error = e as Error;
  } finally {
    initSpy.mockRestore();
    ctxSpy.mockRestore();
    logSpy.mockRestore();
    errSpy.mockRestore();
  }
  return { out: out.join("\n"), err: err.join("\n"), error };
}

function stubServer(validation: {
  valid: boolean;
  composes: boolean;
  breakingChanges?: Array<{ type: string; description: string }>;
}) {
  const puts: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === `${BASE}/${PROJECT}/main/extension/deployment`) {
      return new Response(JSON.stringify({ deployed: true, status: "Deployed" }), { status: 200 });
    }
    if (url === `${BASE}/${PROJECT}/main/extension/validate` && method === "POST") {
      return new Response(
        JSON.stringify({
          valid: validation.valid,
          composes: validation.composes,
          compositionErrors: [],
          breakingChanges: validation.breakingChanges ?? [],
          comparedToPublished: true,
        }),
        { status: 200 },
      );
    }
    if (url === `${BASE}/${PROJECT}/main/extension/bundle` && method === "PUT") {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      puts.push({ url, headers });
      return new Response(
        JSON.stringify({
          projectKey: PROJECT,
          version: 7,
          length: String(init?.body ?? "").length,
          uploadedAt: Date.now(),
          filename: "extension.cjs",
        }),
        { status: 200 },
      );
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  }) as unknown as typeof fetch;
  return { fetchImpl, puts };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("integration-layer extension push", () => {
  it("omits x-extension-allow-breaking-changes on a normal push", async () => {
    const dir = await mkdtemp(join(tmpdir(), "il-cli-push-"));
    const bundlePath = join(dir, "extension.cjs");
    await writeFile(bundlePath, VALID_BUNDLE, "utf8");
    const { fetchImpl, puts } = stubServer({ valid: true, composes: true });

    const { error } = await runPush(
      [bundlePath, "--no-wait", "--no-source-revision"],
      fetchImpl,
    );

    expect(error).toBeUndefined();
    expect(puts).toHaveLength(1);
    expect(puts[0]?.headers["x-extension-allow-breaking-changes"]).toBeUndefined();
  });

  it("aborts without uploading when remote validation reports breaking changes and --force is omitted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "il-cli-push-"));
    const bundlePath = join(dir, "extension.cjs");
    await writeFile(bundlePath, VALID_BUNDLE, "utf8");
    const { fetchImpl, puts } = stubServer({
      valid: false,
      composes: true,
      breakingChanges: [{ type: "FIELD_REMOVED", description: "Field Query.old was removed." }],
    });

    const { error } = await runPush(
      [bundlePath, "--no-wait", "--no-source-revision"],
      fetchImpl,
    );

    expect(error?.message).toMatch(/--force/);
    expect(puts).toHaveLength(0);
  });

  it("sends x-extension-allow-breaking-changes: true when --force overrides breaking changes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "il-cli-push-"));
    const bundlePath = join(dir, "extension.cjs");
    await writeFile(bundlePath, VALID_BUNDLE, "utf8");
    const { fetchImpl, puts } = stubServer({
      valid: false,
      composes: true,
      breakingChanges: [{ type: "FIELD_REMOVED", description: "Field Query.old was removed." }],
    });

    const { error } = await runPush(
      [bundlePath, "--force", "--no-wait", "--no-source-revision"],
      fetchImpl,
    );

    expect(error).toBeUndefined();
    expect(puts).toHaveLength(1);
    expect(puts[0]?.headers["x-extension-allow-breaking-changes"]).toBe("true");
  });
});
