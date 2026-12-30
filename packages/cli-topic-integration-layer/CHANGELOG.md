# @commercetools/cli-topic-integration-layer

## 1.6.0

### Minor Changes

- 16c53c7: Support opt-in writable custom fields (`mode: "writable"`) in `integration-layer field-visibility`:

  - Add `field-visibility allow-write` and `field-visibility read-only` to opt custom fields into shopper writes and revoke write access.
  - Add `--writable` to `field-visibility list`, distinguish `hidden`, `visible`, and `writable` rows, and report non-writable `notInSchema` rules accurately.
  - Update `field-visibility hide`, `show`, and `set --file` to preserve and validate `mode` (replacing writable rules on `hide`, leaving writable rules intact on `show`, and rejecting writable attributes or conflicting duplicate rules in `set`).

## 1.5.0

### Minor Changes

- b7e27c8: Add `--inventory-mode`, `--tax-mode`, and `--tax-calculation-mode` flags to `integration-layer project-settings set` (GET-merge-PUT, omitting platform defaults) and display cart defaults in `integration-layer project-settings get`.
- 8966257: `extension push --force` sends `x-extension-allow-breaking-changes: true` on `PUT /extension/bundle`, so forced pushes carry the breaking-change authorization required by the server-side publish gate.

## 1.4.0

### Minor Changes

- 9a530e4: `extension serve` fakes `ctx.session` from `EXTENSION_SESSION_*` (shopper, Store, Business Unit, presentment), hot-reloaded from `.env` like `EXTENSION_CONFIG_*`. It refuses a combination the platform never sends. The plugin exports the `SessionContext` type, and the `init` scaffold's `ExtensionContext` declares `session?`.
- ccd011b: `extension push`, `validate` and `status` say when the Experience API isn't activated, so nothing loads the bundle yet. `push` then stores the bundle without waiting for it to load. `status` shows the runtime and no longer reports a pending version as served. With a Commerce Integration Layer that can't report its runtime yet, they show a hint instead.
- 5159a29: `schema fetch --public` prints the Project's public API schema, the schema a shopper can query, with no hidden fields.

### Patch Changes

- d43c53c: `extension build --all` produces a bundle that the extension can load. Before, the combined bundle carried the federation `_service` field, and loading failed with "Field "Query.\_service" can only be defined once". `extension validate` now also refuses such a bundle.
- 8506716: `extension serve --gateway` and `--all` reach the Commerce Integration Layer's core subgraph through the Extensions edge (`/<project>/main/subgraph/graphql`), authenticated with your login. `--integration-layer-url` now redirects these calls too. Session minting stays on the Identity API host.
- bdc3f23: `extension validate` and `extension push` refuse a bundle whose `typeDefs` declare `Query._extensionBundle`. The platform provides that field, so such a bundle passed locally and then failed to load after the push.

## 1.3.1

### Patch Changes

- 69894ee: `init` now scaffolds a README that installs `@commercetools/cli` (no `@dev`) and links to the public Commerce Integration Layer docs.

## 1.3.0

### Minor Changes

- 7531c9d: Configure a project's Commerce Integration Layer from the CLI — everything an operator can set per project in the Merchant Center, without a browser. Four new commands, each with `get`/`list` to read the current state:

  - `integration-layer project-settings get|set` — the project's label, default language, currency and country. `set` changes only the flags you pass, and checks language, currency and country against what the project presents (reported by the Commerce Integration Layer), storing the project's own spelling.
  - `integration-layer idp-login get|set|delete` — the external OpenID Connect identity provider shoppers sign in with. `set` changes only the flags you pass, takes the client secret from `IDP_CLIENT_SECRET`, and checks that the token, revocation and JWKS endpoints are absolute http(s) URLs.
  - `integration-layer checkout-rules get|add|remove|set` — the ordered rules that pick the Checkout Application per country and store. `set` replaces the list from a JSON file (or stdin), so the rules can live in version control.
  - `integration-layer field-visibility list|hide|show|set` — which custom fields and product attributes are hidden from the public API, named by your own type key and field name. Every save republishes the schema; if that fails the command exits with code 2.

  Commands that replace or remove configuration ask for confirmation, and refuse to run without a terminal unless `--force` is given.

## 1.2.0

### Minor Changes

- fed26d2: `integration-layer extension status` now prints the newest stored bundle's lifecycle `state`, the failure `reason` when it failed to load, and the revision actually being served. The served line says whether it is the newest stored version, an older one because the newest failed to load, or nothing. A deployment that does not report state prints `unknown` rather than a failure.

### Patch Changes

- b87c3fa: Ship an `npm-shrinkwrap.json` with the published plugin so `commercetools plugins install` installs a pinned dependency tree. Previously npm resolved every transitive range at install time, so a partly published upstream release (for example `@graphql-tools/*` on 2026-10-12, where dependents were live before their dependencies) failed the install with `ETARGET`, even for an already-published plugin version. The shrinkwrap is generated at publish time from releases at least 24 hours old.

## 1.1.0

### Minor Changes

- eebb1d0: Send the `main` instance segment in every Commerce Integration Layer URL. Requests to the Extensions edge, the Experience API and the Identity API now go to `/<project>/main/…` instead of `/<project>/…`.

## 1.0.0

### Major Changes

- 9610344: Remove the `explore` / `extension serve` edge-URL override flags and their environment variables.

  `--graphql-url` / `IL_GRAPHQL_URL` and `--auth-url` / `IL_AUTH_URL` are gone. The Experience (router) and Identity edges are always derived from the logged-in project Region, so the overrides were unnecessary; the command now fails loudly if the Region is missing rather than accepting a URL. The Extensions edge keeps its `--integration-layer-url` / `INTEGRATION_LAYER_URL` override (a Connect configuration key).

- b6f8ecf: Remove `extension delete`. A published extension is replaced by pushing a new bundle. Dropping one means removing the Commerce Integration Layer from the project.

### Patch Changes

- 1849cff: `extension build --all` and `extension serve` build subgraphs with the module list `@apollo/subgraph` 2.15 requires. The plugin now depends on the current Apollo composition, gateway, subgraph, and envelop releases.
- 3361d5f: Rename the two Commerce Integration Layer APIs in help and error text: the shopper-facing GraphQL edge is now the **Experience API** and the identity/session edge is the **Identity API**. This updates the `explore` and `extension serve` flag descriptions and the "could not resolve …" error messages only — flag and environment-variable names are unchanged in this release.

## 0.11.0

### Minor Changes

- 9774bbe: `integration-layer explore`: add `--business-unit` / `--store` to scope a B2B session, and `--session-token` to supply an already-minted bearer.

  A minted session has no business unit selected, so B2B operations failed. Passing `--business-unit <key> --store <key>` now performs the second storefront step (`PUT /session/business-unit`), which reissues the bearer the explorer proxies with. Both keys are required and the store must belong to the business unit. Selection needs a signed-in customer, so pair it with `--as` (or a `--session-token` that is already a customer session). `--session-token` (also `IL_SESSION_TOKEN`) lets you skip the login and hand the explorer an existing bearer directly.

- 265d78e: `integration-layer extension`: add `pull` to download the stored bundle, and let `push` upload a pre-built `.cjs` directly.

  `extension pull` downloads the project's served bundle (`GET /extension/bundle`) to a file — defaulting to the stored filename under `./dist`, overridable with `--out` — and reports the version and source revision it fetched. It refuses to overwrite an existing file unless `--force` is given. Previously only the bundle's metadata was reachable (via `extension status`), never the code.

  `extension push` now takes an optional path argument, auto-detected by extension: `push ./dist/extension.cjs` uploads that pre-built bundle as-is (skipping the esbuild step), while `push ./src/extension.ts` (or any non-`.cjs` path) builds from source as before. A pre-built bundle is still validated — its shape/SDL coherence locally and composition/breaking-changes remotely — before it is stored; `--force` still overrides the remote check. Passing a path together with `--all` is rejected.

## 0.10.1

### Patch Changes

- 54d0d8f: Fix `config list` / `get` / `set` / `unset` against the current Commerce Integration Layer. `GET`/`PATCH …/extension/config` now return `{ entries, maskExtensionGraphQLErrors }` (and PATCH takes that object, not a bare array); the client unwraps `entries` instead of treating the envelope as the list, which was `TypeError: entries is not iterable` / `.find is not a function`.

## 0.10.0

### Minor Changes

- 0bf5032: Allow extensions to `import` the Node `http`/`https` modules. They resolve to a gated shim (`request`/`get` over the same allowlist-gated `fetch`), never Node's real modules — so a plain-`https` SDK now builds, validates, and runs, with no raw socket and the same per-Project allowlist/SSRF guarantees as `fetch`.

  `build.ts` leaves `http`/`https`/`node:http`/`node:https` external instead of failing the bundle with "Could not resolve"; `staticAnalysis.ts` allows those four ids while still rejecting every other Node built-in; and the local `serve`/`loadBundle` path resolves them to the shim so local dev matches the deployed sandbox. An `http`/`https` `Agent` is accepted but inert (pooling/TLS options ignored, one-time warning).

## 0.9.0

### Minor Changes

- a465eca: Add `extension invoke-api-extension --deployed`: fire the API-Extension callback at the project's DEPLOYED extension (the LIVE code commercetools calls on a write) through the Commerce Integration Layer, instead of running the local bundle in-process. Only the integration layer can sign the connector's `/api-extensions` callback (the shared secret is derived from the project's stored client secret and never leaves the server), so `--deployed` posts the payload to a new IL signing-proxy route and prints the connector's verdict; **nothing is persisted** to commercetools. It requires a `commercetools auth login`, uses the deployed code + the project's stored config, and returns the connector's single merged verdict — so it can't be combined with the local-bundle flags (`--all`, `--extensions-dir`, `--entry`, `--out`, `--config`, `--key`). Local (default) invocation is unchanged.

  Requires the companion Commerce Integration Layer route (`POST /:projectKey/extension/api-extensions/invoke`).

- c04939e: Add `extension serve-api-extension` for local end-to-end debugging of commercetools API Extensions. It serves the bundle's `apiExtensions` handlers over HTTP (in plain Node, so breakpoints work) and dynamically registers a commercetools API Extension pointing at a tunnel you supply with `--public-url`, so a real cart/order write in the Project calls the code on your machine. Editing the source hot-reloads the handlers and re-registers on a changed trigger.

  The command is deliberately conservative: before registering it **refuses** if an existing Extension already triggers on the same resource + action it would register (a collision, which commercetools rejects anyway) — unrelated Extensions are left untouched. It owns everything it creates under the `il-localdev-` key prefix and deletes those on exit; `--cleanup` sweeps leftovers from a crashed run. Point it at a dedicated dev/sandbox Project.

  Like `serve`/`build`/`push`, it supports `--all`: in a monorepo of `extensions/*` packages it builds, watches, and serves the one combined bundle a Project deploys (every package's `apiExtensions` concatenated) and registers the whole set, re-merging on any package's edit. Each API-Extension `key` must be unique across packages.

## 0.8.0

### Minor Changes

- 9fa0fef: `init` now scaffolds a colocated Vitest test for the starter extension (`extensions/hello-world/src/extension.test.ts`) that calls the resolver directly against a minimal fake context. The generated `hello-world` package gains a `test` script (`vitest run`) plus `vitest` as a dev dependency, and the root gains a `pnpm test` script that fans the suites out across every extension (`pnpm -r test`). The README and CLI docs document the pattern so a copied extension stays testable out of the box.

## 0.7.0

### Minor Changes

- 9f43362: Make `--entry` consistent across `--all`. `build`, `validate`, and `push` now honour `--entry` in `--all` mode, applying it as the per-package source segment under each `./extensions/*` (the default still collapses to `src/extension.ts`, so `--entry src/main.ts` discovers and builds every package from its own `src/main.ts`). `extension serve` gains the same `--entry` flag, honoured in both standalone and `--all` mode. `--out` was already the single combined-artifact path under `--all` and is unchanged.
- f87e610: Generalise `extension invoke-api-extension` beyond cart callbacks: `--input` (required) supplies a full commercetools `ExtensionInput`; `--key` (repeatable) restricts invocation to named handlers; `--all`/`--extensions-dir` invoke the merged bundle. Add `extension create-api-extension-input`, which derives supported resource types and enum values from `@commercetools/platform-sdk` and scaffolds realistic `{ action, resource }` JSON for local handler testing.
- 2bec63f: Load a project `.env` (or `--env-file <path>`) before commands run, so `INTEGRATION_LAYER_URL` and local `EXTENSION_CONFIG_*` values work without exporting them in the shell (a variable already set in the environment still wins). `extension serve` additionally **hot-reloads** that file — editing an `EXTENSION_CONFIG_*` value updates `ctx.config` for the next request with no restart — and `extension invoke-api-extension` reads the same `EXTENSION_CONFIG_*` (env / `.env` / `--env-file`) for its `ctx.config`, with `--config` overriding a given key.
- c2feacc: Rename `extension invoke` to `extension invoke-api-extension`. The command only ever fired a sample cart callback at a bundle's `apiExtensions` handlers (never the GraphQL half), so the old name didn't say what it invoked. Behaviour and flags are unchanged; update any script or CI step that called `extension invoke`.

### Patch Changes

- 54eda06: Refresh the `manage_project` bearer automatically instead of failing once it expires. Commands now authenticate like any other topic — a `prerun` hook fills this copy's security context from `~/.commercetools/credentials`, and every call goes through a `CtpAuthFetchFactory` fetch that injects the token and transparently refreshes/retries it. This removes the bespoke on-disk token reading and fixes `GET extension/bundle/meta failed (401): Bearer token is inactive or unknown` after a login goes stale.

## 0.6.0

### Minor Changes

- 49ec8c4: `extension serve` gates resolver `fetch` with the project's HTTP allowlist when logged in and the Commerce Integration Layer is reachable. Without login or when offline, fetch is unrestricted locally (stderr warning).

## 0.5.1

### Patch Changes

- 79173d3: `extension validate` and `extension push` no longer reject a bundle whose only
  contribution is a capability the runtime dispatches directly rather than through the
  schema. Such a bundle adds nothing to the SDL, so it was failing the "must export
  `typeDefs` and/or `apiExtensions`" shape check even though it is complete and
  deployable. A bundle that contributes nothing at all is still rejected.

## 0.5.0

### Minor Changes

- 21d3372: Add `integration-layer allowlist` commands to view and manage the extension HTTP allowlist — the hosts the extension sandbox's `fetch` may reach. `list` shows the merchant `allow` patterns plus the operator `deny` ceiling; `add`/`remove` amend the allow list, and `set` replaces it wholesale (requiring at least one host). `set` and `remove` show the current and proposed allow lists and ask for confirmation (`--force` skips). Backed by the Commerce Integration Layer's `GET`/`PUT /<project>/extension/allowlist` routes under the `manage_project` login.
- 409f182: Remove the placeholder `integration-layer hello` command; it only printed a hello-world message and served no real purpose.

### Patch Changes

- 60b6110: Documentation only. The package README is now a self-contained npm card that lists every command (including `serve`, `invoke`, `explore`, `--all` and `--version`) and links to the new CLI reference and authoring guide, replacing a stale link to a file that doesn't exist and instructions for `pnpm ilc:*` scripts from another repo. The README `integration-layer init` scaffolds is trimmed to project-specific setup and points at the Commerce Integration Layer documentation instead of restating it.

## 0.4.0

### Minor Changes

- ac39dfb: `commercetools integration-layer --version` (`-v`) now prints the installed plugin version; running the topic with no flag still shows its help.

## 0.3.1

### Patch Changes

- bc63353: Fix "not logged in" when the topic is installed via `oclif plugins install`. The
  topic now reads the logged-in principal from `~/.commercetools/credentials` via its
  own `FileBasedAuthenticationRepository` instead of the auth plugin's in-memory
  security context, so it no longer matters that an out-of-tree plugin install loads a
  second, empty copy of `@commercetools/cli-plugin-auth`. That package moves from a peer
  to a regular dependency accordingly.

## 0.3.0

### Minor Changes

- b261d5c: `integration-layer init` now defaults to the current directory when the target is empty, so you can scaffold an extension in place without passing a path.

### Patch Changes

- b261d5c: Fix `integration-layer extension serve --gateway`/`--all` so it reaches `/session` and the core GraphQL on the identity edge.
