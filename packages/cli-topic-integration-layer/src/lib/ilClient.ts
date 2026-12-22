// Low-level HTTP client for the Commerce Integration Layer's per-project manage-surface
// routes. Every call is parameterised by (baseUrl, projectKey, authFetch) — the command
// layer resolves those (`IntegrationLayerCommand.resolveIlContext`), and this module just
// speaks the wire protocol. `authFetch` is the `CtpAuthFetchFactory` fetch: it injects the
// `manage_project` bearer and transparently refreshes/retries it, so nothing here sets an
// Authorization header itself. The route bodies these mirror live in the integration
// layer's `routes/manage.ts`; the request/response shapes here are extracted from the
// `ee-ext` tooling's `remoteValidate.ts` / `push.ts` (which read them from env) and
// the remaining manage routes (config, status, delete, subgraph).

import { projectUrl } from "./projectUrl.js";

/** A single {key,value,secret} entry of a project's extension config (secret values redacted on read). */
export interface ConfigEntry {
  key: string;
  value: string | null;
  secret: boolean;
}

/**
 * Lifecycle state of a stored bundle version.
 *
 *  pending — stored and being handed out, but nothing has confirmed it loads.
 *  running — an extension loaded it and published its schema. Once a version
 *            reaches this it is never demoted.
 *  failed  — it could not be loaded (`reason` says why). The Commerce Integration Layer
 *            stops handing it out and the version beneath it takes over.
 */
export type ExtensionState = "pending" | "running" | "failed";

/** The stored bundle's metadata (Commerce Integration Layer `ExtensionMeta`). */
export interface ExtensionMeta {
  projectKey: string;
  length: number;
  uploadedAt: number;
  version: number;
  updatedBy?: string;
  filename?: string;
  /**
   * The integrator's own version-control revision the stored bundle was built from,
   * as reported on upload. Absent for a bundle uploaded without one (e.g. by hand in
   * the Merchant Center).
   */
  sourceRevision?: string;
  /**
   * Lifecycle state of THIS version. Absent when talking to a Commerce Integration Layer
   * that predates bundle state — callers must treat `undefined` as "this deployment
   * can't tell me", not as a failure.
   */
  state?: ExtensionState;
  /** Why this version failed to load; only ever set alongside state "failed". */
  reason?: string;
  /**
   * The version actually in use, which is NOT always `version`: when the newest
   * upload failed to load, the Commerce Integration Layer serves the one beneath it and this
   * reports that older one. `null` when nothing is in use. Returned by the meta read
   * only, not by an upload's response.
   *
   * It carries the source revision as well as the number, because the number is the
   * Commerce Integration Layer's own counter — the commit is what identifies the build to
   * whoever pushed it.
   */
  served?: {
    version: number;
    sourceRevision?: string;
  } | null;
}

export interface BreakingChange {
  type: string;
  description: string;
}

export interface RemoteValidationResult {
  valid: boolean;
  composes: boolean;
  compositionErrors: string[];
  breakingChanges: BreakingChange[];
  /** False when no published baseline was available, so the breaking check was skipped. */
  comparedToPublished: boolean;
}

/**
 * The authenticated fetch supplied by the command layer — the `CtpAuthFetchFactory` fetch,
 * which injects the `manage_project` bearer and refreshes/retries it. Structurally a
 * `fetch`, so callers can pass a plain stub in tests.
 */
export type AuthFetch = typeof fetch;

/** GET the project's raw core-subgraph SDL — the compose input (`GET …/subgraph`). */
export async function fetchSubgraphSdl(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<string> {
  const url = `${projectUrl(baseUrl, projectKey)}/subgraph`;
  const res = await authFetch(url, { headers: { accept: "text/plain" } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`could not fetch core-subgraph SDL (${res.status}) from ${url}: ${text}`);
  }
  return text;
}

/**
 * GET the project's DEPLOYED composed graph as a PUBLIC API SCHEMA — what the router
 * actually plans and serves (core subgraph + the project's published extension),
 * read from Hive by the Commerce Integration Layer and reduced there (`GET …/schema/api`).
 *
 * The Commerce Integration Layer strips the federation machinery before sending, so this is
 * `buildSchema`-able as-is; there is no supergraph to reduce client-side. It is the
 * byte-identical response the Merchant Center console's explorer reads under its
 * own operator JWT — one artifact, two guards.
 *
 * This is the authenticated replacement for introspecting the public edge: the
 * router runs `introspection: false`, so the composed graph is read here, over the
 * same `manage_project` boundary as `/subgraph`. A 404 with the `SchemaNotPublished`
 * code means the project has never published a composable version.
 */
export async function fetchDeployedApiSchemaSdl(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<string> {
  const url = `${projectUrl(baseUrl, projectKey)}/schema/api`;
  const res = await authFetch(url, { headers: { accept: "text/plain" } });
  const text = await res.text();
  if (res.status === 404 && isSchemaNotPublished(text)) {
    throw new Error(
      `project '${projectKey}' has no composed schema published yet — publish one from the ` +
        `Merchant Center console (Schema → Refresh schema), or drop --deployed to compose locally`,
    );
  }
  if (!res.ok) {
    throw new Error(`could not fetch the deployed composed schema (${res.status}) from ${url}: ${text}`);
  }
  return text;
}

/** The 404 for a project that has published nothing carries this error code. */
const SCHEMA_NOT_PUBLISHED_CODE = "SchemaNotPublished";

function isSchemaNotPublished(body: string): boolean {
  try {
    const { errors } = JSON.parse(body) as { errors?: { code?: unknown }[] };
    return errors?.some((e) => e.code === SCHEMA_NOT_PUBLISHED_CODE) ?? false;
  } catch {
    return false;
  }
}

/**
 * GET the project's PUBLIC API SCHEMA — the shopper contract, with no merchant-hidden
 * fields (`GET …/schema/public`). It is the published composition, so it includes the
 * deployed extension and can lag a republish. Unlike `/schema/api`, it needs only the
 * view scope.
 *
 * A 404 can mean the project has published nothing, or that the Commerce Integration
 * Layer does not serve the route. Only the first carries the `SchemaNotPublished` code.
 */
export async function fetchPublicApiSchemaSdl(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<string> {
  const url = `${projectUrl(baseUrl, projectKey)}/schema/public`;
  const res = await authFetch(url, { headers: { accept: "text/plain" } });
  const text = await res.text();
  if (res.status === 404 && isSchemaNotPublished(text)) {
    throw new Error(`project '${projectKey}' has no composed schema published yet`);
  }
  if (!res.ok) {
    throw new Error(`could not fetch the public API schema (${res.status}) from ${url}: ${text}`);
  }
  return text;
}

/** POST a candidate SDL to the composition + breaking-change gate (`POST …/extension/validate`). */
export async function remoteValidate(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  typeDefs: string,
): Promise<RemoteValidationResult> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/validate`;
  const res = await authFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ typeDefs }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`schema validation request failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as RemoteValidationResult;
}

/**
 * Upload the built bundle, replacing the project's stored one (`PUT …/extension/bundle`).
 *
 * `sourceRevision` (optional) records which of the integrator's revisions this build
 * came from. The Commerce Integration Layer stores it against the revision, shows it in
 * the Merchant Center, and hands it to the connector.
 *
 * `allowBreakingChanges` (optional) records that the caller explicitly authorized
 * breaking schema changes (`--force`) on this revision for the server-side publish gate.
 */
export async function pushBundle(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  bundle: string,
  filename: string,
  sourceRevision?: string,
  options?: { allowBreakingChanges?: boolean },
): Promise<ExtensionMeta> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/bundle`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "text/javascript",
      // The route requires the original filename (percent-encoded; it carries the
      // module's type). The bundle is plain CommonJS, so name it `.cjs`.
      "x-extension-filename": encodeURIComponent(filename),
      // Percent-encoded for the same reason as the filename: keep an arbitrary value
      // header-safe. Omitted entirely when there's no revision to report — the route
      // treats a missing header as "no revision", not an error.
      ...(sourceRevision
        ? { "x-extension-source-revision": encodeURIComponent(sourceRevision) }
        : {}),
      ...(options?.allowBreakingChanges ? { "x-extension-allow-breaking-changes": "true" } : {}),
    },
    body: bundle,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT extension/bundle failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as ExtensionMeta;
}

/** The stored bundle's metadata, or null if none is stored (`GET …/extension/bundle/meta`). */
export async function fetchExtensionMeta(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<ExtensionMeta | null> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/bundle/meta`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET extension/bundle/meta failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as ExtensionMeta;
}

/**
 * What can load the project's bundle: `absent` until the Experience API is activated,
 * `unreported` from a Commerce Integration Layer that predates the route or answers in a
 * shape this CLI doesn't know. `status` is
 * Connect's deployment status, free-form.
 */
export type ExtensionRuntime =
  | { kind: "absent" }
  | { kind: "provisioning" | "ready"; status: string }
  | { kind: "unreported" };

/** The project's extension runtime (`GET …/extension/runtime`). */
export async function fetchExtensionRuntime(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<ExtensionRuntime> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/runtime`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  if (res.status === 404) return { kind: "unreported" };
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET extension/runtime failed (${res.status}): ${text}`);
  }
  try {
    return parseExtensionRuntime(JSON.parse(text));
  } catch {
    return { kind: "unreported" };
  }
}

export function parseExtensionRuntime(body: unknown): ExtensionRuntime {
  const r = body as { kind?: unknown; status?: unknown } | null;
  if (r?.kind === "absent") return { kind: "absent" };
  if ((r?.kind === "provisioning" || r?.kind === "ready") && typeof r.status === "string") {
    return { kind: r.kind, status: r.status };
  }
  return { kind: "unreported" };
}

/** The stored bundle's bytes plus the provenance the download route carries in headers. */
export interface DownloadedBundle {
  /** The raw bundle bytes, read as an ArrayBuffer so a binary/compressed blob round-trips exactly. */
  bundle: Buffer;
  /** The original upload filename (from `Content-Disposition`), if the route sent one. */
  filename?: string;
  /** The served revision's version number (from `X-Extension-Version`), if present. */
  version?: number;
  /** The revision's source revision (from `X-Extension-Source-Revision`), if the push recorded one. */
  sourceRevision?: string;
}

/**
 * Pull the filename out of a `Content-Disposition` header. Prefers the RFC 6266
 * UTF-8 form (`filename*=UTF-8''<pct-encoded>`, which preserves a unicode name),
 * falling back to the plain ASCII `filename="..."`. Returns undefined when neither
 * is present (or the header is absent).
 */
function filenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // Malformed percent-encoding — fall through to the ASCII form.
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : undefined;
}

/**
 * Download the project's stored extension bundle — the newest NON-FAILED ("served")
 * revision's bytes (`GET …/extension/bundle`), or null when nothing is stored.
 *
 * The route serves the served revision, which is not always the newest upload: when
 * the last push failed to load, the one beneath it is what's handed out here. Its
 * provenance travels in response headers (filename, version, source revision), so a
 * caller can name the file and report what it got.
 *
 * A 404 has two meanings. Nothing stored → null. But when every retained revision
 * failed to load the route also 404s, with a body naming the newest (failed) version
 * and why — that is NOT "nothing stored", so surface it as an error rather than
 * masking it as an empty project.
 */
export async function fetchBundleSource(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<DownloadedBundle | null> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/bundle`;
  const res = await authFetch(url);
  if (res.status === 404) {
    const text = await res.text();
    let body: { error?: string; newestVersion?: number; reason?: string } | undefined;
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      // Non-JSON 404 — treat as "nothing stored" below.
    }
    // `newestVersion` present ⇒ a bundle IS stored, it just can't be loaded. Don't
    // pass that off as an empty project.
    if (body?.newestVersion !== undefined) {
      throw new Error(
        `no loadable extension bundle for '${projectKey}': ${body.error ?? "every retained revision failed to load"}` +
          (body.reason ? ` (${body.reason})` : ""),
      );
    }
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GET extension/bundle failed (${res.status}): ${text}`);
  }
  const bundle = Buffer.from(await res.arrayBuffer());
  const versionHeader = res.headers.get("x-extension-version");
  return {
    bundle,
    filename: filenameFromContentDisposition(res.headers.get("content-disposition")),
    version: versionHeader ? Number(versionHeader) : undefined,
    sourceRevision: res.headers.get("x-extension-source-revision") ?? undefined,
  };
}

/**
 * The project's extension HTTP allowlist: the merchant-tunable `allow` host patterns
 * the extension sandbox's `fetch` may reach, plus the operator `deny` ceiling. A host
 * is permitted iff it matches `allow` AND not `deny`. Patterns are bare hosts —
 * `api.foo.com` or leading-wildcard `*.foo.com` (no scheme, port, or path).
 *
 * `deny` is read-only over HTTP (the operator's veto, edited out-of-band); only
 * `allow` is writable, and only by full replacement (see {@link putAllowlist}).
 */
export interface AllowlistView {
  allow: string[];
  deny: string[];
}

/** GET the project's extension HTTP allowlist (`GET …/extension/allowlist`). */
export async function getAllowlist(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<AllowlistView> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/allowlist`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET extension/allowlist failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as AllowlistView;
}

/**
 * Replace the merchant `allow` patterns with `patterns` (`PUT …/extension/allowlist`).
 * The route takes a bare JSON array and REPLACES the whole allow list — the add/remove
 * commands read-modify-write around it. The Commerce Integration Layer validates and normalizes
 * (lowercases, de-dupes, rejects schemes/ports/paths/IPs/over-broad patterns) and
 * returns the stored list plus the config's new monotonic version. The `deny` ceiling
 * is untouched (it has no write route).
 */
export async function putAllowlist(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  patterns: string[],
): Promise<{ allow: string[]; version: number }> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/allowlist`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patterns),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT extension/allowlist failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as { allow: string[]; version: number };
}

/**
 * Inventory modes a merchant can configure for new carts. `ReserveOnCart` is omitted
 * until failed-reservation warnings are supported.
 */
export const CART_INVENTORY_MODES = ["None", "TrackOnly", "ReserveOnOrder"] as const;
export type CartInventoryMode = (typeof CART_INVENTORY_MODES)[number];

/** Tax modes a merchant can configure for new carts (platform `TaxMode`). */
export const CART_TAX_MODES = ["Platform", "External", "ExternalAmount", "Disabled"] as const;
export type CartTaxMode = (typeof CART_TAX_MODES)[number];

/** Tax calculation modes a merchant can configure for new carts (platform `TaxCalculationMode`). */
export const CART_TAX_CALCULATION_MODES = ["LineItemLevel", "UnitPriceLevel"] as const;
export type CartTaxCalculationMode = (typeof CART_TAX_CALCULATION_MODES)[number];

/**
 * Per-project defaults stamped onto every cart the Commerce Integration Layer creates
 * (`project.cart`). Absent fields let the platform apply its defaults (`None`, `Platform`,
 * `LineItemLevel`).
 */
export interface CartSettings {
  inventoryMode?: CartInventoryMode;
  taxMode?: CartTaxMode;
  taxCalculationMode?: CartTaxCalculationMode;
}

export const DEFAULT_CART_SETTINGS: Required<CartSettings> = {
  inventoryMode: "None",
  taxMode: "Platform",
  taxCalculationMode: "LineItemLevel",
};

/**
 * The merchant-tunable project settings (the `project` section of `…/settings`): the
 * display label, default language, currency and presentment country (all four required
 * by the Commerce Integration Layer), plus optional cart creation defaults.
 */
export interface ProjectSettings {
  label: string;
  language: string;
  currency: string;
  country: string;
  cart?: CartSettings;
}

/**
 * What the commercetools project can be presented in: BCP-47 language tags, ISO 3166-1
 * countries and ISO 4217 currencies. The Commerce Integration Layer reads it from the
 * project and reports it with the settings, so a caller can offer only values the platform
 * will accept for `language` / `currency` / `country`.
 */
export interface ProjectPresentment {
  languages: string[];
  countries: string[];
  currencies: string[];
}

/** Which Checkout mode an Application runs in; the storefront mounts the matching flow. */
export type CheckoutMode = "COMPLETE" | "PAYMENT_ONLY";

/**
 * One checkout routing rule: which Checkout Application to name for a shopper it
 * matches. `countries` (ISO 3166-1 alpha-2) and `stores` (store keys) are each
 * OR-matched; an absent list means "any" on that axis.
 */
export interface CheckoutRule {
  countries?: string[];
  stores?: string[];
  applicationKey: string;
  mode: CheckoutMode;
}

/*
 * shortcut: last write wins. The project-config routes (settings, checkout, schema/visibility)
 * replace the whole section, and the CLI's add/remove, hide/show and `set` commands read,
 * edit and PUT it back. Each GET returns a `version`, but no PUT sends it as a precondition
 * (no If-Match or similar is known to be supported), so a Merchant Center edit made between
 * the GET and the PUT is overwritten. If the server grows a version check, send the GET's
 * `version` from the PUT helpers below and surface the conflict.
 */
/** The project's commercetools Checkout configuration: an ORDERED rule list, first match wins. */
export interface CheckoutConfig {
  rules: CheckoutRule[];
}

/** The `project` section as read: the settings plus the checkout config, once configured. */
export type ProjectSection = ProjectSettings & { checkout?: CheckoutConfig };

/**
 * GET the project's settings (`GET …/settings`): the editable {@link ProjectSettings}
 * plus the operator-owned `platform.regionId` (read-only) and the project's
 * {@link ProjectPresentment}. The project section
 * can also carry a `checkout` config; that has its own route and is not modelled here.
 */
export async function getProjectSettings(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<{
  project: ProjectSection;
  platform: { regionId: string };
  presentment: ProjectPresentment;
  version: number;
}> {
  const url = `${projectUrl(baseUrl, projectKey)}/settings`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET settings failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as {
    project: ProjectSection;
    platform: { regionId: string };
    presentment: ProjectPresentment;
    version: number;
  };
}

/**
 * Replace the merchant-editable project settings (`PUT …/settings`). Takes the four
 * required fields plus optional `cart` defaults — omitting `cart` preserves stored cart
 * settings, passing `cart: {}` unsets them. Callers wanting a partial update
 * read-modify-write around it. Checkout rules are untouched (their own route).
 * Returns the stored section and the config's new version.
 */
export async function putProjectSettings(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  settings: ProjectSettings,
): Promise<{ project: ProjectSettings; version: number }> {
  const url = `${projectUrl(baseUrl, projectKey)}/settings`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT settings failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as { project: ProjectSettings; version: number };
}

/**
 * The project's checkout rules, or `undefined` when none are configured. They are read
 * with the project settings (`project.checkout`) but written on their own route.
 */
export async function getCheckoutConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<CheckoutConfig | undefined> {
  const { project } = await getProjectSettings(baseUrl, projectKey, authFetch);
  return project.checkout;
}

/**
 * Replace the project's checkout rules (`PUT …/checkout`). Its own route, so it never
 * clobbers the settings. Returns the stored config and the config's new version.
 */
export async function putCheckoutConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  checkout: CheckoutConfig,
): Promise<{ checkout: CheckoutConfig; version: number }> {
  const url = `${projectUrl(baseUrl, projectKey)}/checkout`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(checkout),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT checkout failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as { checkout: CheckoutConfig; version: number };
}

/**
 * A field named in the merchant's own commercetools vocabulary — never a generated
 * GraphQL name, which is allocated per build. `space` is `customField` (a custom Type's
 * field) or `attribute` (a product attribute); only the Commerce Integration Layer
 * interprets it.
 */
export interface SourceCoordinate {
  space: string;
  typeKey: string;
  fieldName: string;
}

/** Why a stored rule is not in force. */
export type VisibilityReason = "noSuchType" | "noSuchField" | "notInSchema";

/**
 * One row of `GET …/schema/visibility`: a field the merchant authored, whether a rule
 * hides it, and — when a stored rule does not take effect — why. `fieldType` is present
 * exactly when the field exists in commercetools. A rule exists for a row iff
 * `active || reason !== undefined`.
 */
export interface FieldVisibilityRow {
  coordinate: SourceCoordinate;
  fieldType?: string;
  active: boolean;
  reason?: VisibilityReason;
  notInSchemaReason?: string;
}

/** GET the project's field-visibility view: one annotated row per custom field and per stored rule. */
export async function getFieldVisibility(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<{ fields: FieldVisibilityRow[]; version: number }> {
  const url = `${projectUrl(baseUrl, projectKey)}/schema/visibility`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET schema/visibility failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as { fields: FieldVisibilityRow[]; version: number };
}

/**
 * Replace the hidden-field rule set (`PUT …/schema/visibility`, a bare array of source
 * coordinates). Only the structure is validated: a well-formed rule for a field that
 * does not exist yet is stored, which is how a field is hidden before it is created.
 * `publishPending` means the rules are saved but the published schema is behind them.
 */
export async function putFieldVisibility(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  hiddenFields: SourceCoordinate[],
): Promise<{ hiddenFields: SourceCoordinate[]; version: number; publishPending: boolean }> {
  const url = `${projectUrl(baseUrl, projectKey)}/schema/visibility`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(hiddenFields),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT schema/visibility failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as {
    hiddenFields: SourceCoordinate[];
    version: number;
    publishPending: boolean;
  };
}

/** The stored Custom Object value schema: nothing uploaded yet, or the newest upload. */
export type CustomObjectSchema =
  | { uploaded: false }
  | {
      uploaded: true;
      sdl: string;
      uploadedAt: string;
      uploadedBy: string | null;
      revisions: number;
      version: number;
    };

/** The answer of every Custom Object schema write. `publishPending`: stored, but the republish failed. */
export interface CustomObjectSchemaSaved {
  version: number;
  publishPending: boolean;
}

async function customObjectSchemaCall<T>(
  label: string,
  url: string,
  authFetch: AuthFetch,
  init?: RequestInit,
): Promise<T> {
  const res = await authFetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${label} failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as T;
}

/** GET the project's Custom Object value schema (`GET …/schema/custom-objects`). */
export async function getCustomObjectSchema(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<CustomObjectSchema> {
  return customObjectSchemaCall(
    "GET schema/custom-objects",
    `${projectUrl(baseUrl, projectKey)}/schema/custom-objects`,
    authFetch,
    { headers: { accept: "application/json" } },
  );
}

/**
 * Replace the whole value schema (`PUT …/schema/custom-objects`). `version` is the version the
 * caller read, or null when nothing is uploaded. A newer stored version answers 409.
 */
export async function putCustomObjectSchema(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  sdl: string,
  version: number | null,
): Promise<CustomObjectSchemaSaved> {
  return customObjectSchemaCall(
    "PUT schema/custom-objects",
    `${projectUrl(baseUrl, projectKey)}/schema/custom-objects`,
    authFetch,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sdl, version }),
    },
  );
}

/** Replace the types of one container with the ones built from its JSON Schema. */
export async function putCustomObjectContainer(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  container: string,
  schema: Record<string, unknown>,
): Promise<CustomObjectSchemaSaved> {
  return customObjectSchemaCall(
    "PUT schema/custom-objects/containers",
    `${projectUrl(baseUrl, projectKey)}/schema/custom-objects/containers/${encodeURIComponent(container)}`,
    authFetch,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schema }),
    },
  );
}

/** Take the types of one container out of the stored SDL. A container the SDL does not hold answers 404. */
export async function deleteCustomObjectContainer(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  container: string,
): Promise<CustomObjectSchemaSaved> {
  return customObjectSchemaCall(
    "DELETE schema/custom-objects/containers",
    `${projectUrl(baseUrl, projectKey)}/schema/custom-objects/containers/${encodeURIComponent(container)}`,
    authFetch,
    { method: "DELETE" },
  );
}

/** Which external-IdP token claim feeds each commercetools customer field. */
export interface IdpClaimMapping {
  externalId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
}

/**
 * The project's external OpenID Connect identity-provider configuration as read back
 * (`GET …/idp`). The client secret is write-only: only `hasClientSecret` is returned.
 */
export interface IdpConfig {
  issuer: string;
  tokenEndpoint: string;
  revocationEndpoint: string;
  jwksUri: string;
  authorizationEndpoint?: string;
  clientId: string;
  redirectUri: string;
  claims: IdpClaimMapping;
  matchStrategy: "externalId" | "email";
  hasClientSecret: boolean;
}

/**
 * The IdP configuration as written (`PUT …/idp`). An empty `clientSecret` keeps the
 * stored one; the first save must supply it.
 */
export interface IdpConfigInput extends Omit<IdpConfig, "hasClientSecret"> {
  clientSecret: string;
}

/** GET the project's IdP configuration (`GET …/idp`); `null` when none is configured (404). */
export async function getIdpConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<IdpConfig | null> {
  const url = `${projectUrl(baseUrl, projectKey)}/idp`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  // The route answers 404 with a JSON body when no IdP is configured. Any other 404 (an
  // HTML page from an edge that doesn't serve the route) is a failure, not "none".
  if (res.status === 404 && (res.headers.get("content-type") ?? "").includes("application/json")) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`GET idp failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as IdpConfig;
}

/**
 * Replace the project's IdP configuration (`PUT …/idp`). The Commerce Integration Layer
 * validates it, seals the client secret at rest and echoes back the redacted config.
 */
export async function putIdpConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  config: IdpConfigInput,
): Promise<IdpConfig> {
  const url = `${projectUrl(baseUrl, projectKey)}/idp`;
  const res = await authFetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PUT idp failed (${res.status}): ${text}`);
  }
  return JSON.parse(text) as IdpConfig;
}

/** Remove the project's IdP configuration (`DELETE …/idp`, 204). IdP login stops working. */
export async function deleteIdpConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<void> {
  const url = `${projectUrl(baseUrl, projectKey)}/idp`;
  const res = await authFetch(url, { method: "DELETE" });
  if (!res.ok) {
    throw new Error(`DELETE idp failed (${res.status}): ${await res.text()}`);
  }
}

/**
 * GET/PATCH `…/extension/config` return `{ entries, maskExtensionGraphQLErrors }`,
 * not a bare array. The typed `maskExtensionGraphQLErrors` flag sits beside the
 * free-form entries (the operator console owns it); this client only unwraps
 * `entries` for the config commands. Fail loudly if the body isn't that object —
 * treating it as an array is how `config list` died with `entries is not iterable`.
 */
function unwrapConfigEntries(text: string, verb: "GET" | "PATCH"): ConfigEntry[] {
  const body: unknown = JSON.parse(text);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error(
      `${verb} extension/config returned an unexpected body (expected { entries, maskExtensionGraphQLErrors })`,
    );
  }
  const entries = (body as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) {
    throw new Error(
      `${verb} extension/config returned an unexpected body (expected { entries, maskExtensionGraphQLErrors })`,
    );
  }
  return entries as ConfigEntry[];
}

/** List the project's extension config entries, secret values redacted (`GET …/extension/config`). */
export async function listConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
): Promise<ConfigEntry[]> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/config`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GET extension/config failed (${res.status}): ${text}`);
  }
  return unwrapConfigEntries(text, "GET");
}

/**
 * Upsert/delete config entries and return the resulting (redacted) list
 * (`PATCH …/extension/config`). An entry with `value: null` deletes that key. PATCH
 * (not PUT) so a single set/unset touches one key without clobbering the rest.
 * The body is `{ entries }`, not a bare array — the route also accepts
 * `maskExtensionGraphQLErrors`, which this client does not set.
 */
export async function patchConfig(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  entries: Array<{ key: string; value: string | null; secret?: boolean }>,
): Promise<ConfigEntry[]> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/config`;
  const res = await authFetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`PATCH extension/config failed (${res.status}): ${text}`);
  }
  return unwrapConfigEntries(text, "PATCH");
}

/** The deployed connector's verdict, as the Commerce Integration Layer's invoke proxy returns it. */
export interface DeployedInvokeResponse {
  /** The connector's own HTTP status: 200 (approve/modify), 400 (block), 401/5xx (fault). */
  status: number;
  /** The connector's response body ({}, { actions }, { errors }, …) — the API-Extension result. */
  result: unknown;
}

/**
 * Fire ONE commercetools API-Extension callback at the project's DEPLOYED extension
 * and return the connector's verdict (`POST …/extension/api-extensions/invoke`).
 *
 * The Commerce Integration Layer is the signing proxy: only it can mint the shared-secret
 * bearer the connector's `/api-extensions` endpoint requires (derived from the
 * project's stored client secret), so the CLI hands it the payload and the integration
 * layer resolves the deployed connector URL, signs, forwards, and returns the result.
 * Nothing is persisted to commercetools — it is the callback in isolation.
 *
 * A connector that ANSWERS — including a 400 block — comes back inside the
 * `{ status, result }` envelope (a block is a verdict, not a failure). This throws
 * only when the deployed extension could not be REACHED (no deployment, no service
 * URL yet, timeout) or the request was rejected (not enrolled, unauthorized).
 */
export async function invokeDeployedApiExtension(
  baseUrl: string,
  projectKey: string,
  authFetch: AuthFetch,
  input: { action: string; resource: { typeId: string } },
): Promise<DeployedInvokeResponse> {
  const url = `${projectUrl(baseUrl, projectKey)}/extension/api-extensions/invoke`;
  const res = await authFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      // An OAuth failure (401/403) carries the code in `error` and the readable text in `error_description`.
      const parsed = JSON.parse(text) as { error?: string; error_description?: string };
      detail = parsed.error_description ?? parsed.error ?? detail;
    } catch {
      // Non-JSON body — surface it raw.
    }
    throw new Error(`could not invoke the deployed extension (${res.status}): ${detail}`);
  }
  return JSON.parse(text) as DeployedInvokeResponse;
}
