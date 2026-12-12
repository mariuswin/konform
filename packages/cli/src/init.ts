// konform init: the minimum machine project — machine.yaml, konform.yaml, evidence/.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { UsageError } from './run.ts';

export function init(dir: string, opts: { id?: string; name?: string } = {}): string[] {
  const root = resolve(dir);
  if (existsSync(join(root, 'machine.yaml'))) throw new UsageError(`${join(dir, 'machine.yaml')} already exists; init never overwrites`);
  const id = opts.id ?? basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new UsageError(`cannot derive a machine id from "${basename(root)}"; pass --id`);
  mkdirSync(join(root, 'evidence'), { recursive: true });
  writeFileSync(join(root, 'machine.yaml'), `# Machine project (konform contract, docs/ecosystem.md). Compatible with open-safety v0.
schema: open-safety/v0

machine:
  id: ${id}
  name: ${JSON.stringify(opts.name ?? id)}

# disciplines this project contains: safety | electrical | process | cad | bom
disciplines: []
`);
  writeFileSync(join(root, 'konform.yaml'), `schema: konform/v0
# konform packages this project uses, e.g. electrical: "^0.1.0"
packages: {}
`);
  writeFileSync(join(root, 'evidence', '.gitkeep'), '');
  return ['machine.yaml', 'konform.yaml', 'evidence/'];
}
