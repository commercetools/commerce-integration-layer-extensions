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
    const notes: string[] = [];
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
        notes.push(`Note: '${typeKey}' has no field '${fieldName}' yet — the rule will be stored for when it exists.`);
      } else if (!row.canWrite) {
        notes.push(
          `Note: '${fieldName}' is not currently writable in the schema — the rule will be stored as inactive.`,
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
    for (const note of notes) this.log(note);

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
