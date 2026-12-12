import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkDefinitions, checkEvidence, checkLayout, checkReferences, define, loadKonformConfig, loadManifest,
  newRegistry, ownerOf, parseYaml, reference, satisfies, sha256File,
} from '../packages/core/src/index.ts';
import { copyProject, DEMO, edit, replaceOnce } from './helpers.ts';

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'konform-core-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    if (rel.endsWith('/')) mkdirSync(join(dir, rel), { recursive: true });
    else writeFileSync(join(dir, rel), content);
  }
  return dir;
}
const MIN = 'schema: open-safety/v0\nmachine:\n  id: m-1\n  name: Minimal\n';

test('manifest: minimal file loads with defaults', () => {
  const { value, diagnostics } = loadManifest(project({ 'machine.yaml': MIN }));
  assert.deepEqual(diagnostics, []);
  assert.ok(value);
  assert.equal(value.machine.id, 'm-1');
  assert.deepEqual(value.characteristics, {});
  assert.deepEqual(value.standards, []);
  assert.deepEqual(value.include, []);
  assert.deepEqual(value.packs, []);
});

test('manifest: accepts every key open-safety v0 writes (bench drill)', () => {
  const { value, diagnostics } = loadManifest(DEMO);
  assert.deepEqual(diagnostics, []);
  assert.ok(value);
  assert.equal(value.machine.id, 'bd-350');
  assert.equal(value.characteristics.rated_power_kw, 0.75);
  assert.deepEqual(value.include, ['safety']);
  assert.ok(value.standards.some((s) => s.ref === 'EN 60204-1:2018'));
  assert.equal(value.packs.length, 1);
});

test('manifest: wrong schema and unknown key', () => {
  const dir = project({ 'machine.yaml': MIN.replace('open-safety/v0', 'konform/v9') + 'colour: red\n' });
  const { value, diagnostics } = loadManifest(dir);
  assert.equal(value, null);
  const msgs = diagnostics.map((d) => `${d.severity} ${d.line} ${d.message}`).join('\n');
  assert.match(msgs, /error 1 unsupported schema "konform\/v9"/);
  assert.match(msgs, /note 5 machine.yaml key "colour" is not part of the contract/);
});

test('manifest: disciplines in machine.yaml is an error pointing at konform.yaml', () => {
  const { value, diagnostics } = loadManifest(project({ 'machine.yaml': MIN + 'disciplines: [electrical]\n' }));
  assert.equal(value, null);
  const e = diagnostics.find((d) => d.line === 5)!;
  assert.equal(e.severity, 'error');
  assert.match(e.message, /"disciplines" does not belong in machine.yaml: declare it in konform.yaml/);
  assert.equal(e.suggestion, 'move the line "disciplines: [...]" from machine.yaml to konform.yaml');
});

test('konform.yaml: disciplines, unknown discipline, default empty', () => {
  assert.deepEqual(loadKonformConfig(DEMO).value?.disciplines, ['electrical']);
  assert.deepEqual(loadKonformConfig(project({ 'konform.yaml': 'schema: konform/v0\n' })).value?.disciplines, []);
  const bad = loadKonformConfig(project({ 'konform.yaml': 'schema: konform/v0\ndisciplines: [electrical, hydraulics]\n' }));
  assert.equal(bad.value, null);
  assert.match(bad.diagnostics[0].message, /unknown discipline "hydraulics"/);
  assert.equal(bad.diagnostics[0].line, 2);
});

test('manifest: YAML errors carry a line; duplicate keys rejected', () => {
  const { diagnostics } = loadManifest(project({ 'machine.yaml': MIN + 'machine:\n  id: x\n' }));
  assert.equal(diagnostics[0].rule, 'CORE-MANIFEST-YAML');
  assert.equal(diagnostics[0].line, 5);
  assert.throws(() => parseYaml('a: &x 1\nb: *x\n'), /anchors and aliases/);
});

test('konform.yaml: packages and version ranges', () => {
  const { value } = loadKonformConfig(DEMO);
  assert.deepEqual(value?.packages, { electrical: '>=0.2.0 <0.3.0' });
  assert.ok(satisfies('0.1.0', '>=0.1.0 <0.2.0'));
  assert.ok(!satisfies('0.2.0', '>=0.1.0 <0.2.0'));
  assert.ok(satisfies('0.1.4', '^0.1.0'));
  assert.ok(!satisfies('0.2.0', '^0.1.0'));
  assert.ok(satisfies('1.3.0', '^1.2.0'));
  const bad = loadKonformConfig(project({ 'konform.yaml': 'schema: konform/v0\npackages:\n  electrical: latest\n' }));
  assert.equal(bad.value, null);
  assert.equal(bad.diagnostics[0].line, 3);
});

test('layout: declared discipline without its directory is an error; undeclared missing is fine', () => {
  const dir = project({ 'machine.yaml': MIN, 'konform.yaml': 'schema: konform/v0\ndisciplines: [electrical]\n' });
  const diags = checkLayout(dir, loadManifest(dir).value!, loadKonformConfig(dir).value!.disciplines);
  const missing = diags.filter((d) => d.rule === 'CORE-LAYOUT-MISSING-DIR');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].severity, 'error');
  assert.match(missing[0].message, /"electrical" is declared in konform.yaml but electrical\/ does not exist/);
  // safety/ is absent and not declared: no diagnostic about it
  assert.ok(!diags.some((d) => d.file?.startsWith('safety')));
});

test('layout: required files are errors, unknown files warnings, undeclared dirs notes', () => {
  const dir = copyProject();
  writeFileSync(join(dir, 'electrical', 'notes.txt'), 'x');
  writeFileSync(join(dir, 'random.bin'), 'x');
  mkdirSync(join(dir, 'cad'));
  rmSync(join(dir, 'electrical', 'circuits.yaml'));
  const diags = checkLayout(dir, loadManifest(dir).value!, ['electrical']);
  const by = (rule: string) => diags.filter((d) => d.rule === rule);
  assert.equal(by('CORE-LAYOUT-MISSING-FILE')[0].file, 'electrical/circuits.yaml');
  assert.equal(by('CORE-LAYOUT-MISSING-FILE')[0].severity, 'error');
  assert.deepEqual(by('CORE-LAYOUT-UNKNOWN-FILE').map((d) => [d.file, d.severity]), [['electrical/notes.txt', 'warning'], ['random.bin', 'warning']]);
  assert.equal(by('CORE-LAYOUT-UNDECLARED-DIR')[0].severity, 'note');
});

test('ids: prefix registry and owners', () => {
  assert.equal(ownerOf('SF-01'), 'open-safety');
  assert.equal(ownerOf('E-03'), 'open-safety');
  assert.equal(ownerOf('EL-12'), 'konform-electrical');
  assert.equal(ownerOf('BOM-1'), 'konform-bom');
  assert.equal(ownerOf('XY-1'), undefined);
});

test('ids: duplicate is an error, unknown prefix and foreign range only warnings', () => {
  const reg = newRegistry();
  define(reg, 'EL-01', { file: 'electrical/components.yaml', line: 3 }, 'konform-electrical');
  define(reg, 'EL-01', { file: 'electrical/components.yaml', line: 9 }, 'konform-electrical');
  define(reg, 'XY-01', { file: 'electrical/components.yaml', line: 15 }, 'konform-electrical');
  define(reg, 'PR-01', { file: 'electrical/components.yaml', line: 20 }, 'konform-electrical');
  define(reg, 'el1', { file: 'electrical/components.yaml', line: 25 }, 'konform-electrical');
  const diags = checkDefinitions(reg);
  const dup = diags.find((d) => d.rule === 'CORE-ID-DUPLICATE')!;
  assert.equal(dup.severity, 'error');
  assert.equal(dup.line, 9);
  assert.match(dup.message, /first defined at electrical\/components.yaml:3/);
  assert.equal(diags.find((d) => d.rule === 'CORE-ID-UNKNOWN-PREFIX')?.severity, 'warning');
  assert.equal(diags.find((d) => d.rule === 'CORE-ID-FOREIGN-RANGE')?.severity, 'warning');
  assert.equal(diags.find((d) => d.rule === 'CORE-ID-FORMAT')?.severity, 'error');
});

test('ids: unresolved references are warnings, with or without the neighbour’s output', () => {
  const reg = newRegistry();
  reference(reg, 'SF-01', 'EL-03', { file: 'electrical/components.yaml', line: 7 });
  reference(reg, 'ZZ-01', 'EL-03', { file: 'electrical/components.yaml', line: 8 });
  let diags = checkReferences(reg, new Set());
  assert.ok(diags.every((d) => d.severity === 'warning'));
  assert.match(diags[0].message, /no output from open-safety/);
  assert.match(diags[1].message, /unregistered prefix "ZZ-"/);
  define(reg, 'SF-02', { file: '.open-safety/model.json' }, 'open-safety');
  diags = checkReferences(reg, new Set(['open-safety']));
  assert.match(diags[0].message, /SF-01 is not defined by open-safety/);
  define(reg, 'SF-01', { file: '.open-safety/model.json' }, 'open-safety');
  assert.equal(checkReferences(reg, new Set(['open-safety'])).length, 1); // only ZZ-01 left
});

test('evidence: ok, checksum mismatch, missing file, unpinned, path outside the project', () => {
  const dir = copyProject();
  const file = 'evidence/BD-350-motor-datasheet.md';
  const sha = sha256File(join(dir, file));
  const at = { file: 'electrical/components.yaml', line: 12 };
  const r = checkEvidence(dir, [
    { subject: 'EL-01', ref: { file, sha256: sha }, at, by: 't' },
    { subject: 'EL-02', ref: { file, sha256: '0'.repeat(64) }, at, by: 't' },
    { subject: 'EL-03', ref: { file: 'evidence/nope.pdf' }, at, by: 't' },
    { subject: 'EL-04', ref: { file }, at, by: 't' },
    { subject: 'EL-05', ref: { file: '../../etc/passwd' }, at, by: 't' },
  ]);
  assert.deepEqual(r.nodes.map((n) => n.status), ['ok', 'mismatch', 'missing', 'unpinned', 'invalid-path']);
  assert.deepEqual(r.diagnostics.map((d) => [d.subject, d.severity, d.rule]), [
    ['EL-02', 'error', 'CORE-EVIDENCE-CHECKSUM'],
    ['EL-03', 'error', 'CORE-EVIDENCE-MISSING'],
    ['EL-04', 'note', 'CORE-EVIDENCE-UNPINNED'],
    ['EL-05', 'error', 'CORE-EVIDENCE-PATH'],
  ]);
  assert.match(r.diagnostics[0].message, new RegExp(`sha256 is ${sha}`));
});

test('evidence: editing the bench drill data sheet is caught by konform check data', () => {
  const dir = copyProject();
  edit(dir, 'evidence/BD-350-motor-datasheet.md', replaceOnce('0.75 kW', '0.55 kW'));
  const r = checkEvidence(dir, [{ subject: 'EL-01', ref: { file: 'evidence/BD-350-motor-datasheet.md', sha256: sha256File(join(DEMO, 'evidence/BD-350-motor-datasheet.md')) }, at: { file: 'x' }, by: 't' }]);
  assert.equal(r.nodes[0].status, 'mismatch');
});
