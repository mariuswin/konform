import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO = join(REPO, 'examples', 'bench-drill');
export const FIXTURES = join(REPO, 'tests', 'fixtures');
export const BROKEN = join(FIXTURES, 'broken-drill');
export const CLI = join(REPO, 'packages', 'cli', 'src', 'cli.ts');

/** Copy a machine project to a temp dir (without generated output) so tests can mutate it. */
export function copyProject(src = DEMO): string {
  const dir = mkdtempSync(join(tmpdir(), 'konform-test-'));
  cpSync(src, dir, { recursive: true, filter: (p) => !p.includes('.konform') });
  return dir;
}

/** Replace text in a project file; fails loudly if nothing changed so tests never pass vacuously. */
export function edit(dir: string, file: string, fn: (s: string) => string): void {
  const p = join(dir, file);
  const before = readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error(`edit of ${file} changed nothing`);
  writeFileSync(p, after);
}

export function replaceOnce(needle: string, replacement: string) {
  return (s: string) => {
    const i = s.indexOf(needle);
    if (i < 0) throw new Error(`needle not found: ${needle}`);
    return s.slice(0, i) + replacement + s.slice(i + needle.length);
  };
}

export function konform(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A minimal open-safety output (shape of .open-safety/model.json, written here, not copied). */
export function writeOpenSafetyModel(dir: string, ids: { safetyFunctions?: string[]; hazards?: string[] } = {}): void {
  const model = {
    machine: { id: 'bd-350' },
    hazards: (ids.hazards ?? ['H-01']).map((id) => ({ id, title: `hazard ${id}` })),
    measures: [],
    safetyFunctions: (ids.safetyFunctions ?? ['SF-01', 'SF-02']).map((id) => ({ id, name: `function ${id}` })),
    evidence: [{ id: 'E-01', title: 'manual' }],
  };
  const p = join(dir, '.open-safety');
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, 'model.json'), JSON.stringify(model));
}
