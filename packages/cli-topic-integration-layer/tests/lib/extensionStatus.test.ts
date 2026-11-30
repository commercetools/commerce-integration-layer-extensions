import { describe, expect, it } from "vitest";

import type { ExtensionMeta, ExtensionRuntime } from "../../src/lib/ilClient.js";
import {
  NOT_ACTIVATED,
  NOT_ACTIVATED_HINT,
  activationNote,
  canLoad,
  describeStatus,
} from "../../src/lib/extensionStatus.js";

const baseMeta: ExtensionMeta = {
  projectKey: "my-project",
  length: 100,
  uploadedAt: 1_700_000_000_000,
  version: 5,
};
const ready: ExtensionRuntime = { kind: "ready", status: "Deployed" };
const pendingServed: ExtensionMeta = { ...baseMeta, state: "pending", served: { version: 5 } };

const status = (meta: ExtensionMeta | null, runtime: ExtensionRuntime = ready) =>
  describeStatus("my-project", meta, runtime).join("\n");

describe("activationNote", () => {
  it.each<[ExtensionRuntime, string | null]>([
    [{ kind: "absent" }, NOT_ACTIVATED],
    [{ kind: "unreported" }, NOT_ACTIVATED_HINT],
    [{ kind: "provisioning", status: "Pending" }, null],
    [ready, null],
  ])("%j → %s", (runtime, note) => {
    expect(activationNote(runtime)).toBe(note);
  });
});

describe("canLoad", () => {
  it("is false only when the runtime is absent", () => {
    expect(canLoad({ kind: "absent" })).toBe(false);
    expect(canLoad({ kind: "unreported" })).toBe(true);
    expect(canLoad(ready)).toBe(true);
  });
});

describe("describeStatus", () => {
  it("reports when nothing is stored", () => {
    expect(status(null)).toBe("No extension bundle is stored for 'my-project'.");
  });

  it("notes a missing activation when nothing is stored", () => {
    expect(status(null, { kind: "absent" })).toContain(NOT_ACTIVATED);
    expect(status(null, { kind: "unreported" })).not.toContain("Experience API");
  });

  it("prints a running state and a served version equal to the newest", () => {
    const out = status({ ...baseMeta, state: "running", served: { version: 5, sourceRevision: "abc123" } });
    expect(out).toContain("state:      running");
    expect(out).not.toContain("reason:");
    expect(out).toContain("served:     v5 (built from abc123) — same as the newest stored version");
  });

  it("prints the reason and the older served version when the newest failed", () => {
    const out = status({ ...baseMeta, state: "failed", reason: "syntax error", served: { version: 4 } });
    expect(out).toContain("reason:     syntax error");
    expect(out).toContain("served:     v4 — older than the newest stored version (v5)");
    expect(out).toContain("the newest failed to load");
  });

  it("says nothing is served yet while the newest version is pending", () => {
    const out = status(pendingServed, { kind: "unreported" });
    expect(out).toContain("served:     nothing yet (v5 is pending)");
    expect(out).toContain(NOT_ACTIVATED_HINT);
    expect(out).not.toContain("runtime:");
  });

  it("says the Experience API isn't activated when the runtime is absent", () => {
    const out = status(pendingServed, { kind: "absent" });
    expect(out).toContain("runtime:    not activated");
    expect(out).toContain(NOT_ACTIVATED);
  });

  it("shows the deployment status, so a failed one doesn't read as ready", () => {
    expect(status(pendingServed)).toContain("runtime:    ready (Deployed)");
    expect(status(pendingServed, { kind: "ready", status: "Failed" })).toContain(
      "runtime:    ready (Failed)",
    );
    expect(status(pendingServed)).not.toContain("Experience API");
  });

  it("shows a provisioning runtime with or without a status", () => {
    expect(status(pendingServed, { kind: "provisioning", status: null })).toContain(
      "runtime:    starting\n",
    );
    expect(status(pendingServed, { kind: "provisioning", status: "Queued" })).toContain(
      "runtime:    starting (Queued)",
    );
  });

  it("says nothing is served when served is null", () => {
    expect(status({ ...baseMeta, state: "failed", reason: "x", served: null })).toContain(
      "served:     nothing (no version is currently in use)",
    );
  });

  it("treats an absent state/served as unknown, not as a failure", () => {
    const out = status(baseMeta);
    expect(out).toContain("state:      unknown");
    expect(out).not.toContain("reason:");
    expect(out).not.toContain("served:");
  });

  it("omits the reason for a pending state", () => {
    const out = status({ ...baseMeta, state: "pending", reason: "stale" });
    expect(out).toContain("state:      pending");
    expect(out).not.toContain("reason:");
  });
});
