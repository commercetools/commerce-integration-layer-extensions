import { Flags } from "@oclif/core";
import { reasonText, rowMode } from "../../../lib/fieldVisibility.js";
import { getFieldVisibility, type FieldVisibilityRow } from "../../../lib/ilClient.js";
import { IntegrationLayerCommand } from "../../../lib/base.js";

export default class FieldVisibilityList extends IntegrationLayerCommand {
  static override description =
    "List the project's custom fields and product attributes and their visibility (hidden, visible, or writable)";

  static override examples = [
    "<%= config.bin %> integration-layer field-visibility list",
    "<%= config.bin %> integration-layer field-visibility list --hidden",
    "<%= config.bin %> integration-layer field-visibility list --writable",
    "<%= config.bin %> integration-layer field-visibility list --json",
  ];

  static override flags = {
    hidden: Flags.boolean({ description: "only show fields with a hidden rule", default: false }),
    writable: Flags.boolean({ description: "only show fields with a writable rule", default: false }),
    json: Flags.boolean({ description: "print the rows as JSON", default: false }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(FieldVisibilityList);
    const { baseUrl, projectKey, authFetch } = await this.resolveIlContext(flags);
    const { fields } = await getFieldVisibility(baseUrl, projectKey, authFetch);
    const rows =
      flags.hidden || flags.writable
        ? fields.filter((row) => {
            const mode = rowMode(row);
            return (flags.hidden && mode === "hidden") || (flags.writable && mode === "writable");
          })
        : fields;

    if (flags.json) {
      this.log(JSON.stringify(rows, null, 2));
      return;
    }
    if (rows.length === 0) {
      if (flags.hidden && flags.writable) {
        this.log(`No fields have visibility rules for '${projectKey}'.`);
      } else if (flags.hidden) {
        this.log(`No fields are hidden for '${projectKey}'.`);
      } else if (flags.writable) {
        this.log(`No fields are writable for '${projectKey}'.`);
      } else {
        this.log(`No custom fields in '${projectKey}'.`);
      }
      return;
    }

    const hiddenCount = fields.filter((row) => rowMode(row) === "hidden").length;
    const writableCount = fields.filter((row) => rowMode(row) === "writable").length;
    this.log(
      `Field visibility for '${projectKey}' (${hiddenCount + writableCount} rule(s): ${hiddenCount} hidden, ${writableCount} writable):`,
    );
    const groups = new Map<string, FieldVisibilityRow[]>();
    for (const row of rows) {
      const key = `${row.coordinate.typeKey} (${row.coordinate.space})`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const [group, groupRows] of groups) {
      this.log(group);
      for (const row of groupRows) {
        const mode = rowMode(row);
        const mark =
          mode === "hidden"
            ? "hidden   "
            : mode === "writable"
              ? "writable "
              : row.canWrite
                ? "read-only"
                : "visible  ";
        const notes: string[] = [];
        if (row.reason) notes.push(`rule not in force: ${reasonText(row.reason, row.coordinate.mode)}`);
        else if (row.notInSchemaReason) notes.push(`not in the GraphQL schema: ${row.notInSchemaReason}`);
        this.log(
          `  [${mark}] ${row.coordinate.fieldName}${row.fieldType ? ` : ${row.fieldType}` : ""}` +
            (notes.length ? `  — ${notes.join("; ")}` : ""),
        );
      }
    }
  }
}
