import { Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import {
  logCoordinates,
  parseCoordinates,
  PUBLISH_PENDING_SET,
  reportRepublish,
  storedRules,
} from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, putFieldVisibility } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";
import { readFileOrStdin } from "../../../lib/readInput.js";

export default class FieldVisibilitySet extends IntegrationLayerCommand {
  static override description =
    "Replace the ENTIRE set of field visibility rules (hidden and writable) with the coordinates in a JSON file (an empty list resets every field to default)";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility set --file field-visibility.json",
    "cat field-visibility.json | <%= config.bin %> integration-layer field-visibility set --file - --force",
  ];

  static override flags = {
    file: Flags.string({
      description:
        'JSON file, or - for stdin: an array like [{"space":"customField","typeKey":"order-notes","fieldName":"deliveryNote","mode":"writable"}], or { "hiddenFields": [...] } (omitted mode means "hidden")',
      required: true,
    }),
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(FieldVisibilitySet);

    let next;
    try {
      next = parseCoordinates(await readFileOrStdin(flags.file));
    } catch (e) {
      this.error((e as Error).message);
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const current = storedRules((await getFieldVisibility(baseUrl, projectKey, authFetch)).fields);

    const confirmed = await confirm({
      question: `Replace the field visibility rules for '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
      preview: () => {
        this.log(`Project '${projectKey}' — field visibility rules:`);
        this.log("  Current:");
        logCoordinates(current, (line) => this.log(`  ${line}`), { showMode: true });
        this.log("  After:");
        logCoordinates(next, (line) => this.log(`  ${line}`), { showMode: true });
        this.log("");
      },
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    const saved = await putFieldVisibility(baseUrl, projectKey, authFetch, next);
    this.log(`✓ set ${saved.hiddenFields.length} visibility rule(s) for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING_SET, this);
  }
}
