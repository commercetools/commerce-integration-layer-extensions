import type { ExtensionMeta, ExtensionRuntime } from "./ilClient.js";

export const NOT_ACTIVATED =
  "The Experience API isn't activated in the Merchant Center, so nothing loads the bundle until it is.";

export const NOT_ACTIVATED_HINT =
  "If the Experience API isn't activated in the Merchant Center, nothing loads the bundle until it is.";

/** Why a stored bundle may not load yet, or null when a runtime exists to load it. */
export function activationNote(runtime: ExtensionRuntime): string | null {
  switch (runtime.kind) {
    case "absent":
      return NOT_ACTIVATED;
    case "unreported":
      return NOT_ACTIVATED_HINT;
    case "provisioning":
    case "ready":
      return null;
    default:
      return runtime satisfies never;
  }
}

/** Whether waiting for the bundle to load can end before the Experience API is activated. */
export function canLoad(runtime: ExtensionRuntime): boolean {
  return runtime.kind !== "absent";
}

function runtimeLabel(runtime: ExtensionRuntime): string | null {
  switch (runtime.kind) {
    case "absent":
      return "not activated";
    case "provisioning":
      return runtime.status === null ? "starting" : `starting (${runtime.status})`;
    case "ready":
      return `ready (${runtime.status})`;
    case "unreported":
      return null;
    default:
      return runtime satisfies never;
  }
}

function servedLine(meta: ExtensionMeta): string | null {
  // undefined = older deployment that doesn't report it; null = nothing in use.
  if (meta.served === undefined) return null;
  if (meta.served === null) return "nothing (no version is currently in use)";
  // The store hands this version out, but no runtime has loaded it yet.
  if (meta.served.version === meta.version && meta.state === "pending") {
    return `nothing yet (v${meta.version} is pending)`;
  }
  const rev = meta.served.sourceRevision ? ` (built from ${meta.served.sourceRevision})` : "";
  const note =
    meta.served.version === meta.version
      ? "same as the newest stored version"
      : `older than the newest stored version (v${meta.version})${meta.state === "failed" ? " — the newest failed to load" : ""}`;
  return `v${meta.served.version}${rev} — ${note}`;
}

/** The lines `extension status` prints. */
export function describeStatus(
  projectKey: string,
  meta: ExtensionMeta | null,
  runtime: ExtensionRuntime,
): string[] {
  if (!meta) {
    // With nothing stored, only a known absence is worth a note.
    return [
      `No extension bundle is stored for '${projectKey}'.`,
      ...(runtime.kind === "absent" ? [NOT_ACTIVATED] : []),
    ];
  }
  const lines = [
    `Stored extension for '${projectKey}':`,
    `  version:    ${meta.version}`,
    `  size:       ${meta.length} bytes`,
    `  uploaded:   ${new Date(meta.uploadedAt).toISOString()}`,
  ];
  if (meta.filename) lines.push(`  filename:   ${meta.filename}`);
  if (meta.updatedBy) lines.push(`  updated by: ${meta.updatedBy}`);
  // Only when the push that stored it reported one — a bundle uploaded by hand in
  // the Merchant Center has no revision, and printing "unknown" would be noise.
  if (meta.sourceRevision) lines.push(`  built from: ${meta.sourceRevision}`);
  const label = runtimeLabel(runtime);
  if (label) lines.push(`  runtime:    ${label}`);
  lines.push(`  state:      ${meta.state ?? "unknown (this deployment does not report state)"}`);
  if (meta.state === "failed") lines.push(`  reason:     ${meta.reason ?? "no reason reported"}`);
  const served = servedLine(meta);
  if (served) lines.push(`  served:     ${served}`);
  const note = activationNote(runtime);
  if (meta.state === "pending" && note) lines.push(`              ${note}`);
  return lines;
}
