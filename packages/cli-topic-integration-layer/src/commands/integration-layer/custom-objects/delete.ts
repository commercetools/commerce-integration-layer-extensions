import { Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import { containersOf, PUBLISH_PENDING } from "../../../lib/customObjects.js";
import { getCustomObjectSchema, putCustomObjectSchema } from "../../../lib/ilClient.js";
import { reportRepublish } from "../../../lib/fieldVisibility.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class CustomObjectsDelete extends IntegrationLayerCommand {
  static override description =
    "Delete the whole Custom Object value schema, so no container is exposed. The Custom Objects stay in the project";

  static override examples = [
    "<%= config.bin %> integration-layer custom-objects delete",
    "<%= config.bin %> integration-layer custom-objects delete --force",
  ];

  static override flags = {
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(CustomObjectsDelete);
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const stored = await getCustomObjectSchema(baseUrl, projectKey, authFetch);
    if (!stored.uploaded) {
      this.log(`No custom object schema is uploaded for '${projectKey}'. Nothing to delete.`);
      return;
    }

    const confirmed = await confirm({
      question: `Delete the custom object schema for '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
      preview: () => {
        this.log(`Project '${projectKey}' — containers that stop being exposed: ${containersOf(stored.sdl).join(", ") || "(none)"}`);
        this.log("");
      },
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    // An empty SDL is the stored form of "no container exposed", which keeps the revision history.
    const saved = await putCustomObjectSchema(baseUrl, projectKey, authFetch, "", stored.version);
    this.log(`✓ deleted the custom object schema for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
