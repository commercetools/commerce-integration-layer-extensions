import { fetchExtensionMeta, fetchExtensionRuntime } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";
import { describeStatus } from "../../../lib/extensionStatus.js";

export default class ExtensionStatus extends IntegrationLayerCommand {
  static override description = "Show the project's stored extension bundle (version, size, …)";

  static override examples = ["<%= config.bin %> integration-layer extension status"];

  async run(): Promise<void> {
    const { flags } = await this.parse(ExtensionStatus);
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const [meta, runtime] = await Promise.all([
      fetchExtensionMeta(baseUrl, projectKey, authFetch),
      fetchExtensionRuntime(baseUrl, projectKey, authFetch),
    ]);
    for (const line of describeStatus(projectKey, meta, runtime)) this.log(line);
  }
}
