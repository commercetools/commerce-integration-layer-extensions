import { describe, expect, it, vi } from "vitest";

import {
  getAllowlist,
  putAllowlist,
  listConfig,
  patchConfig,
  invokeDeployedApiExtension,
  fetchBundleSource,
  fetchExtensionRuntime,
  parseExtensionRuntime,
  fetchDeployedApiSchemaSdl,
  fetchPublicApiSchemaSdl,
  pushBundle,
  type AuthFetch,
} from "../../src/lib/ilClient.js";

const BASE = "https://extensions.integration-layer.eu-central-1.aws.commercetools.com";
const PROJECT = "my-project";

// The command layer supplies a `CtpAuthFetchFactory` fetch that injects the bearer and
// refreshes/retries it; ilClient never sets an Authorization header itself. So the unit
// here is "does it call the right route with the right method/body", with the auth-fetch
// stubbed — the bearer/refresh behaviour is the auth plugin's own to test.
function stubFetch(response: Response): AuthFetch {
  return vi.fn(async () => response) as unknown as AuthFetch;
}

describe("getAllowlist", () => {
  it("GETs the allowlist route and returns { allow, deny }", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ allow: ["api.vendor.com"], deny: ["*.internal"] }), {
        status: 200,
      }),
    );

    const result = await getAllowlist(BASE, PROJECT, authFetch);

    expect(result).toEqual({ allow: ["api.vendor.com"], deny: ["*.internal"] });
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/allowlist`);
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("throws with the status + body on a non-2xx response", async () => {
    const authFetch = stubFetch(new Response("project not enrolled", { status: 400 }));
    await expect(getAllowlist(BASE, PROJECT, authFetch)).rejects.toThrow(
      /400.*project not enrolled/,
    );
  });
});

describe("putAllowlist", () => {
  it("PUTs a bare JSON array of patterns and returns { allow, version }", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ allow: ["api.foo.com", "*.bar.net"], version: 3 }), {
        status: 200,
      }),
    );

    const result = await putAllowlist(BASE, PROJECT, authFetch, ["api.foo.com", "*.bar.net"]);

    expect(result).toEqual({ allow: ["api.foo.com", "*.bar.net"], version: 3 });
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/allowlist`);
    expect(init?.method).toBe("PUT");
    // The route takes a bare array (full replace), NOT an object.
    expect(JSON.parse(String(init?.body))).toEqual(["api.foo.com", "*.bar.net"]);
  });

  it("sends an empty array to clear the allowlist", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ allow: [], version: 4 }), { status: 200 }),
    );

    await putAllowlist(BASE, PROJECT, authFetch, []);

    const [, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual([]);
  });

  it("throws with the status + body on a validation failure", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ error: "'*' is too broad" }), { status: 400 }),
    );
    await expect(putAllowlist(BASE, PROJECT, authFetch, ["*"])).rejects.toThrow(/400.*too broad/);
  });
});

describe("listConfig", () => {
  const ENTRIES = [
    { key: "VENDOR_HOST", value: "api.vendor.com", secret: false },
    { key: "API_KEY", value: null, secret: true },
  ];

  it("GETs the config route and unwraps { entries, maskExtensionGraphQLErrors }", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({ entries: ENTRIES, maskExtensionGraphQLErrors: true }),
        { status: 200 },
      ),
    );

    const result = await listConfig(BASE, PROJECT, authFetch);

    // The commands iterate / .find() this value — returning the envelope object
    // is what produced `TypeError: entries is not iterable` / `.find is not a function`.
    expect(result).toEqual(ENTRIES);
    expect(Array.isArray(result)).toBe(true);
    expect(result.find((e) => e.key === "API_KEY")?.secret).toBe(true);
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/config`);
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("returns an empty array when the project has no entries", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ entries: [], maskExtensionGraphQLErrors: false }), {
        status: 200,
      }),
    );
    await expect(listConfig(BASE, PROJECT, authFetch)).resolves.toEqual([]);
  });

  it("throws when the body is a bare array (the pre-envelope shape)", async () => {
    const authFetch = stubFetch(new Response(JSON.stringify(ENTRIES), { status: 200 }));
    await expect(listConfig(BASE, PROJECT, authFetch)).rejects.toThrow(
      /unexpected body.*entries/,
    );
  });

  it("throws when entries is missing from the envelope", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ maskExtensionGraphQLErrors: true }), { status: 200 }),
    );
    await expect(listConfig(BASE, PROJECT, authFetch)).rejects.toThrow(/unexpected body/);
  });

  it("throws with the status + body on a non-2xx response", async () => {
    const authFetch = stubFetch(new Response("project not enrolled", { status: 400 }));
    await expect(listConfig(BASE, PROJECT, authFetch)).rejects.toThrow(
      /400.*project not enrolled/,
    );
  });
});

describe("patchConfig", () => {
  const ENTRIES = [{ key: "ALGOLIA_APP_ID", value: "abc123", secret: false }];
  const RETURNED = [
    { key: "ALGOLIA_APP_ID", value: "abc123", secret: false },
    { key: "API_KEY", value: null, secret: true },
  ];

  it("PATCHes { entries } (not a bare array) and unwraps the envelope", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({ entries: RETURNED, maskExtensionGraphQLErrors: true }),
        { status: 200 },
      ),
    );

    const result = await patchConfig(BASE, PROJECT, authFetch, ENTRIES);

    expect(result).toEqual(RETURNED);
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/config`);
    expect(init?.method).toBe("PATCH");
    // The route takes `{ entries?, maskExtensionGraphQLErrors? }`, NOT a bare array.
    expect(JSON.parse(String(init?.body))).toEqual({ entries: ENTRIES });
  });

  it("sends value: null to delete a key", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ entries: [], maskExtensionGraphQLErrors: true }), {
        status: 200,
      }),
    );

    await patchConfig(BASE, PROJECT, authFetch, [{ key: "STALE", value: null }]);

    const [, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      entries: [{ key: "STALE", value: null }],
    });
  });

  it("throws when the response is a bare array", async () => {
    const authFetch = stubFetch(new Response(JSON.stringify(RETURNED), { status: 200 }));
    await expect(patchConfig(BASE, PROJECT, authFetch, ENTRIES)).rejects.toThrow(
      /unexpected body/,
    );
  });

  it("throws with the status + body on a validation failure", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({
          error:
            "Request body must be a JSON object { entries?: [...], maskExtensionGraphQLErrors?: boolean }",
        }),
        { status: 400 },
      ),
    );
    await expect(patchConfig(BASE, PROJECT, authFetch, ENTRIES)).rejects.toThrow(
      /400.*JSON object/,
    );
  });
});

describe("fetchBundleSource", () => {
  it("GETs the bundle route and returns the bytes plus header provenance", async () => {
    const authFetch = stubFetch(
      new Response("module.exports = { typeDefs: '' }", {
        status: 200,
        headers: {
          "Content-Disposition":
            "attachment; filename=\"extension.cjs\"; filename*=UTF-8''extension.cjs",
          "X-Extension-Version": "7",
          "X-Extension-Source-Revision": "r48211",
        },
      }),
    );

    const result = await fetchBundleSource(BASE, PROJECT, authFetch);

    expect(result?.bundle.toString("utf8")).toBe("module.exports = { typeDefs: '' }");
    expect(result?.filename).toBe("extension.cjs");
    expect(result?.version).toBe(7);
    expect(result?.sourceRevision).toBe("r48211");
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/bundle`);
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("returns null when nothing is stored (404 with no newestVersion)", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ error: "No extension code stored for this project" }), {
        status: 404,
      }),
    );
    await expect(fetchBundleSource(BASE, PROJECT, authFetch)).resolves.toBeNull();
  });

  it("throws when every retained revision failed to load (404 with newestVersion)", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({
          error: "Every retained extension revision for this project failed to load; push a fixed bundle",
          newestVersion: 9,
          reason: "sandbox ban: fs access",
        }),
        { status: 404 },
      ),
    );
    await expect(fetchBundleSource(BASE, PROJECT, authFetch)).rejects.toThrow(
      /no loadable extension bundle.*failed to load.*sandbox ban/,
    );
  });

  it("throws with the status + body on any other non-2xx response", async () => {
    const authFetch = stubFetch(new Response("project not enrolled", { status: 400 }));
    await expect(fetchBundleSource(BASE, PROJECT, authFetch)).rejects.toThrow(
      /400.*project not enrolled/,
    );
  });
});

describe("invokeDeployedApiExtension", () => {
  const INPUT = { action: "Create", resource: { typeId: "cart", id: "c-1" } };

  it("POSTs the ExtensionInput to the invoke route and returns the { status, result } envelope", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ status: 200, result: {} }), { status: 200 }),
    );

    const result = await invokeDeployedApiExtension(BASE, PROJECT, authFetch, INPUT);

    expect(result).toEqual({ status: 200, result: {} });
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/api-extensions/invoke`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(INPUT);
  });

  it("reports an OAuth failure by its error_description, not its code", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({
          error: "insufficient_scope",
          error_description: `Token lacks 'manage_commerce_integration_layer:${PROJECT}'`,
        }),
        { status: 403 },
      ),
    );

    await expect(invokeDeployedApiExtension(BASE, PROJECT, authFetch, INPUT)).rejects.toThrow(
      /403.*Token lacks 'manage_commerce_integration_layer:my-project'/,
    );
  });

  it("passes a connector BLOCK (status 400 in the envelope) through as data, not an error", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({ status: 400, result: { errors: [{ code: "X", message: "no" }] } }),
        { status: 200 },
      ),
    );

    const result = await invokeDeployedApiExtension(BASE, PROJECT, authFetch, INPUT);

    // The IL request succeeded (HTTP 200); the connector's 400 is the verdict inside.
    expect(result.status).toBe(400);
    expect(result.result).toEqual({ errors: [{ code: "X", message: "no" }] });
  });

  it("throws with the IL's error message when the deployed extension can't be reached", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ error: "No extensions-sandbox deployment found" }), {
        status: 404,
      }),
    );
    await expect(invokeDeployedApiExtension(BASE, PROJECT, authFetch, INPUT)).rejects.toThrow(
      /404.*No extensions-sandbox deployment/,
    );
  });
});

describe("fetchPublicApiSchemaSdl", () => {
  it("GETs the public schema route as text and returns the SDL", async () => {
    const authFetch = stubFetch(new Response("type Query { product: String }", { status: 200 }));

    const sdl = await fetchPublicApiSchemaSdl(BASE, PROJECT, authFetch);

    expect(sdl).toBe("type Query { product: String }");
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/schema/public`);
    expect(init?.headers).toEqual({ accept: "text/plain" });
  });

  it("says the project has nothing published when the 404 carries the code", async () => {
    const authFetch = stubFetch(
      new Response(
        JSON.stringify({ errors: [{ code: "SchemaNotPublished" }] }),
        { status: 404 },
      ),
    );
    await expect(fetchPublicApiSchemaSdl(BASE, PROJECT, authFetch)).rejects.toThrow(
      /has no composed schema published yet/,
    );
  });

  it("keeps the status and body of a 404 that is not the nothing-published one", async () => {
    // A server that does not have the route answers with its own 404 body.
    const authFetch = stubFetch(new Response("Cannot GET /my-project/main/schema/public", { status: 404 }));
    await expect(fetchPublicApiSchemaSdl(BASE, PROJECT, authFetch)).rejects.toThrow(
      /404.*Cannot GET/,
    );
  });

  it("throws with the status and body on a refusal", async () => {
    const authFetch = stubFetch(new Response("Token lacks the scope", { status: 403 }));
    await expect(fetchPublicApiSchemaSdl(BASE, PROJECT, authFetch)).rejects.toThrow(
      /403.*Token lacks the scope/,
    );
  });
});

describe("fetchDeployedApiSchemaSdl", () => {
  it("says the project has nothing published when the 404 carries the code", async () => {
    const authFetch = stubFetch(
      new Response(JSON.stringify({ errors: [{ code: "SchemaNotPublished" }] }), {
        status: 404,
      }),
    );
    await expect(fetchDeployedApiSchemaSdl(BASE, PROJECT, authFetch)).rejects.toThrow(
      /has no composed schema published yet/,
    );
  });

  it("keeps the status and body of a 404 from a server without the route", async () => {
    const authFetch = stubFetch(new Response("Cannot GET /my-project/main/schema/api", { status: 404 }));
    await expect(fetchDeployedApiSchemaSdl(BASE, PROJECT, authFetch)).rejects.toThrow(/404.*Cannot GET/);
  });
});

describe("fetchExtensionRuntime", () => {
  it("reads an older server's 404 as unreported", async () => {
    const runtime = await fetchExtensionRuntime(
      BASE,
      PROJECT,
      stubFetch(new Response("", { status: 404 })),
    );
    expect(runtime).toEqual({ kind: "unreported" });
  });

  it("throws on other errors", async () => {
    await expect(
      fetchExtensionRuntime(BASE, PROJECT, stubFetch(new Response("boom", { status: 503 }))),
    ).rejects.toThrow("503");
  });

  it("reads a body that isn't JSON as unreported", async () => {
    const runtime = await fetchExtensionRuntime(
      BASE,
      PROJECT,
      stubFetch(new Response("", { status: 200 })),
    );
    expect(runtime).toEqual({ kind: "unreported" });
  });
});

describe("parseExtensionRuntime", () => {
  it.each([
    [{ kind: "absent" }, { kind: "absent" }],
    [{ kind: "ready", status: "Deployed" }, { kind: "ready", status: "Deployed" }],
    [{ kind: "provisioning", status: "Queued" }, { kind: "provisioning", status: "Queued" }],
    [{}, { kind: "unreported" }],
    [null, { kind: "unreported" }],
    [{ kind: "ready" }, { kind: "unreported" }],
    [{ kind: "unhealthy", status: "Failed" }, { kind: "unreported" }],
  ])("%j → %j", (body, runtime) => {
    expect(parseExtensionRuntime(body)).toEqual(runtime);
  });
});

describe("pushBundle", () => {
  const META = {
    projectKey: PROJECT,
    version: 5,
    length: 10,
    uploadedAt: 1,
    filename: "ext.cjs",
  };

  it("PUTs the bundle with filename and omits optional headers by default", async () => {
    const authFetch = stubFetch(new Response(JSON.stringify(META), { status: 200 }));

    const result = await pushBundle(BASE, PROJECT, authFetch, "module.exports={}", "ext.cjs");

    expect(result).toEqual(META);
    const [url, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(`${BASE}/${PROJECT}/main/extension/bundle`);
    expect(init?.method).toBe("PUT");
    expect(init?.headers).toEqual({
      "Content-Type": "text/javascript",
      "x-extension-filename": "ext.cjs",
    });
  });

  it("sends x-extension-allow-breaking-changes: true when allowBreakingChanges is true", async () => {
    const authFetch = stubFetch(new Response(JSON.stringify(META), { status: 200 }));

    await pushBundle(BASE, PROJECT, authFetch, "module.exports={}", "ext.cjs", "rev 1", {
      allowBreakingChanges: true,
    });

    const [, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(init?.headers).toEqual({
      "Content-Type": "text/javascript",
      "x-extension-filename": "ext.cjs",
      "x-extension-source-revision": "rev%201",
      "x-extension-allow-breaking-changes": "true",
    });
  });

  it("omits x-extension-allow-breaking-changes when allowBreakingChanges is false", async () => {
    const authFetch = stubFetch(new Response(JSON.stringify(META), { status: 200 }));

    await pushBundle(BASE, PROJECT, authFetch, "module.exports={}", "ext.cjs", undefined, {
      allowBreakingChanges: false,
    });

    const [, init] = (authFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(init?.headers).toEqual({
      "Content-Type": "text/javascript",
      "x-extension-filename": "ext.cjs",
    });
  });
});
