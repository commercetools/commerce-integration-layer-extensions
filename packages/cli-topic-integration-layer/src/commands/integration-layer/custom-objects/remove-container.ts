import { Args, Flags } from "@oclif/core";
import { confirm } from "../../../lib/confirmPrompt.js";
import { PUBLISH_PENDING } from "../../../lib/customObjects.js";
import { deleteCustomObjectContainer } from "../../../lib/ilClient.js";
import { reportRepublish } from "../../../lib/fieldVisibility.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class CustomObjectsRemoveContainer extends IntegrationLayerCommand {
  static override description =
    "Stop exposing one container. The Custom Objects stay in the project, but storefronts can no longer query them";

  static override examples = [
    "<%= config.bin %> integration-layer custom-objects remove-container site-banners",
    "<%= config.bin %> integration-layer custom-objects remove-container site-banners --force",
  ];

  static override args = {
    container: Args.string({ description: "the container to stop exposing", required: true }),
  };

  static override flags = {
    force: Flags.boolean({ description: "apply the change without confirmation", default: false }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(CustomObjectsRemoveContainer);
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);

    const confirmed = await confirm({
      question: `Stop exposing the container '${args.container}' for '${projectKey}'?`,
      force: flags.force,
      abort: (message) => this.error(message),
    });
    if (!confirmed) {
      this.log("Aborted.");
      return;
    }

    const saved = await deleteCustomObjectContainer(baseUrl, projectKey, authFetch, args.container);
    this.log(`✓ removed the container '${args.container}' for '${projectKey}' (version ${saved.version}).`);
    reportRepublish(saved.publishPending, PUBLISH_PENDING, this);
  }
}
