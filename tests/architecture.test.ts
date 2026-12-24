import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import path from 'node:path';

/** Which layers each layer may import, and which packages it may use. */
const RULES: Record<string, { layers: string[]; packages: RegExp }> = {
  domain: { layers: [], packages: /^$/ },
  application: { layers: ['domain'], packages: /^$/ },
  infrastructure: { layers: ['domain', 'application'], packages: /^(three|three-mesh-bvh|creeper)(\/|$)/ },
  ui: { layers: ['domain', 'application'], packages: /^(react|react-dom|dockview-react|lucide-react)(\/|$)/ },
};

const src = path.resolve(import.meta.dir, '../src');

test('layers only depend inwards', async () => {
  const violations: string[] = [];
  for await (const file of new Glob('*/**/*.{ts,tsx}').scan(src)) {
    const layer = file.split(/[\\/]/)[0]!;
    const rule = RULES[layer];
    if (!rule) {
      violations.push(`${file}: unknown layer`);
      continue;
    }
    const code = await Bun.file(path.join(src, file)).text();
    for (const [, target] of code.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      if (target!.endsWith('.css')) continue;
      const ok = target!.startsWith('.')
        ? [layer, ...rule.layers].includes(path.relative(src, path.resolve(src, path.dirname(file), target!)).split(/[\\/]/)[0]!)
        : rule.packages.test(target!);
      if (!ok) violations.push(`${file} -> ${target}`);
    }
  }
  expect(violations).toEqual([]);
});

test('the runtime a game ships depends on three.js and the physics engine only', async () => {
  const runtime = path.resolve(import.meta.dir, '../runtime');
  for await (const file of new Glob('**/*.ts').scan(runtime)) {
    const code = await Bun.file(path.join(runtime, file)).text();
    for (const [, target] of code.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) expect(target).toMatch(file === 'physics.ts' ? /^(three|@dimforge\/rapier3d-compat)$/ : /^(three|\.\/[a-z]+)$/);
  }
});
