/**
 * Lets Node load the code in `worker/`. Cloudflare has a module of its own, and there, imported
 * .wasm files are modules and imported .json files are objects.
 */

import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const OWN = 'cloudflare:workers';
const DURABLE_OBJECT = `export class DurableObject {
  constructor(ctx, env) {
    Object.assign(this, { ctx, env });
  }
}`;

function translate(url) {
  if (url === OWN) return DURABLE_OBJECT;
  if (url.endsWith('.json')) return `export default ${readFileSync(new URL(url))}`;
  if (!url.endsWith('.wasm')) return null;
  const bytes = readFileSync(new URL(url)).toString('base64');
  return `export default new WebAssembly.Module(Buffer.from('${bytes}', 'base64'));`;
}

registerHooks({
  resolve: (name, context, next) =>
    name === OWN ? { url: OWN, shortCircuit: true } : next(name, context),
  load(url, context, next) {
    const source = translate(url);
    return source ? { format: 'module', source, shortCircuit: true } : next(url, context);
  },
});
