import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROKEN, copyProject, FIXTURES, edit, konform, replaceOnce, writeOpenSafetyModel } from './helpers.ts';

test('check: bench drill exits 0 and writes .konform/out/electrical.json', () => {
  const dir = copyProject();
  const r = konform('check', dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK {2}0 error\(s\), 8 warning\(s\), 17 note\(s\)/);
  // citations and the assumption note are visible
  assert.match(r.stdout, /EL-05 W1 1.5 mm² B1 0.8 m: Iz 17 A\[\d\]/);
  assert.match(r.stdout, /\[\d\] manufacturer: Schneider Electric, Electrical Installation Guide 2018, Fig\. G21 on p\. G15 = table C\.52\.1 of IEC 60364-5-52: reference method B1, 2 PVC \(column 6\), copper 1\.5 mm² = 17 A.*\n {6}backs: Iz 1.5 mm² B1 = 17 A/);
  assert.match(r.stdout, /\[\d\] clause: IEC 60898-1:2002 cl\. 8\.8\.2\.3/);
  assert.match(r.stdout, /Citations: 5 declared as read \(4 manufacturer, 1 clause; konform checks their shape, not that they were read\), 5 are assumptions/);
  assert.match(r.stdout, /note {5}EL-ASSUMPTION {2}author's assumption, not a cited source: coordination\.i2_limit_factor/);
  assert.match(r.stdout, /electrical\/components.yaml:7 {2}warning {2}EL-MOTOR-CURRENT-LOWER-BOUND/);
  assert.match(r.stdout, /Ib 3.261 A \(lower-bound/);
  assert.ok(existsSync(join(dir, '.konform', 'out', 'core.json')));
});

test('electrical.json shape', () => {
  const dir = copyProject();
  assert.equal(konform('check', dir).status, 0);
  const j = JSON.parse(readFileSync(join(dir, '.konform', 'out', 'electrical.json'), 'utf8'));
  assert.deepEqual(Object.keys(j), ['schema', 'tool', 'version', 'machine', 'ok', 'counts', 'supply', 'components', 'circuits', 'citations', 'evidence', 'reference_tables', 'diagnostics']);
  assert.equal(j.schema, 'konform/electrical/v1');
  assert.equal(j.tool, 'konform-electrical');
  assert.equal(j.machine, 'bd-350');
  assert.equal(j.ok, true);
  assert.deepEqual(j.supply, { voltage_v: 230, phases: 1, frequency_hz: 50, earthing: 'TN-S' });
  assert.equal(j.components.length, 7);
  assert.deepEqual(j.circuits.map((c: { id: string }) => c.id), ['EL-20']);
  const c = j.circuits[0];
  assert.deepEqual(Object.keys(c), ['id', 'title', 'file', 'line', 'load', 'design_current', 'protection', 'cables', 'devices', 'coordination', 'voltage_drop']);
  assert.deepEqual(Object.keys(c.voltage_drop), ['volts', 'percent', 'limit_percent', 'within_limit', 'resistivity', 'scope']);
  // every number used carries { value, source, at }
  const cited = [c.protection.rated_current_a, c.cables[0].iz_a, c.coordination.i2_limit_factor, c.voltage_drop.limit_percent, ...Object.values(c.design_current.inputs)];
  for (const v of cited as { value: unknown; source: { kind: string; ref: string }; at: string }[]) {
    assert.ok(['manufacturer', 'clause', 'assumption'].includes(v.source.kind));
    assert.ok(v.source.ref.length > 0);
    assert.match(v.at, /^electrical\/(components|design-basis)\.yaml:\d+$/);
  }
  assert.deepEqual(Object.keys(j.citations[0]), ['n', 'source', 'backs']);
  for (const t of j.reference_tables) {
    assert.equal(t.verified, false);
    assert.equal(t.use, 'plausibility-only');
  }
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
  assert.match(r.stdout, /electrical\/components.yaml:35 {2}error {4}CORE-ID-DUPLICATE {2}duplicate ID EL-02 \(first defined at electrical\/components.yaml:16\)/);
  assert.match(r.stdout, /error {4}EL-CABLE-NOT-PROTECTED {2}EL-03: 0.75 mm² B2 \(Iz = 8.5 A \[clause: EN 60204-1:2018, Table 6\]\) is not protected by EL-02/);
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
  assert.match(r.stdout, /CORE-LAYOUT-MISSING-DIR {2}discipline "electrical" is declared in konform.yaml but electrical\/ does not exist/);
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
  edit(dir, 'konform.yaml', replaceOnce('>=0.2.0 <0.3.0', '^0.3.0'));
  const r = konform('check', dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /konform.yaml:4 {2}error {4}CORE-KONFORM-VERSION/);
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

test('fixture missing-declaration: exit 1 with the exact missing-value message', () => {
  const r = konform('check', copyProject(join(FIXTURES, 'missing-declaration')));
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes('electrical/components.yaml:27  error    EL-DECLARATION-MISSING  EL-03 (W2): no ampacity declared for 1.5 mm² installation B2 — needed for Iz in circuit EL-20\n'
    + '    → add to electrical/design-basis.yaml under ampacity: - { cross_section_mm2: 1.5, installation: B2, iz_a: <A>, ambient_c: <°C>, source: { kind: clause | manufacturer | assumption, ref: "…" } }\n'), r.stdout);
  assert.match(r.stdout, /FAILED {2}1 error\(s\)/);
});

test('fixture implausible-ampacity: plausibility warning, exit 0', () => {
  const r = konform('check', copyProject(join(FIXTURES, 'implausible-ampacity')));
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /electrical\/design-basis.yaml:3 {2}warning {2}EL-PLAUSIBILITY {2}declared 30 A for 1.5 mm² B2 looks implausible: 129 % above the reference 13.1 A \(PVC\/Cu, 40 °C\); check your source/);
  assert.match(r.stdout, /OK {2}0 error\(s\), 1 warning\(s\)/);
  assert.match(r.stdout, /EL-03 W2 1.5 mm² B2 1.5 m: Iz 30 A/);
});

test('fixture assumption-source: the assumption is a note in the output and in electrical.json', () => {
  const dir = copyProject(join(FIXTURES, 'assumption-source'));
  const r = konform('check', dir);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /electrical\/components.yaml:16 {2}note {5}EL-ASSUMPTION {2}author's assumption, not a cited source: EL-02 rated_current_a, EL-02 characteristic, EL-02 i2_factor — "typical C10 miniature circuit breaker, no part selected yet"/);
  const j = JSON.parse(readFileSync(join(dir, '.konform', 'out', 'electrical.json'), 'utf8'));
  assert.ok(j.diagnostics.some((d: { rule: string; severity: string }) => d.rule === 'EL-ASSUMPTION' && d.severity === 'note'));
  assert.equal(j.circuits[0].protection.rated_current_a.source.kind, 'assumption');
});
