import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROKEN, copyProject, edit, konform, replaceOnce, writeOpenSafetyModel } from './helpers.ts';

test('check: bench drill exits 0 and writes .konform/out/electrical.json', () => {
  const dir = copyProject();
  const r = konform('check', dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK {2}0 error\(s\), 8 warning\(s\), 13 note\(s\)/);
  assert.match(r.stdout, /electrical\/components.yaml:5 {2}warning {2}EL-MOTOR-CURRENT-LOWER-BOUND/);
  assert.match(r.stdout, /Ib 3.261 A \(lower-bound/);
  assert.ok(existsSync(join(dir, '.konform', 'out', 'core.json')));
});

test('electrical.json shape', () => {
  const dir = copyProject();
  assert.equal(konform('check', dir).status, 0);
  const j = JSON.parse(readFileSync(join(dir, '.konform', 'out', 'electrical.json'), 'utf8'));
  assert.deepEqual(Object.keys(j), ['schema', 'tool', 'version', 'machine', 'ok', 'counts', 'data_sources', 'supply', 'components', 'circuits', 'evidence', 'diagnostics']);
  assert.equal(j.schema, 'konform/electrical/v0');
  assert.equal(j.tool, 'konform-electrical');
  assert.equal(j.machine, 'bd-350');
  assert.equal(j.ok, true);
  assert.deepEqual(j.supply, { voltage_v: 230, phases: 1, frequency_hz: 50, earthing: 'TN-S', ambient_c: 35 });
  assert.equal(j.components.length, 7);
  assert.deepEqual(j.circuits.map((c: { id: string }) => c.id), ['EL-20']);
  const c = j.circuits[0];
  assert.deepEqual(Object.keys(c), ['id', 'title', 'file', 'line', 'load', 'design_current', 'protection', 'cables', 'coordination', 'voltage_drop']);
  assert.deepEqual(Object.keys(c.voltage_drop), ['volts', 'percent', 'limit_percent', 'within_limit', 'scope']);
  for (const t of j.data_sources) assert.deepEqual(Object.keys(t).slice(0, 4), ['table', 'file', 'source', 'verified']);
  assert.deepEqual(j.evidence.map((e: { subject: string; status: string }) => [e.subject, e.status]), [['EL-01', 'ok']]);
  for (const d of j.diagnostics) {
    assert.ok(['error', 'warning', 'note'].includes(d.severity));
    assert.equal(typeof d.rule, 'string');
    assert.equal(typeof d.message, 'string');
  }
  assert.equal(j.counts.error, 0);
});

test('check: broken fixture (duplicate ID, wrong cross-section) exits 1 with the right messages', () => {
  const dir = copyProject(BROKEN);
  const r = konform('check', dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /electrical\/components.yaml:27 {2}error {4}CORE-ID-DUPLICATE {2}duplicate ID EL-02 \(first defined at electrical\/components.yaml:11\)/);
  assert.match(r.stdout, /error {4}EL-CABLE-NOT-PROTECTED {2}EL-03: 0.75 mm² \(Iz = 8.5 A\) is not protected by EL-02/);
  assert.match(r.stdout, /FAILED {2}3 error\(s\)/);
  const j = JSON.parse(readFileSync(join(dir, '.konform', 'out', 'electrical.json'), 'utf8'));
  assert.equal(j.ok, false);
  assert.ok(j.diagnostics.some((d: { rule: string }) => d.rule === 'CORE-ID-DUPLICATE'));
});

test('check: missing discipline directory exits 1', () => {
  const dir = copyProject();
  rmSync(join(dir, 'electrical'), { recursive: true });
  const r = konform('check', dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /CORE-LAYOUT-MISSING-DIR {2}discipline "electrical" is declared in machine.yaml but electrical\/ does not exist/);
});

test('check: open-safety output present resolves SF references; a missing SF stays a warning', () => {
  const dir = copyProject();
  writeOpenSafetyModel(dir, { safetyFunctions: ['SF-01'] });
  const r = konform('check', dir, '--json');
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.core.open_safety_output, '.open-safety/model.json');
  const unresolved = j.electrical.diagnostics.filter((d: { rule: string }) => d.rule === 'CORE-ID-UNRESOLVED');
  assert.ok(unresolved.length > 0);
  assert.ok(unresolved.every((d: { subject: string; severity: string; message: string }) => d.subject === 'SF-02' && d.severity === 'warning' && /not defined by open-safety/.test(d.message)));
});

test('check: konform.yaml version range that excludes the package is an error', () => {
  const dir = copyProject();
  edit(dir, 'konform.yaml', replaceOnce('>=0.1.0 <0.2.0', '^0.3.0'));
  const r = konform('check', dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /konform.yaml:3 {2}error {4}CORE-KONFORM-VERSION/);
});

test('ids: registry per prefix; duplicates exit 1', () => {
  const ok = konform('ids', copyProject());
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /EL- {2}electrical item, konform-electrical/);
  assert.match(ok.stdout, /EL-20 {4}electrical\/circuits.yaml:12/);
  assert.match(ok.stdout, /EL-03 → SF-01 {2}unresolved/);
  const bad = konform('ids', copyProject(BROKEN));
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /EL-02 .*DUPLICATE/);
});

test('init: creates a project that checks clean, never overwrites', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'konform-init-')), 'Lathe 200');
  const r = konform('init', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(dir, 'machine.yaml'), 'utf8'), /id: lathe-200/);
  const c = konform('check', dir);
  assert.equal(c.status, 0, c.stdout);
  assert.match(c.stdout, /OK {2}0 error\(s\), 0 warning\(s\)/);
  assert.equal(konform('init', dir).status, 2);
});

test('usage errors exit 2', () => {
  assert.equal(konform().status, 2);
  assert.equal(konform('check').status, 2);
  assert.equal(konform('frobnicate', '.').status, 2);
  assert.equal(konform('check', '/nonexistent/konform').status, 2);
});
