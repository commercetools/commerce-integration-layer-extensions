import { Args, Flags } from "@oclif/core";
import { PUBLISH_PENDING, parseContainerSchema } from "../../../lib/customObjects.js";
import { putCustomObjectContainer } from "../../../lib/ilClient.js";
import { reportRepublish } from "../../../lib/fieldVisibility.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";
import { readFileOrStdin } from "../../../lib/readInput.js";

export default class CustomObjectsSetContainer extends IntegrationLayerCommand {
  static override description =
    "Expose one container from its JSON Schema. The types of that container are replaced, and the rest of the schema stays as it is";

  static override examples = [
    "<%= config.bin %> integration-layer custom-objects set-container site-banners --file site-banners.schema.json",
  ];

  static override args = {
    container: Args.string({ description: "the container of the Custom Objects, for example site-banners", required: true }),
  };

  static override flags = {
    file: Flags.string({
      description:
        'JSON Schema file of the container value, or - for stdin. Use "$ref": "#/$defs/<name>" to share a definition inside the container',
      required: true,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(CustomObjectsSetContainer);
    let schema: Record<string, unknown>;
    try {
      schema = parseContainerSchema(await readFileOrStdin(flags.file));
    } catch (e) {
      this.error((e as Error).message);
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const saved = await putCustomObjectContainer(baseUrl, projectKey, authFetch, args.container, schema);
    this.log(`✓ set the container '${args.container}' for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
