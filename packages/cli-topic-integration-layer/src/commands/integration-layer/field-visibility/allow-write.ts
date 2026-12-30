import { Args, Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import {
  assertWithinLimits,
  coordinateKey,
  logCoordinates,
  parseTargets,
  PUBLISH_PENDING,
  reasonText,
  reportRepublish,
  ruleModeOf,
  storedRules,
} from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, putFieldVisibility, type SourceCoordinate } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class FieldVisibilityAllowWrite extends IntegrationLayerCommand {
  static override description =
    "Allow shoppers to write custom fields of one type through the public API (opt-in writable rule)";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility allow-write --type-key order-notes deliveryNote",
    "<%= config.bin %> integration-layer field-visibility allow-write --type-key order-notes deliveryNote giftMessage --force",
  ];

  // Variadic: several fields of the same custom Type.
  static override strict = false;

  static override flags = {
    "type-key": Flags.string({ description: "key of the custom Type the fields belong to", required: true }),
    "allow-inactive": Flags.boolean({
      description:
        "allow storing a writable rule for a field that does not exist yet or is not currently writable (it will activate automatically once eligible)",
      default: false,
    }),
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  static override args = {
    field: Args.string({ description: "name of a custom field to make writable", required: true }),
  };

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(FieldVisibilityAllowWrite);
    let names: string[], typeKey: string;
    try {
      ({ names, typeKey } = parseTargets(argv as string[], flags["type-key"]));
    } catch (e) {
      this.error((e as Error).message);
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const { fields } = await getFieldVisibility(baseUrl, projectKey, authFetch);
    const byKey = new Map(storedRules(fields).map((c) => [coordinateKey(c), c]));
    const rowsByKey = new Map(fields.map((r) => [coordinateKey(r.coordinate), r]));

    const adding: SourceCoordinate[] = [];
    const unhiding: SourceCoordinate[] = [];
    const warnings: string[] = [];
    for (const fieldName of names) {
      const coordinate: SourceCoordinate = { space: "customField", typeKey, fieldName, mode: "writable" };
      const key = coordinateKey(coordinate);
      const existing = byKey.get(key);
      const row = rowsByKey.get(key);
      if (existing && ruleModeOf(existing) === "writable") {
        if (row?.active) {
          this.log(`'${fieldName}' is already writable.`);
        } else {
          const detail = row?.reason ? ` (${reasonText(row.reason, "writable")})` : "";
          this.log(`'${fieldName}' already has a writable rule, but it is not in force${detail}.`);
        }
        continue;
      }
      if (!row?.fieldType) {
        if (!flags["allow-inactive"]) {
          this.error(
            `'${typeKey}' has no field '${fieldName}' — refusing to store a writable rule that would automatically enable shopper writes when the field is created. Pass --allow-inactive to store it anyway.`,
          );
        }
        warnings.push(
          `Warning: '${typeKey}' has no field '${fieldName}' yet — the rule will activate automatically if the field is created.`,
        );
      } else if (!row.canWrite) {
        if (!flags["allow-inactive"]) {
          this.error(
            `'${fieldName}' is not currently writable in the schema — refusing to store an inactive writable rule that could automatically enable shopper writes later. Pass --allow-inactive to store it anyway.`,
          );
        }
        warnings.push(
          `Warning: '${fieldName}' is not currently writable in the schema — the rule will be stored as inactive and activate automatically if it becomes writable.`,
        );
      }
      if (existing && ruleModeOf(existing) === "hidden") unhiding.push(coordinate);
      byKey.set(key, coordinate);
      adding.push(coordinate);
    }
    if (adding.length === 0) return;

    const nextRules = [...byKey.values()];
    try {
      assertWithinLimits(nextRules);
    } catch (e) {
      this.error((e as Error).message);
    }
    for (const warning of warnings) this.log(warning);

    const confirmed = await confirm({
      question: `Allow shoppers to write ${adding.length} field(s) in '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
      preview: () => {
        this.log(`Project '${projectKey}' — shoppers will be able to write these custom fields:`);
        logCoordinates(adding, (line) => this.log(line));
        if (unhiding.length > 0) {
          this.log("");
          this.log("Note: these fields are currently hidden and will also become publicly readable:");
          logCoordinates(unhiding, (line) => this.log(line));
        }
        this.log("");
      },
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    const saved = await putFieldVisibility(baseUrl, projectKey, authFetch, nextRules);
    this.log(`✓ allowed writes on ${adding.length} field(s) for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
