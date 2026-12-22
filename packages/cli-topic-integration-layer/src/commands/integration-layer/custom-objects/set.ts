import { Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import { containersOf, PUBLISH_PENDING } from "../../../lib/customObjects.js";
import { getCustomObjectSchema, putCustomObjectSchema } from "../../../lib/ilClient.js";
import { reportRepublish } from "../../../lib/fieldVisibility.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";
import { readFileOrStdin } from "../../../lib/readInput.js";

export default class CustomObjectsSet extends IntegrationLayerCommand {
  static override description =
    "Replace the ENTIRE Custom Object value schema with the SDL in a file. A container the SDL leaves out is no longer exposed";

  static override examples = [
    "<%= config.bin %> integration-layer custom-objects set --file custom-objects.graphql",
    "cat custom-objects.graphql | <%= config.bin %> integration-layer custom-objects set --file - --force",
  ];

  static override flags = {
    file: Flags.string({
      description:
        'SDL file, or - for stdin. Each container is a COV_ root type with @container(name: "..."), for example: type COV_SiteBanners @container(name: "site-banners") { title: String! }',
      required: true,
    }),
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(CustomObjectsSet);
    const sdl = await readFileOrStdin(flags.file);
    if (sdl.trim() === "") {
      this.error("The SDL is empty. Use 'custom-objects delete' to expose no container.");
    }
    let after: string[];
    try {
      after = containersOf(sdl);
    } catch (e) {
      this.error(`The SDL is not valid GraphQL: ${(e as Error).message}`);
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const stored = await getCustomObjectSchema(baseUrl, projectKey, authFetch);
    const before = stored.uploaded ? containersOf(stored.sdl) : [];

    const confirmed = await confirm({
      question: `Replace the custom object schema for '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
      preview: () => {
        this.log(`Project '${projectKey}' — custom object schema set:`);
        this.log(`  Current containers: ${before.join(", ") || "(none)"}`);
        this.log(`  After containers:   ${after.join(", ") || "(none)"}`);
        this.log("");
      },
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    const saved = await putCustomObjectSchema(
      baseUrl,
      projectKey,
      authFetch,
      sdl,
      stored.uploaded ? stored.version : null,
    );
    this.log(`✓ set the custom object schema for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
