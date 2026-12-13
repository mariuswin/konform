import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObj, loadManifest, newRegistry, parseSource, parseYaml } from '../packages/core/src/index.ts';
import { checkElectrical, loadBasis, loadPlan, loadReference, motorCurrent, REFERENCE_DIR, resistivity, voltageDrop } from '../packages/electrical/src/index.ts';
import type { Source } from '../packages/core/src/index.ts';
import { copyProject, DEMO, edit, replaceOnce } from './helpers.ts';

const ref = loadReference();
const runOn = (dir: string) => checkElectrical(dir, loadManifest(dir).value!, newRegistry(), ref);
const errors = (out: ReturnType<typeof runOn>) => out.diagnostics.filter((d) => d.severity === 'error');

test('reference tables: source, verified: false, marked non-normative', () => {
  for (const f of readdirSync(REFERENCE_DIR).filter((x) => x.endsWith('.yaml'))) {
    const text = readFileSync(join(REFERENCE_DIR, f), 'utf8');
    assert.match(text, /^# NON-NORMATIVE REFERENCE — plausibility warnings only/, f);
    const v = parseYaml(text).value;
    assert.ok(isObj(v), f);
    assert.ok(typeof v.source === 'string' && v.source.length > 20, `${f}: source`);
    assert.equal(v.verified, false, `${f}: never set verified: true without checking against the standard`);
  }
});

test('source shape check: clause needs standard and table/clause, manufacturer needs url or part number', () => {
  assert.deepEqual(parseSource({ kind: 'clause', ref: 'EN 60204-1:2018, Table 6' }).problems, []);
  assert.deepEqual(parseSource({ kind: 'clause', ref: 'IEC 60364-4-43:2008, 433.1' }).problems, []);
  assert.match(parseSource({ kind: 'clause', ref: 'EN 60204-1:2018' }).problems[0], /must have the shape "<standard>, <table\/clause>"/);
  assert.match(parseSource({ kind: 'clause', ref: 'Table 6' }).problems[0], /must have the shape/);
  assert.deepEqual(parseSource({ kind: 'manufacturer', ref: 'Breaker data sheet', part_number: 'XB-2C10' }).problems, []);
  assert.match(parseSource({ kind: 'manufacturer', ref: 'Breaker data sheet' }).problems[0], /url or part_number/);
  assert.deepEqual(parseSource({ kind: 'assumption', ref: 'typical value' }).problems, []);
  assert.match(parseSource({ kind: 'guess', ref: 'x' }).problems[0], /kind must be one of manufacturer, clause, assumption/);
  assert.deepEqual(parseSource(undefined).problems, ['no source']);
});

test('motor current: single- and three-phase formula', () => {
  assert.equal(Math.round(motorCurrent(0.75, 230, 1) * 100) / 100, 3.26);
  assert.ok(Math.abs(motorCurrent(0.75, 230, 1, 0.7, 0.9) - 750 / (230 * 0.63)) < 1e-9);
  assert.ok(Math.abs(motorCurrent(4, 400, 3, 0.85, 0.8) - 4000 / (Math.sqrt(3) * 400 * 0.68)) < 1e-9);
});

test('bench drill: numbers come from the declared values and carry their sources', () => {
  const out = runOn(DEMO);
  assert.equal(out.ok, true, JSON.stringify(errors(out)));
  const m = out.circuits.find((c) => c.id === 'EL-20')!;

  // Ib = 750 W / 230 V, lower bound; inputs cited (author's assumption from machine.yaml)
  assert.equal(m.design_current?.ib_a, 3.261);
  assert.equal(m.design_current?.basis, 'lower-bound');
  assert.equal(m.design_current?.inputs.rated_power_kw.source.kind, 'assumption');

  // Iz exactly as declared: EIG 2018 Fig. G21 (IEC 60364-5-52 table C.52.1), 2 PVC, B1 col. 6 / B2 col. 5
  assert.deepEqual(m.cables.map((c) => [c.id, c.cross_section_mm2, c.installation, c.iz_a?.value, c.iz_a?.source.kind]), [
    ['EL-05', 1.5, 'B1', 17, 'manufacturer'],
    ['EL-06', 1.5, 'B2', 15.5, 'manufacturer'],
  ]);
  assert.match(m.cables[0].iz_a!.source.ref, /Fig\. G21 on p\. G15 = table C\.52\.1 of IEC 60364-5-52: reference method B1, 2 PVC \(column 6\)/);
  assert.match(m.cables[0].iz_a!.source.ref, /not EN 60204-1 Table 6/);
  assert.match(m.cables[0].iz_a!.at, /^electrical\/design-basis\.yaml:\d+$/);
  assert.equal(m.coordination.iz_min_a, 15.5);

  // breaker: In and curve from the Schneider product page, I2 = 1.45 · In from IEC 60898-1:2002 cl. 8.8.2.3
  assert.equal(m.protection?.rated_current_a.value, 10);
  assert.equal(m.protection?.rated_current_a.source.kind, 'manufacturer');
  assert.equal(m.protection?.rated_current_a.source.part_number, 'A9F79210');
  assert.equal(m.protection?.i2_a?.value, 14.5);
  assert.equal(m.protection?.i2_a?.inputs.i2_factor.source.kind, 'clause');
  assert.match(m.protection!.i2_a!.inputs.i2_factor.source.ref, /IEC 60898-1:2002 cl\. 8\.8\.2\.3 .*current edition 2015 not checked/);
  assert.deepEqual([m.coordination.ib_le_in, m.coordination.ib_le_iz, m.coordination.in_le_iz, m.coordination.i2_le_limit], [true, true, true, true]);
  assert.match(m.coordination.i2_limit_factor!.source.ref, /To check: 433\.1/);

  // voltage drop from the declared conductor constants and limit
  const { basis } = loadBasis(DEMO);
  const c = basis.conductor!;
  const rho = resistivity(c.resistivity_ohm_mm2_per_m_20c.value, c.temperature_coefficient_per_k.value, c.temperature_c.value);
  assert.ok(Math.abs(m.voltage_drop!.volts - voltageDrop(2.0, 750 / 230, 1.5, 1, rho)) < 0.002);
  assert.equal(m.voltage_drop!.limit_percent?.value, 5);
  assert.equal(m.voltage_drop!.limit_percent?.source.kind, 'manufacturer');
  assert.match(m.voltage_drop!.limit_percent!.source.ref, /PDF p\. 59 \(printed p\. 56\), quoting IEC 60204-1 Clause 13\.5.*IEC 60204-1 itself not read/);
  assert.equal(m.voltage_drop!.within_limit, true);

  // one citation lists every value it backs
  assert.ok(out.citations.find((x) => /method B2/.test(x.source.ref))!.backs.some((b) => b.startsWith('Iz 1.5 mm² B2 = 15.5 A')));
});

test('shape check: every manufacturer / clause source in the example carries a URL or a clause number', () => {
  // A shape check only: it cannot tell whether the document was read (docs/sources.md).
  const { plan } = loadPlan(DEMO);
  const { basis } = loadBasis(DEMO);
  const sources: { where: string; s: Source }[] = [
    ...plan.components.flatMap((c) => [...(c.source ? [{ where: c.id, s: c.source }] : []), ...Object.entries(c.fieldSources).map(([k, s]) => ({ where: `${c.id}.${k}`, s }))]),
    ...basis.cited.map((c) => ({ where: c.what, s: c.source })),
  ];
  const read = sources.filter((x) => x.s.kind !== 'assumption');
  assert.equal(read.length, 5, read.map((x) => x.where).join(', '));
  for (const { where, s } of read) {
    const clauseNumber = s.kind === 'clause' && /\b(cl\.|clause|Table)\s*\d/i.test(s.ref);
    assert.ok(s.url || clauseNumber, `${where}: ${s.kind} source without URL or clause number`);
  }
  const kinds = runOn(DEMO).citations.map((x) => x.source.kind);
  assert.deepEqual([kinds.filter((k) => k !== 'assumption').length, kinds.filter((k) => k === 'assumption').length], [5, 5]);
});

test('bench drill: every assumption is named in a note', () => {
  const notes = runOn(DEMO).diagnostics.filter((d) => d.rule === 'EL-ASSUMPTION');
  assert.ok(notes.every((n) => n.severity === 'note'));
  const text = notes.map((n) => n.message).join('\n');
  assert.match(text, /author's assumption, not a cited source: coordination\.i2_limit_factor — "I2 ≤ 1\.45 Iz recalled/);
  assert.match(text, /EL-01 rated_power_kw/);
  assert.ok(!/EL-02|voltage_drop|Iz 1\.5 mm²/.test(text), 'cited values are not reported as assumptions');
});

test('no fallback: removing every design-basis section gives one missing-declaration error each', () => {
  const dir = copyProject();
  edit(dir, 'electrical/design-basis.yaml', (s) => s.slice(0, s.indexOf('coordination:')));
  edit(dir, 'electrical/design-basis.yaml', replaceOnce('installation: B2', 'installation: C'));
  const out = runOn(dir);
  const miss = out.diagnostics.filter((d) => d.rule === 'EL-DECLARATION-MISSING');
  assert.ok(miss.every((d) => d.severity === 'error'));
  assert.deepEqual(miss.map((d) => d.message.split(' — ')[0]).sort(), [
    'EL-06 (W2): no ampacity declared for 1.5 mm² installation B2',
    'conductor constants not declared',
    'coordination.i2_limit_factor not declared',
    'motor_protection.overload_required_above_kw not declared',
    'voltage_drop.limit_percent not declared',
  ]);
  const m = out.circuits[0];
  assert.equal(m.cables[1].iz_a, null);
  assert.equal(m.coordination.in_le_iz, null);
  assert.equal(m.voltage_drop, null);
  assert.ok(!out.diagnostics.some((d) => d.rule === 'EL-MOTOR-OVERLOAD'), 'no verdict without a declared threshold');
});

test('protective device without I2 is a missing declaration, never a table lookup', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', (s) => s.replace(/    i2_factor:\n      value: 1.45\n      source:\n        kind: clause\n        ref: [^\n]*\n        url: [^\n]*\n/, ''));
  const out = runOn(dir);
  const e = out.diagnostics.find((d) => d.rule === 'EL-DECLARATION-MISSING')!;
  assert.match(e.message, /EL-02 \(breaker Q1\): conventional operating current I2 not declared/);
  assert.match(e.suggestion!, /add i2_factor \(I2 \/ In\) or i2_a to EL-02/);
  assert.equal(out.circuits[0].protection?.i2_a, null);
  assert.equal(out.circuits[0].coordination.i2_le_limit, null);
});

test('a rating without a source is an error', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', (s) => s.replace(/    source:\n      kind: manufacturer\n      ref: "Schneider[^\n]*\n      part_number: A9F79210\n      url: [^\n]*\n/, ''));
  const e = runOn(dir).diagnostics.find((d) => d.rule === 'EL-SOURCE-MISSING')!;
  assert.equal(e.severity, 'error');
  assert.equal(e.message, 'EL-02 (breaker): no source for rated_current_a, characteristic');
});

test('invalid source on a design-basis entry is an error', () => {
  const dir = copyProject();
  edit(dir, 'electrical/design-basis.yaml', (s) => s.replace(/    kind: assumption\n    ref: "I2 ≤ 1.45 Iz[^\n]*\n/, '    kind: clause\n    ref: IEC 60364\n'));
  const e = runOn(dir).diagnostics.find((d) => d.rule === 'EL-BASIS-FIELD')!;
  assert.equal(e.severity, 'error');
  assert.match(e.message, /coordination: a clause source must have the shape "<standard>, <table\/clause>"/);
});

test('plausibility: far-off declared values warn, never fail', () => {
  const dir = copyProject();
  edit(dir, 'electrical/design-basis.yaml', replaceOnce('iz_a: 17', 'iz_a: 30'));
  edit(dir, 'electrical/components.yaml', replaceOnce('value: 1.45', 'value: 1.0'));
  edit(dir, 'electrical/design-basis.yaml', replaceOnce('limit_percent: 5', 'limit_percent: 10'));
  const out = runOn(dir);
  assert.equal(out.ok, true);
  const w = out.diagnostics.filter((d) => d.rule === 'EL-PLAUSIBILITY');
  assert.ok(w.every((d) => d.severity === 'warning'));
  assert.deepEqual(w.map((d) => d.message.split(' looks implausible')[0]).sort(), [
    'EL-02: declared I2 = 1 · In', 'declared 30 A for 1.5 mm² B1', 'declared voltage-drop limit 10 %']);
  assert.match(w.find((d) => d.message.startsWith('declared 30 A'))!.message, /122 % above the reference 13.5 A .*; check your source$/);
  // the declared value is what the check uses, not the reference
  assert.equal(out.circuits[0].cables[0].iz_a?.value, 30);
});

test('wrong cross-section: 0.75 mm² behind a 10 A breaker is an error citing the declared Iz', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('cross_section_mm2: 1.5\n    cores: 3', 'cross_section_mm2: 0.75\n    cores: 3'));
  edit(dir, 'electrical/design-basis.yaml', replaceOnce('ampacity:\n', 'ampacity:\n  - cross_section_mm2: 0.75\n    installation: B2\n    iz_a: 8.5\n    ambient_c: 30\n    source:\n      kind: assumption\n      ref: test value\n'));
  const out = runOn(dir);
  assert.equal(out.ok, false);
  const e = out.diagnostics.find((d) => d.rule === 'EL-CABLE-NOT-PROTECTED')!;
  assert.equal(e.subject, 'EL-06');
  assert.equal(e.message, 'EL-06: 0.75 mm² B2 (Iz = 8.5 A [assumption: test value]) is not protected by EL-02 (In = 10 A > Iz)');
  assert.match(e.suggestion!, /smallest declared cross-section \(B2\) that satisfies the circuit: 1.5 mm²/);
});

test('nameplate current_a beats the power formula: Ib from nameplate', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 5.2\n'));
  const out = runOn(dir);
  const m = out.circuits.find((c) => c.id === 'EL-20')!;
  assert.equal(m.design_current?.ib_a, 5.2);
  assert.equal(m.design_current?.basis, 'nameplate');
  assert.deepEqual(Object.keys(m.design_current!.inputs), ['current_a']);
  const note = out.diagnostics.find((d) => d.rule === 'EL-MOTOR-CURRENT-NAMEPLATE')!;
  assert.equal(note.severity, 'note');
  assert.match(note.message, /EL-01: Ib from nameplate: 5.2 A/);
  assert.ok(!out.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND'));
  edit(dir, 'electrical/components.yaml', replaceOnce('current_a: 5.2\n', 'current_a: 5.2\n    efficiency: 0.7\n    power_factor: 0.9\n'));
  assert.equal(runOn(dir).circuits[0].design_current?.ib_a, 5.2);
});

test('without current_a: power formula, and the warning names the fix', () => {
  const out = runOn(DEMO);
  const w = out.diagnostics.find((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND')!;
  assert.equal(w.severity, 'warning');
  assert.match(w.message, /Ib = 3.261 A from P \/ U is a lower bound.*add current_a from the nameplate/);
  assert.equal(w.suggestion, 'add current_a from the nameplate');
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    efficiency: 0.7\n    power_factor: 0.9\n'));
  const c = runOn(dir);
  assert.equal(c.circuits[0].design_current?.basis, 'computed');
  assert.equal(c.circuits[0].design_current?.ib_a, Math.round(motorCurrent(0.75, 230, 1, 0.7, 0.9) * 1000) / 1000);
  assert.ok(!c.diagnostics.some((d) => d.rule === 'EL-MOTOR-CURRENT-LOWER-BOUND'));
});

test('honest example: undocumented motor protection and control circuit are reported, not assumed', () => {
  const out = runOn(DEMO);
  assert.equal(out.diagnostics.find((d) => d.rule === 'EL-MOTOR-OVERLOAD')?.severity, 'warning');
  assert.equal(out.diagnostics.find((d) => d.rule === 'EL-CONTROL-CIRCUIT-MISSING')?.severity, 'note');
  assert.ok(!out.components.some((c) => c.kind === 'psu' || c.kind === 'fuse'));
});

test('undersized breaker and contactor are errors', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 5.2\n'));
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_current_a: 10', 'rated_current_a: 4'));
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_current_ac3_a: 9', 'rated_current_ac3_a: 3'));
  assert.deepEqual(errors(runOn(dir)).map((d) => d.rule).sort(), ['EL-CONTACTOR-UNDERSIZED', 'EL-PROTECTION-UNDERSIZED']);
});

test('physically impossible nameplate (η·cos φ > 1) is an error', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1\n', 'phases: 1\n    current_a: 2\n'));
  assert.ok(runOn(dir).diagnostics.some((d) => d.rule === 'EL-MOTOR-NAMEPLATE' && d.severity === 'error'));
});

test('undeclared supply ambient: note that the declared Iz holds only up to its ambient', () => {
  const notes = runOn(DEMO).diagnostics.filter((d) => d.rule === 'EL-AMBIENT-UNDECLARED');
  assert.deepEqual(notes.map((d) => [d.severity, d.subject]), [['note', 'EL-05'], ['note', 'EL-06']]);
  assert.match(notes[0].message, /holds only up to 30 °C ambient/);
});

test('ambient above the declared Iz conditions: warning, no verdict', () => {
  const dir = copyProject();
  edit(dir, 'electrical/circuits.yaml', replaceOnce('  # ambient_c: not documented for the BD-350; the declared Iz holds up to 30 °C\n', '  ambient_c: 55\n'));
  const out = runOn(dir);
  assert.equal(out.ok, true);
  assert.ok(out.diagnostics.some((d) => d.rule === 'EL-AMBIENT-ABOVE-DECLARED' && d.severity === 'warning'));
  assert.ok(out.circuits[0].cables.every((cb) => cb.iz_a === null));
  assert.equal(out.circuits[0].coordination.in_le_iz, null);
});

test('three-phase motor on the single-phase supply is an error at the motor', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('phases: 1', 'phases: 3'));
  const e = runOn(dir).diagnostics.find((d) => d.rule === 'EL-MOTOR-PHASES')!;
  assert.equal(e.file, 'electrical/components.yaml');
  assert.equal(e.line, 7);
});

test('field validation: wrong types are errors with lines, unknown fields warnings', () => {
  const dir = copyProject();
  edit(dir, 'electrical/components.yaml', replaceOnce('rated_power_kw: 0.75', 'rated_power_kw: "0.75"\n    colour: grey'));
  const out = runOn(dir);
  const t = out.diagnostics.find((d) => d.rule === 'EL-COMPONENT-FIELD' && d.severity === 'error')!;
  assert.match(t.message, /EL-01: "rated_power_kw" must be a positive number/);
  assert.equal(t.line, 11);
  assert.ok(out.diagnostics.some((d) => d.severity === 'warning' && /field "colour" is not known/.test(d.message)));
});
