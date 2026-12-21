import { Flags } from "@oclif/core";
import { DEFAULT_CART_SETTINGS, getProjectSettings } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class SettingsGet extends IntegrationLayerCommand {
  static override description =
    "Show the project's settings — label, default language, currency, country and cart defaults";

  static override examples = [
    "<%= config.bin %> integration-layer project-settings get",
    "<%= config.bin %> integration-layer project-settings get --json",
  ];

  static override flags = {
    json: Flags.boolean({ description: "print the settings as JSON", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(SettingsGet);
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const { project, platform } = await getProjectSettings(baseUrl, projectKey, authFetch);

    if (flags.json) {
      // Only the settings fields — `project` may also carry the checkout rules.
      const { label, language, currency, country, cart } = project;
      this.log(
        JSON.stringify(
          { label, language, currency, country, ...(cart !== undefined ? { cart } : {}) },
          null,
          2,
        ),
      );
      return;
    }
    const cart = project.cart;
    this.log(`Settings for '${projectKey}':`);
    this.log(`  label:    ${project.label}`);
    this.log(`  language: ${project.language}`);
    this.log(`  currency: ${project.currency}`);
    this.log(`  country:  ${project.country}`);
    this.log(`  region:   ${platform.regionId} (read-only)`);
    this.log("  cart:");
    this.log(
      `    inventory mode:       ${cart?.inventoryMode ?? `${DEFAULT_CART_SETTINGS.inventoryMode} (default)`}`,
    );
    this.log(
      `    tax mode:             ${cart?.taxMode ?? `${DEFAULT_CART_SETTINGS.taxMode} (default)`}`,
    );
    this.log(
      `    tax calculation mode: ${cart?.taxCalculationMode ?? `${DEFAULT_CART_SETTINGS.taxCalculationMode} (default)`}`,
    );
  }
}
