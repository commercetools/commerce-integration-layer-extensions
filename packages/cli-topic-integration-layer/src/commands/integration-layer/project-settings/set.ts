import { Flags } from "@oclif/core";
import {
  CART_INVENTORY_MODES,
  CART_TAX_CALCULATION_MODES,
  CART_TAX_MODES,
  DEFAULT_CART_SETTINGS,
  getProjectSettings,
  putProjectSettings,
  type CartInventoryMode,
  type CartSettings,
  type CartTaxCalculationMode,
  type CartTaxMode,
  type ProjectSettings,
} from "../../../lib/ilClient.js";
import { canonicalisePresentment } from "../../../lib/presentment.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

/** Drop fields equal to platform defaults; all-default yields `{}`, which unsets `project.cart`. */
function compactCart(cart: CartSettings): CartSettings {
  const out: CartSettings = { ...cart };
  for (const key of ["inventoryMode", "taxMode", "taxCalculationMode"] as const) {
    if (out[key] === undefined || out[key] === DEFAULT_CART_SETTINGS[key]) {
      delete out[key];
    }
  }
  return out;
}

export default class SettingsSet extends IntegrationLayerCommand {
  static override description =
    "Update the project's settings; only the fields you pass change, the rest keep their current value";

  static override examples = [
    "<%= config.bin %> integration-layer project-settings set --label 'Acme Store' --currency EUR",
    "<%= config.bin %> integration-layer project-settings set --language de-DE --country DE",
    "<%= config.bin %> integration-layer project-settings set --inventory-mode ReserveOnOrder --tax-mode ExternalAmount",
  ];

  static override flags = {
    label: Flags.string({ description: "display name of the project" }),
    language: Flags.string({ description: "default language, e.g. en-US; must be one of the project's languages" }),
    currency: Flags.string({ description: "default currency (ISO 4217), e.g. EUR; must be one of the project's currencies" }),
    country: Flags.string({ description: "default presentment country (ISO 3166-1 alpha-2), e.g. DE; must be one of the project's countries" }),
    "inventory-mode": Flags.string({
      description: "default inventory mode for new carts (platform default: None)",
      options: [...CART_INVENTORY_MODES],
    }),
    "tax-mode": Flags.string({
      description: "default tax mode for new carts (platform default: Platform)",
      options: [...CART_TAX_MODES],
    }),
    "tax-calculation-mode": Flags.string({
      description: "default tax calculation mode for new carts (platform default: LineItemLevel)",
      options: [...CART_TAX_CALCULATION_MODES],
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(SettingsSet);

    const patch: Partial<Omit<ProjectSettings, "cart">> = {};
    for (const key of ["label", "language", "currency", "country"] as const) {
      const value = flags[key]?.trim();
      if (value === undefined) continue;
      if (value === "") this.error(`--${key} must not be empty.`);
      patch[key] = value;
    }

    const cartPatch: CartSettings = {};
    if (flags["inventory-mode"] !== undefined) {
      cartPatch.inventoryMode = flags["inventory-mode"] as CartInventoryMode;
    }
    if (flags["tax-mode"] !== undefined) {
      cartPatch.taxMode = flags["tax-mode"] as CartTaxMode;
    }
    if (flags["tax-calculation-mode"] !== undefined) {
      cartPatch.taxCalculationMode = flags["tax-calculation-mode"] as CartTaxCalculationMode;
    }
    const hasCartPatch = Object.keys(cartPatch).length > 0;

    if (Object.keys(patch).length === 0 && !hasCartPatch) {
      this.error(
        "Nothing to update. Pass at least one of --label, --language, --currency, --country, --inventory-mode, --tax-mode, --tax-calculation-mode.",
      );
    }

    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);

    // The route replaces the whole section, so merge onto the current values.
    const { project: current, presentment } = await getProjectSettings(baseUrl, projectKey, authFetch);

    // The Commerce Integration Layer stores these defaults unchecked and later seeds new
    // sessions with them, so check the ones being changed against what the project
    // presents (which it reports with the settings), as the Merchant Center's dropdowns do.
    for (const field of ["language", "currency", "country"] as const) {
      if (patch[field] === undefined) continue;
      if (presentment === undefined) {
        this.error(
          "The Commerce Integration Layer did not report the project's languages, countries and currencies, so " +
            `--${field} cannot be checked — it may be an older version.`,
        );
      }
      try {
        patch[field] = canonicalisePresentment(presentment, projectKey, field, patch[field]);
      } catch (e) {
        this.error((e as Error).message);
      }
    }

    // Include `cart` only when a cart flag was passed so untouched saves preserve stored
    // cart settings on the server and stay compatible with older backends.
    const merged: ProjectSettings = {
      label: current.label,
      language: current.language,
      currency: current.currency,
      country: current.country,
      ...patch,
      ...(hasCartPatch ? { cart: compactCart({ ...current.cart, ...cartPatch }) } : {}),
    };
    // The route needs all four. A stored value can be missing (a project that predates a
    // field), and then only the caller can supply it.
    const missing = (["label", "language", "currency", "country"] as const).filter((k) => !merged[k]);
    if (missing.length > 0) {
      this.error(
        `'${projectKey}' has no stored ${missing.join(", ")} — pass ${missing.map((k) => `--${k}`).join(", ")} ` +
          "(label, language, currency, and country are required to save any settings change).",
      );
    }
    const { project, version } = await putProjectSettings(baseUrl, projectKey, authFetch, merged);
    const cart = project.cart;

    this.log(`✓ updated the settings for '${projectKey}' (version ${version}).`);
    this.log(`  label:    ${project.label}`);
    this.log(`  language: ${project.language}`);
    this.log(`  currency: ${project.currency}`);
    this.log(`  country:  ${project.country}`);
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
