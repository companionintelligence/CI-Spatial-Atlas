// Generate schema/story.schema.json (JSON Schema draft 2020-12) from the Zod
// source of truth. Run `npm run gen:schema` (builds first, then emits).
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { zodToJsonSchema } from 'zod-to-json-schema';

// zod-to-json-schema reads Zod 3 internals and emits an empty object for
// Zod 4. Use the bundled compatibility API only for this generator's import
// of the canonical schema. Consumers and application builds stay on Zod 4.
const schemaUrl = new URL('../dist/schema.js', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const compatibility = context.parentURL === schemaUrl && specifier === 'zod';
    return nextResolve(compatibility ? 'zod/v3' : specifier, context);
  },
});
const { Story } = await import(schemaUrl);
hooks.deregister();

const out = fileURLToPath(new URL('../schema/story.schema.json', import.meta.url));
const json = zodToJsonSchema(Story, {
  name: 'CompanionAtlasStory',
  target: 'jsonSchema2020-12',
  $refStrategy: 'root',
});
if (!json.definitions?.CompanionAtlasStory?.properties?.scenes?.items?.properties) {
  throw new Error('Refusing to overwrite story.schema.json with an incomplete Story schema');
}
writeFileSync(out, JSON.stringify(json, null, 2) + '\n');
console.log('Wrote', out);
