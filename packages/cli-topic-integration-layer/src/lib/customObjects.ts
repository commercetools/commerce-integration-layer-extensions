import { Kind, parse } from "graphql";

/** The containers a stored SDL exposes, in document order: the `@container(name:)` of each root type. */
export function containersOf(sdl: string): string[] {
  if (sdl.trim() === "") return [];
  const names: string[] = [];
  for (const def of parse(sdl).definitions) {
    if (def.kind !== Kind.OBJECT_TYPE_DEFINITION) continue;
    const directive = def.directives?.find((d) => d.name.value === "container");
    const name = directive?.arguments?.find((a) => a.name.value === "name")?.value;
    if (name?.kind === Kind.STRING) names.push(name.value);
  }
  return names;
}

/** Parse the JSON Schema of one container. The backend checks the rules. */
export function parseContainerSchema(json: string): Record<string, unknown> {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch (e) {
    throw new Error(`The JSON Schema is not valid JSON: ${(e as Error).message}`);
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    throw new Error("The JSON Schema must be a JSON object.");
  }
  return doc as Record<string, unknown>;
}

/** The save is stored but the republish failed, so the published schema is behind it. */
export const PUBLISH_PENDING =
  "The custom object schema is saved, but republishing the schema failed — the published schema does not reflect it yet. Use “Refresh schema” on the Schema tab in the Merchant Center to republish it.";
