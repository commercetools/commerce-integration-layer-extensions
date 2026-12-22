import { Flags } from "@oclif/core";
import { containersOf } from "../../../lib/customObjects.js";
import { getCustomObjectSchema } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class CustomObjectsGet extends IntegrationLayerCommand {
  static override description =
    "Show the Custom Object value schema the Experience API serves: its containers, version and SDL";

  static override examples = [
    "<%= config.bin %> integration-layer custom-objects get",
    "<%= config.bin %> integration-layer custom-objects get --sdl > custom-objects.graphql",
    "<%= config.bin %> integration-layer custom-objects get --json",
  ];

  static override flags = {
    sdl: Flags.boolean({ description: "print only the stored SDL", default: false }),
    json: Flags.boolean({ description: "print the stored schema as JSON", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(CustomObjectsGet);
    if (flags.sdl && flags.json) this.error("Use either --sdl or --json, not both.");
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const stored = await getCustomObjectSchema(baseUrl, projectKey, authFetch);

    if (flags.json) {
      this.log(JSON.stringify(stored, null, 2));
      return;
    }
    if (!stored.uploaded) {
      if (flags.sdl) return;
      this.log(`No custom object schema is uploaded for '${projectKey}'. No Custom Object container is exposed.`);
      return;
    }
    if (flags.sdl) {
      this.log(stored.sdl);
      return;
    }
    const containers = containersOf(stored.sdl);
    this.log(`Custom object schema for '${projectKey}' (version ${stored.version}, ${stored.revisions} revision(s)):`);
    this.log(`  Uploaded ${stored.uploadedAt}${stored.uploadedBy ? ` by ${stored.uploadedBy}` : ""}`);
    this.log("  Exposed containers:");
    if (containers.length === 0) this.log("    (none)");
    for (const name of containers) this.log(`    ${name}`);
  }
}
