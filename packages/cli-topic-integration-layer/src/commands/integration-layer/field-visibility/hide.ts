import { Args, Flags } from "@oclif/core";
import {
  assertWithinLimits,
  coordinateKey,
  parseTargets,
  PUBLISH_PENDING,
  reportRepublish,
  ruleModeOf,
  SPACES,
  storedRules,
} from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, putFieldVisibility, type SourceCoordinate } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class FieldVisibilityHide extends IntegrationLayerCommand {
  static override description =
    "Hide fields of one type from the public API. They stay resolvable internally, so an extension can still read them";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility hide --type-key internal-ops costPrice marginBand",
    "<%= config.bin %> integration-layer field-visibility hide --space attribute --type-key shoes internalCode",
  ];

  // Variadic: several fields of the same type.
  static override strict = false;

  static override flags = {
    "type-key": Flags.string({
      description: "key of the custom Type (or Product Type, for attributes) the fields belong to",
      required: true,
    }),
    space: Flags.string({
      description: "customField for a custom Type's field, attribute for a product attribute",
      options: [...SPACES],
      default: "customField",
    }),
  };

  static override args = {
    field: Args.string({ description: "name of a field to hide", required: true }),
  };

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(FieldVisibilityHide);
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

    let changed = 0;
    const notes: string[] = [];
    for (const fieldName of names) {
      const coordinate: SourceCoordinate = { space: flags.space, typeKey, fieldName };
      const key = coordinateKey(coordinate);
      const existing = byKey.get(key);
      if (existing && ruleModeOf(existing) === "hidden") {
        this.log(`'${fieldName}' is already hidden.`);
        continue;
      }
      const row = rowsByKey.get(key);
      if (existing && ruleModeOf(existing) === "writable") {
        if (row?.active) {
          notes.push(`Note: '${fieldName}' was writable — hiding it revokes shopper write access too.`);
        } else {
          notes.push(`Note: '${fieldName}' had an inactive writable rule — replacing it with a hidden rule.`);
        }
      }
      if (!row?.fieldType) {
        // Valid: hiding before creating leaves no window where the field is public.
        notes.push(`Note: '${typeKey}' has no field '${fieldName}' yet — the rule is stored for when it exists.`);
      }
      byKey.set(key, coordinate);
      changed += 1;
    }
    if (changed === 0) return;

    const nextRules = [...byKey.values()];
    try {
      assertWithinLimits(nextRules);
    } catch (e) {
      this.error((e as Error).message);
    }
    for (const note of notes) this.log(note);

    const saved = await putFieldVisibility(baseUrl, projectKey, authFetch, nextRules);
    this.log(`✓ hid ${changed} field(s) for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
