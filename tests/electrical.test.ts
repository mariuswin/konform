import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadManifest, newRegistry, parseYaml, isObj } from '../packages/core/src/index.ts';
import {
  ampacity, checkElectrical, conventionalCurrent, DATA_DIR, loadData, minCrossSection, motorCurrent, resistivity, selectRating, voltageDrop,
} from '../packages/electrical/src/index.ts';
import { copyProject, DEMO, edit, replaceOnce } from './helpers.ts';

const data = loadData();
const runOn = (dir: string) => checkElectrical(dir, loadManifest(dir).value!, newRegistry(), data);

test('every data table has a source and a verified flag; none claims to be verified yet', () => {
  for (const f of readdirSync(DATA_DIR)) {
    const v = parseYaml(readFileSync(join(DATA_DIR, f), 'utf8')).value;
    assert.ok(isObj(v), f);
    assert.equal(typeof v.source, 'string', `${f}: source`);
    assert.ok((v.source as string).length > 20, `${f}: source must say where the numbers come from`);
    assert.equal(v.verified, false, `${f}: verified flag (flip only after checking against the standard)`);
  }
});

test('motor current: single- and three-phase formula', () => {
  assert.equal(Math.round(motorCurrent(0.75, 230, 1) * 100) / 100, 3.26);
  assert.ok(Math.abs(motorCurrent(0.75, 230, 1, 0.7, 0.9) - 750 / (230 * 0.63)) < 1e-9);
  assert.ok(Math.abs(motorCurrent(4, 400, 3, 0.85, 0.8) - 4000 / (Math.sqrt(3) * 400 * 0.68)) < 1e-9);
});

test('table lookups: ampacity, minimum cross-section, ratings, I2', () => {
  assert.equal(ampacity(data.ampacity, 1.5, 'B1'), data.ampacity.rows.get(1.5)!.B1);
  assert.equal(ampacity(data.ampacity, 1.5, 'min'), Math.min(...Object.values(data.ampacity.rows.get(1.5)!)));
  assert.equal(ampacity(data.ampacity, 1.2, 'B1'), undefined);
  assert.equal(minCrossSection(data.ampacity, 10, 'B1'), 1);
  assert.equal(selectRating(data.devices.breaker.rated_currents_a, 3.26), 6);
  assert.equal(conventionalCurrent(data.devices, 'breaker', 10), 10 * data.devices.breaker.conventional_trip_factor);
  assert.equal(conventionalCurrent(data.devices, 'fuse', 2), 2 * 2.1);
  assert.equal(conventionalCurrent(data.devices, 'fuse', 10), 10 * 1.9);
  assert.equal(conventionalCurrent(data.devices, 'fuse', 16), 16 * 1.6);
});

test('bench drill: 0.75 kW 230 V single-phase spindle circuit, computed against the data tables', () => {
  const out = runOn(DEMO);
  assert.equal(out.ok, true, JSON.stringify(out.diagnostics.filter((d) => d.severity === 'error')));
  const m = out.circuits.find((c) => c.id === 'EL-20')!;

  // Ib: 750 W / 230 V = 3.26 A, flagged as a lower bound (η, cos φ not declared)
  assert.equal(m.design_current?.ib_a, 3.261);
  assert.equal(m.design_current?.basis, 'lower-bound');
  assert.ok(out.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND' && d.severity === 'warning' && d.file === 'electrical/components.yaml'));

  // cross-sections: Iz straight from the table rows
  assert.deepEqual(m.cables.map((c) => [c.id, c.cross_section_mm2, c.installation, c.iz_a]), [
    ['EL-05', 1.5, 'B1', data.ampacity.rows.get(1.5)!.B1],
    ['EL-06', 1.5, 'B2', data.ampacity.rows.get(1.5)!.B2],
  ]);
  assert.equal(m.coordination.iz_min_a, data.ampacity.rows.get(1.5)!.B2);
  // smallest table cross-section for In = 10 A at B2
  assert.equal(m.cables[1].min_cross_section_mm2, minCrossSection(data.ampacity, 10, 'B2'));

  // breaker: declared C10, smallest preferred ≥ Ib is 6 A, I2 = 1.45 · 10
  assert.equal(m.protection?.rated_current_a, 10);
  assert.equal(m.protection?.smallest_preferred_rating_a, 6);
  assert.equal(m.protection?.conventional_current_a, 14.5);
  assert.deepEqual([m.coordination.ib_le_in, m.coordination.in_le_iz, m.coordination.i2_le_limit], [true, true, true]);

  // voltage drop: 2 · L · I · ρ70 / A over 0.8 m + 1.2 m
  const rho = resistivity(data.voltageDrop);
  const expected = voltageDrop(2.0, 750 / 230, 1.5, 1, rho);
  assert.ok(Math.abs(rho - 0.017241 * (1 + 0.00393 * 50)) < 1e-12);
  assert.ok(Math.abs(m.voltage_drop!.volts - expected) < 0.002, `${m.voltage_drop!.volts} vs ${expected}`);
  assert.equal(m.voltage_drop!.limit_percent, data.voltageDrop.max_drop_percent);
  assert.equal(m.voltage_drop!.within_limit, true);
});

test('bench drill: every table used is reported as unverified reference data', () => {
  const out = runOn(DEMO);
  const notes = out.diagnostics.filter((d) => d.rule === 'EL-DATA-UNVERIFIED');
  assert.equal(notes.length, out.data_sources.length);
  assert.ok(notes.every((n) => n.severity === 'note'));
  assert.ok(out.data_sources.every((t) => t.source && t.verified === false));
});

test('wrong cross-section: 0.75 mm² behind a 10 A breaker is an error with a suggestion', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('cross_section_mm2: 1.5\n    cores: 3', 'cross_section_mm2: 0.75\n    cores: 3'));
  const out = runOn(dir);
  assert.equal(out.ok, false);
  const e = out.diagnostics.find((d) => d.rule === 'EL-CABLE-NOT-PROTECTED')!;
  assert.equal(e.severity, 'error');
  assert.equal(e.subject, 'EL-06');
  assert.equal(e.file, 'electrical/circuits.yaml');
  assert.match(e.message, /0.75 mm² \(Iz = 8.5 A\) is not protected by EL-02 \(In = 10 A > Iz\)/);
  assert.match(e.suggestion!, /1 mm²/);
});

test('nameplate current_a beats the power formula: Ib from nameplate', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 5.2\n'));
  const out = runOn(dir);
  const m = out.circuits.find((c) => c.id === 'EL-20')!;
  assert.deepEqual(m.design_current, { ib_a: 5.2, basis: 'nameplate', formula: 'full-load current from the nameplate (current_a)', assumptions: [] });
  const note = out.diagnostics.find((d) => d.rule === 'EL-MOTOR-CURRENT-NAMEPLATE')!;
  assert.equal(note.severity, 'note');
  assert.match(note.message, /EL-01: Ib from nameplate: 5.2 A/);
  assert.ok(!out.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND'));
  // the nameplate also wins over declared efficiency and power factor
  edit(dir, 'electrical/components.yaml', replaceOnce('current_a: 5.2\n', 'current_a: 5.2\n    efficiency: 0.7\n    power_factor: 0.9\n'));
  assert.equal(runOn(dir).circuits[0].design_current?.ib_a, 5.2);
});

test('without current_a: power formula, and the warning names the fix', () => {
  const out = runOn(DEMO);
  const w = out.diagnostics.find((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND')!;
  assert.equal(w.severity, 'warning');
  assert.equal(w.subject, 'EL-01');
  assert.match(w.message, /Ib = 3.261 A from P \/ U is a lower bound.*add current_a from the nameplate/);
  assert.equal(w.suggestion, 'add current_a from the nameplate');
  assert.ok(!out.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-NAMEPLATE'));

  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    efficiency: 0.7\n    power_factor: 0.9\n'));
  const c = runOn(dir);
  assert.equal(c.circuits[0].design_current?.basis, 'computed');
  assert.equal(c.circuits[0].design_current?.ib_a, Math.round(motorCurrent(0.75, 230, 1, 0.7, 0.9) * 1000) / 1000);
  assert.match(c.diagnostics.find((d) => d.rule === 'EL-MOTOR-CURRENT-COMPUTED')!.suggestion!, /add current_a from the nameplate/);
  assert.ok(!c.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND'));
});

test('honest example: undocumented motor protection and control circuit are reported, not assumed', () => {
  const out = runOn(DEMO);
  assert.equal(out.ok, true);
  const ov = out.diagnostics.find((d) => d.rule === 'EL-MOTOR-OVERLOAD')!;
  assert.equal(ov.severity, 'warning');
  assert.equal(ov.subject, 'EL-01');
  assert.equal(out.diagnostics.find((d) => d.rule === 'EL-CONTROL-CIRCUIT-MISSING')?.severity, 'note');
  assert.deepEqual(out.circuits.map((c) => c.id), ['EL-20']);
  assert.ok(!out.components.some((c) => c.kind === 'psu' || c.kind === 'fuse'));
});

test('undersized breaker and contactor are errors', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 5.2\n'));
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_current_a: 10', 'rated_current_a: 4'));
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_current_ac3_a: 9', 'rated_current_ac3_a: 3'));
  const rules = runOn(dir).diagnostics.filter((d) => d.severity === 'error').map((d) => d.rule).sort();
  assert.deepEqual(rules, ['EL-CONTACTOR-UNDERSIZED', 'EL-PROTECTION-UNDERSIZED']);
});

test('physically impossible nameplate (η·cos φ > 1) is an error', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 2\n'));
  assert.ok(runOn(dir).diagnostics.some((d) => d.rule === 'EL-MOTOR-NAMEPLATE' && d.severity === 'error'));
});

test('no data, no verdict: unknown cross-section, other insulation, hot ambient give warnings', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('cross_section_mm2: 1.5\n    cores: 3', 'cross_section_mm2: 1.2\n    cores: 3'));
  edit(dir, 'electrical/components.yaml', replaceOnce('cross_section_mm2: 1.5\n    material: Cu\n    insulation: PVC', 'cross_section_mm2: 1.5\n    material: Cu\n    insulation: XLPE'));
  let out = runOn(dir);
  assert.equal(out.ok, true);
  assert.equal(out.diagnostics.find((d) => d.rule === 'EL-CABLE-SECTION-UNKNOWN')?.severity, 'warning');
  assert.equal(out.diagnostics.find((d) => d.rule === 'EL-CABLE-NO-TABLE')?.severity, 'warning');
  assert.equal(out.circuits[0].coordination.in_le_iz, null);

  edit(dir, 'electrical/circuits.yaml', replaceOnce('ambient_c: 35', 'ambient_c: 55'));
  out = runOn(dir);
  assert.ok(out.diagnostics.some((d) => d.rule === 'EL-AMBIENT-DERATING' && d.severity === 'warning'));
  assert.ok(out.circuits.every((c) => c.cables.every((cb) => cb.iz_a === null)));
});

test('three-phase motor on the single-phase supply is an error at the motor', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1', 'phases: 3'));
  const e = runOn(dir).diagnostics.find((d) => d.rule === 'EL-MOTOR-PHASES')!;
  assert.equal(e.file, 'electrical/components.yaml');
  assert.equal(e.line, 5);
});

test('field validation: wrong types are errors with lines, unknown fields warnings', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_power_kw: 0.75', 'rated_power_kw: "0.75"\n    colour: grey'));
  const out = runOn(dir);
  const t = out.diagnostics.find((d) => d.rule === 'EL-COMPONENT-FIELD' && d.severity === 'error')!;
  assert.match(t.message, /EL-01: "rated_power_kw" must be a positive number/);
  assert.equal(t.line, 9);
  assert.ok(out.diagnostics.some((d) => d.severity === 'warning' && /field "colour" is not known/.test(d.message)));
});
