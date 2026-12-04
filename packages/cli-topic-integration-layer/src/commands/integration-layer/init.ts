import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Args, Command, Flags } from "@oclif/core";

// `init` scaffolds a MONOREPO you own and grow — a pnpm workspace whose members are
// individual extensions (`extensions/*`), seeded with one buildable hello-world
// extension that extends `Query` and a colocated Vitest test that exercises its
// resolver. The build/validate/push flow itself lives in this published CLI plugin,
// not in the scaffold, so an extension package stays tiny (just `src/extension.ts` +
// its `*.test.ts` + a thin package.json/tsconfig). Everything is vendored inline —
// no network fetch — and kept dependency-light so the extension commands work on it
// out of the box. The `basic` template is the only one today.

/** Derive a valid npm package name from the scaffold directory (fallback: a generic one). */
function projectNameFor(dir: string): string {
  const sanitized = basename(resolve(dir))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized || "integration-layer-extensions";
}

/** The monorepo file set, parameterized by the root package name. */
function templateFiles(projectName: string): Record<string, string> {
  return {
    "package.json": `{
  "name": ${JSON.stringify(projectName)},
  "private": true,
  "type": "module",
  "packageManager": "pnpm@11.17.0",
  "engines": {
    "node": "22.x || 24.x"
  },
  "scripts": {
    "build": "commercetools integration-layer extension build --all",
    "typecheck": "pnpm -r typecheck",
    "lint": "eslint .",
    "test": "pnpm -r test",
    "dev": "commercetools integration-layer extension serve --all",
    "validate": "commercetools integration-layer extension validate --all",
    "push": "commercetools integration-layer extension push --all"
  },
  "devDependencies": {
    "eslint": "^10.8.0",
    "typescript": "~6.0.3",
    "typescript-eslint": "^8.65.0"
  }
}
`,
    "pnpm-workspace.yaml": `packages:
  # Each extension is a workspace member (edit its src/extension.ts). A project deploys
  # ONE bundle, so the root \`pnpm build\` / \`validate\` / \`push\` scripts MERGE every
  # extension here into that single combined bundle — never one per package.
  - 'extensions/*'

# Refuse dependency versions published less than 24h ago. Minutes; 1440 = 24h.
minimumReleaseAge: 1440
`,
    "tsconfig.base.json": `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true
  }
}
`,
    "eslint.config.js": `import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    // Allow \`_\`-prefixed unused args (resolver signatures often ignore arguments).
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
);
`,
    ".gitignore": `node_modules/
dist/
.env
`,
    ".env.example": `# The authenticated commands (validate/push/status/delete, schema, config) reuse the
# token from \`commercetools auth login\` (as a manage_project client) — no credentials
# go here. Optionally override the integration-layer edge URL. Copy to .env.
INTEGRATION_LAYER_URL=
`,
    "README.md": `# ${projectName}

A monorepo of commercetools Commerce Integration Layer extensions, scaffolded by
\`commercetools integration-layer init\`. Each extension is a workspace member under
\`extensions/\`; the starter one (\`extensions/hello-world\`) adds a \`hello\` field to
\`Query\`.

**One project, one bundle.** A Project deploys a single federation subgraph, so the
root scripts **merge** everything under \`extensions/\` into one artifact — never one per
package. Split your code into as many \`extensions/*\` packages as makes sense to author;
they always ship as one.

## Setup (once)

\`\`\`sh
# The scripts below run through the commercetools CLI's integration-layer topic.
pnpm add -g @commercetools/cli
commercetools plugins install @commercetools/cli-topic-integration-layer

# Log in once — mints the manage_project token the authenticated commands reuse
commercetools auth login --project-key <your-project-key>

pnpm install
\`\`\`

## Day to day

\`\`\`sh
# From the repo root — these operate on the ONE combined bundle:
pnpm dev        # serve the merged subgraph behind a local federated gateway with the
                # Commerce Integration Layer, at http://localhost:4000/graphql. Needs a login.
pnpm test       # run every extension's unit tests (Vitest) — no login, no network
pnpm validate   # compose the combined bundle against your live schema (no upload)
pnpm push       # validate + upload it (replacing the Project's current bundle)

# …or iterate on one extension in isolation (standalone subgraph, no login needed):
pnpm --filter @extensions/hello-world dev
pnpm --filter @extensions/hello-world test
\`\`\`

Resolvers, hooks, and API-extension handlers are plain functions, so you unit-test them
by calling them directly — see \`extensions/hello-world/src/extension.test.ts\` for the
pattern (a minimal fake for the host context, no gateway required).

With \`pnpm dev\` running, \`/graphql\` is the gateway, \`/_extension\` the raw combined
subgraph, and \`/composed\` the browsable merged schema.

To add an extension, copy \`extensions/hello-world\`, rename it in its \`package.json\`,
and edit its \`src/extension.ts\` (and the colocated \`src/extension.test.ts\`) — the root
scripts discover it automatically. Two extensions can each add fields to \`Query\`; they
only clash if they declare the *same* field.

Optionally copy \`.env.example\` to \`.env\` to override the Commerce Integration Layer edge URL.

## Documentation

- [Commerce Integration Layer documentation](https://docs.commercetools.com/commerce-integration-layer) —
  the authoring model: federation concepts, schema patterns, the entity catalog, the
  sandbox, configuration, and publishing.
- [Extension authoring details](https://github.com/commercetools/commerce-integration-layer-extensions/blob/main/docs/authoring.md)
  and the [CLI reference](https://github.com/commercetools/commerce-integration-layer-extensions/blob/main/docs/cli.md),
  alongside ready-to-edit templates for each pattern.
`,
    "extensions/hello-world/package.json": `{
  "name": "@extensions/hello-world",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "commercetools integration-layer extension build",
    "dev": "commercetools integration-layer extension serve",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "devDependencies": {
    "@types/node": "^22.20.1",
    "typescript": "~6.0.3",
    "vitest": "^4.1.8"
  }
}
`,
    "extensions/hello-world/tsconfig.json": `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist"]
}
`,
    "extensions/hello-world/src/extension.ts": `/**
 * A hello-world integration-layer extension — the PURELY ADDITIVE pattern: it adds a
 * brand-new root field (\`Query.hello\`) and shares nothing with the Commerce Integration Layer,
 * so the two \`Query\` types merge with no change to it and composition is trivial.
 *
 * An extension exports \`typeDefs\` (a federation-v2 SDL string) + \`resolvers\` and runs
 * in a restricted runtime. Edit this file, then from the repo ROOT run \`pnpm validate\` /
 * \`pnpm push\` — every extension is merged into the one bundle the project deploys (the
 * target project comes from your \`commercetools auth login\`). Iterate on just this one
 * with \`pnpm --filter @extensions/hello-world dev\`.
 */

export const typeDefs = \`
  extend schema @link(url: "https://specs.apollo.dev/federation/v2.3")

  type Query {
    "A friendly greeting contributed by this extension."
    hello(name: String): String!
  }
\`;

/**
 * The per-call capability context the restricted runtime hands each resolver.
 * \`now()\` is the current epoch millis (a convenience — \`Date.now()\` works too);
 * \`config\` is this extension's merchant-supplied \`{ key: value }\` map, with secret
 * values decrypted host-side (e.g. \`ctx.config.API_KEY\`). Set values with
 * \`commercetools integration-layer config set <KEY> <VALUE>\`.
 */
interface ExtensionContext {
  now(): number;
  config: Readonly<Record<string, string>>;
  // The shopper's session. Absent on hooks, API Extensions, and requests without a
  // verified session. Only a \`businessUnit\` scope can restrict access.
  session?: SessionContext;
}

type Presentment = {
  readonly locale: string;
  readonly currency: string;
  readonly country: string;
};
type StoreScope =
  | { readonly kind: "none" }
  | { readonly kind: "store"; readonly storeKey: string };
// Only a signed-in customer can have a Business Unit scope.
type SessionContext =
  | {
      readonly shopper: { readonly kind: "anonymous" };
      readonly scope: StoreScope;
      readonly presentment: Presentment | null;
    }
  | {
      readonly shopper: { readonly kind: "customer" };
      readonly scope:
        | StoreScope
        | {
            readonly kind: "businessUnit";
            readonly businessUnitKey: string;
            readonly storeKey: string;
          };
      readonly presentment: Presentment | null;
    };

export const resolvers = {
  Query: {
    // A resolver receives (parent, args, context): \`_parent\` is the object the field
    // hangs off (nothing here — this is a root field), \`args\` are the field arguments
    // from the query, and \`ctx\` exposes the restricted runtime's host capabilities.
    hello: (_parent: unknown, { name }: { name?: string }, ctx: ExtensionContext) => {
      const greeting = ctx.config.GREETING ?? "Hello";
      return \`\${greeting}, \${name ?? "world"}, from your integration-layer extension!\`;
    },
  },
};
`,
    "extensions/hello-world/src/extension.test.ts": `/**
 * A resolver is a plain function, so you test it by calling it directly — no gateway,
 * no network, no login. \`pnpm test\` runs this (Vitest) both here and, from the repo
 * root, across every extension. Copy this file alongside your own \`extension.ts\` and
 * assert what your resolvers/hooks/API-extension handlers return.
 *
 * The restricted runtime hands each resolver a context (\`now()\` + the project's
 * \`config\` map). Tests stand in a minimal fake for it — see \`ctx\` below.
 */

import { describe, expect, it } from "vitest";
import { resolvers } from "./extension.js";

// A minimal stand-in for the host-provided ExtensionContext. Pass a \`config\` to
// exercise merchant-supplied settings (e.g. \`GREETING\`).
const ctx = (config: Record<string, string> = {}) => ({ now: () => Date.now(), config });

describe("hello-world extension", () => {
  it("greets the world by default", () => {
    expect(resolvers.Query.hello({}, {}, ctx())).toBe(
      "Hello, world, from your integration-layer extension!",
    );
  });

  it("greets a named visitor", () => {
    expect(resolvers.Query.hello({}, { name: "Ada" }, ctx())).toBe(
      "Hello, Ada, from your integration-layer extension!",
    );
  });

  it("honours the GREETING config override set per project", () => {
    expect(resolvers.Query.hello({}, { name: "Ada" }, ctx({ GREETING: "Hi" }))).toBe(
      "Hi, Ada, from your integration-layer extension!",
    );
  });
});
`,
  };
}

export default class Init extends Command {
  static override description =
    "Scaffold an integration-layer extensions monorepo (a pnpm workspace with one hello-world extension)";

  static override examples = [
    "<%= config.bin %> integration-layer init",
    "<%= config.bin %> integration-layer init my-extensions",
    "<%= config.bin %> integration-layer init my-extensions --template basic",
  ];

  static override args = {
    directory: Args.string({
      description: "directory to scaffold the monorepo into (defaults to the current directory)",
      default: ".",
    }),
  };

  static override flags = {
    template: Flags.string({
      description: "the template to use",
      options: ["basic"],
      default: "basic",
    }),
    force: Flags.boolean({
      char: "f",
      description: "scaffold into a non-empty directory",
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Init);
    const dir = args.directory;

    const existing = await readdir(dir).catch(() => [] as string[]);
    if (existing.length > 0 && !flags.force) {
      const what = dir === "." ? "The current directory" : `Directory '${dir}'`;
      this.error(`${what} is not empty. Pass --force to scaffold into it anyway.`);
    }

    const files = templateFiles(projectNameFor(dir));
    for (const [relPath, contents] of Object.entries(files)) {
      const target = join(dir, relPath);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, contents, "utf8");
    }

    const location = dir === "." ? "the current directory" : dir;
    this.log(`✓ scaffolded a '${flags.template}' extensions monorepo in ${location}`);
    this.log("Next steps:");
    if (dir !== ".") this.log(`  cd ${dir}`);
    this.log("  pnpm install");
    this.log("  pnpm test  # run the hello-world extension's unit tests");
    this.log("  pnpm dev   # run the hello-world extension locally");
  }
}
