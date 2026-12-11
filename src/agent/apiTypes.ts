import * as v from 'valibot';
import type { JsonRecord, JsonValue } from 'xrp-dev/x402';
import { jsonValue } from './schema.ts';

// The JSON Schema subset the tool specs and @valibot/to-json-schema write; anything else prints as `unknown`.
type JsonSchema = {
  anyOf?: ReadonlyArray<JsonSchema>;
  const?: JsonValue;
  description?: string;
  enum?: ReadonlyArray<JsonValue>;
  items?: JsonSchema;
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: ReadonlyArray<string>;
  type?: string;
};

const jsonSchema: v.GenericSchema<unknown, JsonSchema> = v.looseObject({
  anyOf: v.optional(v.array(v.lazy(() => jsonSchema))),
  const: v.optional(jsonValue),
  description: v.optional(v.string()),
  enum: v.optional(v.array(jsonValue)),
  items: v.optional(v.lazy(() => jsonSchema)),
  properties: v.optional(
    v.record(
      v.string(),
      v.lazy(() => jsonSchema),
    ),
  ),
  required: v.optional(v.array(v.string())),
  type: v.optional(v.string()),
});

const doc = (text: string | undefined) => (text ? `/** ${text.replaceAll('*/', '* /')} */ ` : '');

const tsType = (schema: JsonSchema): string => {
  if (schema.const !== undefined) {
    return JSON.stringify(schema.const);
  }

  if (schema.enum) {
    return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  }

  if (schema.anyOf) {
    return schema.anyOf.map(tsType).join(' | ');
  }

  if (schema.type === 'array') {
    return `Array<${schema.items ? tsType(schema.items) : 'unknown'}>`;
  }

  if (schema.type === 'object' && schema.properties) {
    const required = new Set(schema.required);

    return `{ ${Object.entries(schema.properties)
      .map(
        ([key, value]) =>
          `${doc(value.description)}${key}${required.has(key) ? '' : '?'}: ${tsType(value)}`,
      )
      .join('; ')} }`;
  }

  if (schema.type === 'object') {
    return 'Record<string, unknown>';
  }

  if (schema.type === 'integer') {
    return 'number';
  }

  return ['boolean', 'null', 'number', 'string'].find((name) => name === schema.type) ?? 'unknown';
};

/** The tools as one TypeScript namespace: what a code-mode model is shown in place of many JSON tool specs. */
export const declareTools = (
  tools: ReadonlyArray<{
    description: string;
    name: string;
    outputSchema: JsonRecord;
    parameters: JsonRecord;
  }>,
) =>
  [
    'declare namespace tools {',
    ...tools.map((tool) => {
      const params = v.parse(jsonSchema, tool.parameters);
      const optional = !params.required || params.required.length === 0 ? '?' : '';

      return `  ${doc(tool.description)}\n  function ${tool.name}(args${optional}: ${tsType(
        params,
      )}): Promise<${tsType(v.parse(jsonSchema, tool.outputSchema))}>;`;
    }),
    '}',
  ].join('\n');
