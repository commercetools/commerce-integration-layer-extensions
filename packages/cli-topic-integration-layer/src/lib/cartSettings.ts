import { DEFAULT_CART_SETTINGS, type CartSettings } from "./ilClient.js";

/** Format the cart settings block with `(default)` fallbacks for `project-settings get`/`set`. */
export function formatCartSettings(cart?: CartSettings): string[] {
  const value = <K extends keyof CartSettings>(key: K) =>
    cart?.[key] ?? `${DEFAULT_CART_SETTINGS[key]} (default)`;
  return [
    "  cart:",
    `    inventory mode:       ${value("inventoryMode")}`,
    `    tax mode:             ${value("taxMode")}`,
    `    tax calculation mode: ${value("taxCalculationMode")}`,
  ];
}
