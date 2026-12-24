import { Args, Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import {
  coordinateKey,
  logCoordinates,
  parseTargets,
  PUBLISH_PENDING,
  reasonText,
  reportRepublish,
  ruleModeOf,
  SPACES,
  storedRules,
} from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, putFieldVisibility } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class FieldVisibilityShow extends IntegrationLayerCommand {
  static override description =
    "Make hidden fields of one type selectable from the public API again (removes their hide rule)";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility show --type-key internal-ops costPrice",
    "<%= config.bin %> integration-layer field-visibility show --type-key internal-ops costPrice --force",
  ];

  static override strict = false;

  static override flags = {
    "type-key": Flags.string({ description: "key of the custom Type (or Product Type) the fields belong to", required: true }),
    space: Flags.string({
      description: "customField for a custom Type's field, attribute for a product attribute",
      options: [...SPACES],
      default: "customField",
    }),
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  static override args = {
    field: Args.string({ description: "name of a field to show", required: true }),
  };

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(FieldVisibilityShow);
    let names: string[], typeKey: string;
    try {
      ({ names, typeKey } = parseTargets(argv as string[], flags["type-key"]));
    } catch (e) {
      this.error((e as Error).message);
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const { fields } = await getFieldVisibility(baseUrl, projectKey, authFetch);
    const rules = storedRules(fields);
    const byKey = new Map(rules.map((c) => [coordinateKey(c), c]));
    const rowsByKey = new Map(fields.map((r) => [coordinateKey(r.coordinate), r]));

    const targets = new Set<string>();
    for (const fieldName of names) {
      const key = coordinateKey({ space: flags.space, typeKey, fieldName });
      const existing = byKey.get(key);
      if (existing && ruleModeOf(existing) === "writable") {
        const row = rowsByKey.get(key);
        if (row?.active) {
          this.log(
            `'${fieldName}' is already visible (writable); use 'field-visibility read-only' to revoke write access.`,
          );
        } else {
          const detail = row?.reason ? ` (${reasonText(row.reason, "writable")})` : "";
          this.log(
            `'${fieldName}' is not hidden — it has an inactive writable rule${detail}; use 'field-visibility read-only' to remove it.`,
          );
        }
        continue;
      }
      targets.add(key);
    }
    const removing = rules.filter((c) => targets.has(coordinateKey(c)) && ruleModeOf(c) === "hidden");
    if (removing.length === 0) {
      this.log(`Nothing to show — none of those fields is hidden in '${projectKey}'.`);
      return;
    }
    const removingKeys = new Set(removing.map(coordinateKey));
    const remaining = rules.filter((c) => !removingKeys.has(coordinateKey(c)));

    const confirmed = await confirm({
      question: `Make ${removing.length} field(s) publicly selectable in '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
      preview: () => {
        this.log(`Project '${projectKey}' — these fields become selectable from the public API:`);
        logCoordinates(removing, (line) => this.log(line));
        this.log("");
      },
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    const saved = await putFieldVisibility(baseUrl, projectKey, authFetch, remaining);
    this.log(`✓ showed ${removing.length} field(s) for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
