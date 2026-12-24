import { Args, Flags } from "@oclif/core";
import {
  coordinateKey,
  parseTargets,
  PUBLISH_PENDING,
  reportRepublish,
  ruleModeOf,
  storedRules,
} from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, putFieldVisibility } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class FieldVisibilityReadOnly extends IntegrationLayerCommand {
  static override description =
    "Revoke shopper write access for custom fields of one type (removes their writable rule; fields stay publicly readable)";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility read-only --type-key order-notes deliveryNote",
    "<%= config.bin %> integration-layer field-visibility read-only --type-key order-notes deliveryNote giftMessage",
  ];

  // Variadic: several fields of the same custom Type.
  static override strict = false;

  static override flags = {
    "type-key": Flags.string({ description: "key of the custom Type the fields belong to", required: true }),
  };

  static override args = {
    field: Args.string({ description: "name of a custom field to make read-only", required: true }),
  };

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(FieldVisibilityReadOnly);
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

    const targets = new Set<string>();
    for (const fieldName of names) {
      const key = coordinateKey({ space: "customField", typeKey, fieldName });
      const existing = byKey.get(key);
      if (existing && ruleModeOf(existing) === "hidden") {
        this.log(
          `'${fieldName}' is hidden (not writable); use 'field-visibility show' to make it publicly readable.`,
        );
        continue;
      }
      targets.add(key);
    }
    const removing = rules.filter((c) => targets.has(coordinateKey(c)) && ruleModeOf(c) === "writable");
    if (removing.length === 0) {
      this.log(`Nothing to change — none of those fields is writable in '${projectKey}'.`);
      return;
    }
    const removingKeys = new Set(removing.map(coordinateKey));
    const remaining = rules.filter((c) => !removingKeys.has(coordinateKey(c)));

    const saved = await putFieldVisibility(baseUrl, projectKey, authFetch, remaining);
    this.log(`✓ revoked write access on ${removing.length} field(s) for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
