#!/usr/bin/env node
// konform CLI: check | ids | init

import { relative, resolve } from 'node:path';
import { checkDefinitions, checkReferences } from '../../core/src/index.ts';
import { bold, dim, formatDiagnostics, formatElectricalSummary, formatIds, green, red } from './format.ts';
import { init } from './init.ts';
import { run, UsageError } from './run.ts';

const HELP = `konform — machine project workbench (core + EN 60204-1 electrical)

Usage:
  konform check <machine-dir> [--json]   layout, IDs, evidence, electrical; writes .konform/out/*.json; exit 1 on errors
  konform ids   <machine-dir> [--json]   ID registry per prefix, duplicates, unresolved references; exit 1 on duplicates
  konform init  <machine-dir> [--id slug] [--name text]   machine.yaml + konform.yaml + evidence/

Safety (EN ISO 12100 / 13849) is open-safety, a separate tool: konform reads its output, never its code.
`;

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { process.stdout.write(HELP); return cmd ? 0 : 2; }
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const opt = (name: string) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && (rest[i - 1] === '--id' || rest[i - 1] === '--name')));
  const dir = positional[0];
  if (!dir) throw new UsageError(`konform ${cmd}: missing <machine-dir>`);
  const root = resolve(dir);

  switch (cmd) {
    case 'check': {
      const r = run(root);
      if (flags.has('--json')) {
        process.stdout.write(JSON.stringify({ ok: r.ok, core: r.core, electrical: r.electrical }, null, 2) + '\n');
        return r.ok ? 0 : 1;
      }
      const m = r.manifest;
      process.stdout.write(`${bold('konform check')} ${dir}${m ? `  ${dim(`(${m.machine.id}, ${m.machine.name})`)}` : ''}\n\n`);
      const out = [formatDiagnostics('Project (core)', r.core.diagnostics)];
      if (r.electrical) out.push(formatDiagnostics('Electrical', r.electrical.diagnostics), formatElectricalSummary(r.electrical));
      process.stdout.write(out.filter(Boolean).join('\n') + '\n');
      const all = [...r.core.diagnostics, ...(r.electrical?.diagnostics ?? [])];
      const n = (s: string) => all.filter((d) => d.severity === s).length;
      const summary = `${n('error')} error(s), ${n('warning')} warning(s), ${n('note')} note(s)`;
      process.stdout.write(`${r.ok ? green('OK') : red('FAILED')}  ${summary}\n`);
      if (r.written.length) process.stdout.write(dim(`wrote ${r.written.map((f) => relative(process.cwd(), f)).join(', ')}`) + '\n');
      return r.ok ? 0 : 1;
    }
    case 'ids': {
      const r = run(root, { write: false });
      const dups = checkDefinitions(r.registry);
      const refs = checkReferences(r.registry, r.available);
      const ok = !dups.some((d) => d.severity === 'error');
      if (flags.has('--json')) {
        const defined = Object.fromEntries([...r.registry.defined].map(([id, sites]) => [id, sites]));
        process.stdout.write(JSON.stringify({ ok, defined, references: r.registry.references, diagnostics: [...dups, ...refs] }, null, 2) + '\n');
      } else process.stdout.write(formatIds(r.registry, r.available, refs, dups));
      return ok ? 0 : 1;
    }
    case 'init': {
      const files = init(root, { id: opt('--id'), name: opt('--name') });
      process.stdout.write(`created ${files.map((f) => `${dir}/${f}`).join(', ')}\n`);
      return 0;
    }
    default:
      throw new UsageError(`unknown command "${cmd}"\n\n${HELP}`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) { process.stderr.write(`konform: ${e.message}\n`); process.exitCode = 2; }
  else throw e;
}
