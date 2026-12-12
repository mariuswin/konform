// konform-electrical: check the declared plan against the reference tables and write
// the computed values. A check that the data cannot justify produces a note or a
// warning that says so, never a verdict.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkEvidence, define, hasErrors, reference, sortDiagnostics,
  type Diagnostic, type EvidenceNode, type MachineManifest, type Registry,
} from '../../core/src/index.ts';
import { ampacity, conventionalCurrent, minCrossSection, motorCurrent, resistivity, round, selectRating, voltageDrop, type Phases } from './calc.ts';
import { loadData, tableMetas, type ElectricalData, type InstallationMethod, type TableMeta } from './data.ts';
import { CIRCUITS_FILE, COMPONENTS_FILE, loadPlan, type Circuit, type Component, type Kind, type Supply } from './model.ts';

export const TOOL = 'konform-electrical';
export const VERSION: string = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version;
export const OUTPUT_SCHEMA = 'konform/electrical/v0';

export type CurrentBasis = 'nameplate' | 'computed' | 'lower-bound' | 'declared';

export interface CableResult {
  id: string;
  tag?: string;
  length_m: number;
  cross_section_mm2: number;
  installation: InstallationMethod | null;
  /** Iz from the table; null when the table cannot justify a value */
  iz_a: number | null;
  iz_basis: string;
  min_cross_section_mm2: number | null;
}

export interface CircuitResult {
  id: string;
  title?: string;
  file: string;
  line: number;
  load: string;
  design_current: { ib_a: number; basis: CurrentBasis; formula: string; assumptions: string[] } | null;
  protection: {
    id: string; kind: 'breaker' | 'fuse'; rated_current_a: number; characteristic?: string; class?: string;
    overload_setting_a?: number; conventional_current_a: number | null; smallest_preferred_rating_a: number | null;
  } | null;
  cables: CableResult[];
  /** null = not checked (reason in diagnostics) */
  coordination: { ib_le_in: boolean | null; in_le_iz: boolean | null; i2_le_limit: boolean | null; iz_min_a: number | null };
  voltage_drop: { volts: number; percent: number; limit_percent: number; within_limit: boolean; scope: string } | null;
}

export interface ElectricalOutput {
  schema: typeof OUTPUT_SCHEMA;
  tool: typeof TOOL;
  version: string;
  machine: string;
  ok: boolean;
  counts: { error: number; warning: number; note: number };
  data_sources: TableMeta[];
  supply: Supply | null;
  components: { id: string; kind: Kind; tag?: string; file: string; line: number }[];
  circuits: CircuitResult[];
  evidence: EvidenceNode[];
  diagnostics: Diagnostic[];
}

const NOT_CHECKED = [
  'minimum conductor cross-sections (EN 60204-1 Table 5): no data loaded',
  'automatic disconnection / fault loop impedance and short-circuit ratings (EN 60204-1 6.3, 7.2.10): no supply impedance declared, no data loaded',
  'motor starting current against the breaker tripping characteristic: no starting-current data',
  'ampacity derating for grouping of circuits: no data loaded',
  'cables shared by several circuits: each circuit is checked with its own current only, currents are not summed',
];

export function checkElectrical(root: string, manifest: MachineManifest, registry: Registry, data: ElectricalData = loadData()): ElectricalOutput {
  const diags: Diagnostic[] = [];
  const { plan, diagnostics: loadDiags } = loadPlan(root);
  diags.push(...loadDiags);
  const byId = new Map<string, Component>();
  for (const c of plan.components) {
    define(registry, c.id, { file: c.file, line: c.line }, TOOL);
    if (!byId.has(c.id)) byId.set(c.id, c);
    c.safety_functions.forEach((sf, i) => reference(registry, sf, c.id, { file: c.file, line: plan.componentsDoc?.lineOf(`${c.ptr}/safety_functions/${i}`) }));
  }
  for (const k of plan.circuits) {
    define(registry, k.id, { file: CIRCUITS_FILE, line: k.line }, TOOL);
    k.safety_functions.forEach((sf, i) => reference(registry, sf, k.id, { file: CIRCUITS_FILE, line: plan.circuitsDoc?.lineOf(`${k.ptr}/safety_functions/${i}`) }));
  }

  const used = new Set<string>();
  const usedTables = new Set<string>();
  const circuits: CircuitResult[] = [];
  if (plan.supply) {
    for (const k of plan.circuits) circuits.push(checkCircuit(k, plan.supply, byId, data, diags, used, usedTables, plan.circuitsDoc?.lineOf.bind(plan.circuitsDoc)));
    if (plan.supply.ambient_c === undefined) diags.push({ severity: 'note', rule: 'EL-AMBIENT-ASSUMED', file: CIRCUITS_FILE, line: plan.circuitsDoc?.lineOf('/supply'),
      message: `supply.ambient_c not declared: ampacity values assume ambient air of at most ${data.ampacity.conditions.ambient_c} °C`, suggestion: 'declare supply.ambient_c' });
  }

  for (const c of plan.components) {
    if (!used.has(c.id)) diags.push({ severity: 'note', rule: 'EL-COMPONENT-UNUSED', subject: c.id, file: c.file, line: c.line, message: `${c.id} (${c.kind}) is not part of any circuit; not checked` });
  }

  if (plan.components.some((c) => c.kind === 'contactor') && !plan.circuits.some((k) => byId.get(k.load)?.kind === 'psu')) diags.push({ severity: 'note', rule: 'EL-CONTROL-CIRCUIT-MISSING', file: CIRCUITS_FILE,
    message: 'no control circuit declared (no circuit with a psu load): the supply of contactor coils and safety relay is not checked', suggestion: 'declare the control supply (psu) and its protection once it is documented' });

  crossCheckManifest(manifest, plan.components, plan.supply, diags, plan.circuitsDoc?.lineOf('/supply'));

  for (const t of tableMetas(data)) {
    if (usedTables.has(t.table) && !t.verified) diags.push({ severity: 'note', rule: 'EL-DATA-UNVERIFIED', file: t.file,
      message: `results use reference values not yet verified against the standard (${t.table}); verify against ${t.verify_against ?? 'the cited source'}` });
  }
  for (const n of NOT_CHECKED) diags.push({ severity: 'note', rule: 'EL-NOT-CHECKED', message: `not checked: ${n}` });

  const ev = checkEvidence(root, plan.components.flatMap((c) => c.evidence.map((ref, i) => ({
    subject: c.id, ref, by: TOOL, at: { file: c.file, line: plan.componentsDoc?.lineOf(`${c.ptr}/evidence/${i}`) },
  }))));
  diags.push(...ev.diagnostics);

  const sorted = sortDiagnostics(diags);
  const counts = { error: 0, warning: 0, note: 0 };
  for (const d of sorted) counts[d.severity]++;
  return {
    schema: OUTPUT_SCHEMA, tool: TOOL, version: VERSION, machine: manifest.machine.id, ok: !hasErrors(sorted), counts,
    data_sources: tableMetas(data),
    supply: plan.supply,
    components: plan.components.map((c) => ({ id: c.id, kind: c.kind, ...(c.tag ? { tag: c.tag } : {}), file: c.file, line: c.line })),
    circuits,
    evidence: ev.nodes,
    diagnostics: sorted,
  };
}

function checkCircuit(k: Circuit, supply: Supply, byId: Map<string, Component>, data: ElectricalData, diags: Diagnostic[],
  used: Set<string>, usedTables: Set<string>, lineOf?: (p: string) => number): CircuitResult {
  const at = (ptr: string) => ({ file: CIRCUITS_FILE, line: lineOf?.(ptr) ?? k.line });
  const d = (severity: Diagnostic['severity'], rule: string, message: string, ptr = k.ptr, suggestion?: string, subject = k.id) =>
    diags.push({ severity, rule, subject, ...at(ptr), message, ...(suggestion ? { suggestion } : {}) });
  /** diagnostic about a component's own data: points at the component in components.yaml */
  const dc = (c: Component, severity: Diagnostic['severity'], rule: string, message: string, suggestion?: string) =>
    diags.push({ severity, rule, subject: c.id, file: c.file, line: c.line, message: `${message} (in circuit ${k.id})`, ...(suggestion ? { suggestion } : {}) });
  const res: CircuitResult = { id: k.id, ...(k.title ? { title: k.title } : {}), file: CIRCUITS_FILE, line: k.line, load: k.load,
    design_current: null, protection: null, cables: [], coordination: { ib_le_in: null, in_le_iz: null, i2_le_limit: null, iz_min_a: null }, voltage_drop: null };

  const get = (id: string, kinds: Kind[], ptr: string, role: string): Component | undefined => {
    if (!id) return undefined;
    used.add(id);
    const c = byId.get(id);
    if (!c) { d('error', 'EL-REF-UNKNOWN', `${k.id}: ${role} ${id} is not defined in ${COMPONENTS_FILE}`, ptr); return undefined; }
    if (!kinds.includes(c.kind)) { d('error', 'EL-REF-KIND', `${k.id}: ${role} ${id} is a ${c.kind}, expected ${kinds.join(' or ')}`, ptr); return undefined; }
    return c.invalid ? undefined : c;
  };

  // ---- design current Ib
  const load = get(k.load, ['motor', 'psu'], `${k.ptr}/load`, 'load');
  let motor: Component | undefined;
  if (load?.kind === 'motor') {
    motor = load;
    const p = load.f.rated_power_kw as number, u = load.f.rated_voltage_v as number, ph = load.f.phases as Phases;
    if (ph !== supply.phases) dc(load, 'error', 'EL-MOTOR-PHASES', `${load.id}: ${ph}-phase motor on a ${supply.phases}-phase supply`);
    if (u !== supply.voltage_v) dc(load, 'error', 'EL-MOTOR-VOLTAGE', `${load.id}: rated voltage ${u} V differs from supply ${supply.voltage_v} V`);
    const formula = ph === 3 ? 'I = P / (√3 · U · η · cos φ)' : 'I = P / (U · η · cos φ)';
    const eta = load.f.efficiency as number | undefined, pf = load.f.power_factor as number | undefined;
    // nameplate full-load current beats the power formula
    const nameplate = load.f.current_a as number | undefined;
    if (nameplate !== undefined) {
      const product = (p * 1000) / ((ph === 3 ? Math.sqrt(3) : 1) * u * nameplate);
      if (product > 1) dc(load, 'error', 'EL-MOTOR-NAMEPLATE', `${load.id}: nameplate current_a ${nameplate} A is below P/U = ${round(motorCurrent(p, u, ph), 2)} A (η·cos φ would be ${round(product, 2)} > 1); the nameplate data are inconsistent`);
      res.design_current = { ib_a: nameplate, basis: 'nameplate', formula: 'full-load current from the nameplate (current_a)', assumptions: [] };
      dc(load, 'note', 'EL-MOTOR-CURRENT-NAMEPLATE', `${load.id}: Ib from nameplate: ${nameplate} A (current_a); the power formula is not used`);
    } else if (eta !== undefined && pf !== undefined) {
      res.design_current = { ib_a: round(motorCurrent(p, u, ph, eta, pf), 3), basis: 'computed', formula, assumptions: [`η = ${eta}`, `cos φ = ${pf}`] };
      dc(load, 'note', 'EL-MOTOR-CURRENT-COMPUTED', `${load.id}: Ib = ${res.design_current.ib_a} A computed from power, voltage, efficiency and power factor; the nameplate current is authoritative`, 'add current_a from the nameplate');
    } else {
      const ib = round(motorCurrent(p, u, ph, eta ?? 1, pf ?? 1), 3);
      res.design_current = { ib_a: ib, basis: 'lower-bound', formula, assumptions: [`η = ${eta ?? '1 (not declared)'}`, `cos φ = ${pf ?? '1 (not declared)'}`] };
      dc(load, 'warning', 'EL-MOTOR-CURRENT-LOWER-BOUND', `${load.id}: no nameplate current and efficiency and/or power factor not declared; Ib = ${ib} A from P / U is a lower bound, the real full-load current is higher; add current_a from the nameplate`,
        'add current_a from the nameplate');
    }
    // overload protection of motors (EN 60204-1 7.3, reference data)
    usedTables.add(data.motorProtection.table);
    if (p > data.motorProtection.overload_protection_above_kw) {
      const prot = byId.get(k.protection);
      const hasOverload = prot?.kind === 'breaker' && prot.f.overload_setting_a !== undefined;
      if (!hasOverload && load.f.thermal_protector !== true) dc(load, 'warning', 'EL-MOTOR-OVERLOAD', `${load.id}: ${p} kW motor without overload protection (no overload_setting_a on the protective device, no thermal_protector on the motor); reference threshold ${data.motorProtection.overload_protection_above_kw} kW`);
    }
  } else if (load?.kind === 'psu') {
    const i = load.f.input_current_a as number | undefined;
    if (i === undefined) dc(load, 'warning', 'EL-PSU-CURRENT', `${load.id}: input_current_a not declared; the circuit cannot be sized`, 'declare input_current_a from the data sheet');
    else res.design_current = { ib_a: i, basis: 'declared', formula: 'input current from the data sheet', assumptions: [] };
  }
  const ib = res.design_current?.ib_a;

  // ---- protective device
  const prot = get(k.protection, ['breaker', 'fuse'], `${k.ptr}/protection`, 'protection');
  let inA: number | undefined, i2: number | null = null;
  if (prot) {
    usedTables.add(data.devices.table);
    const kind = prot.kind as 'breaker' | 'fuse';
    const rated = prot.f.rated_current_a as number;
    const setting = prot.f.overload_setting_a as number | undefined;
    const aM = kind === 'fuse' && prot.f.class === 'aM';
    inA = setting ?? rated;
    const series = kind === 'breaker' ? data.devices.breaker.rated_currents_a : data.devices.fuse_gG.rated_currents_a;
    if (setting !== undefined && setting > rated) d('error', 'EL-PROTECTION-SETTING', `${prot.id}: overload setting ${setting} A exceeds the rated current ${rated} A`, `${k.ptr}/protection`, undefined, prot.id);
    if (setting === undefined && !aM && !series.includes(rated)) d('note', 'EL-PROTECTION-RATING', `${prot.id}: ${rated} A is not in the preferred-rating series of the reference table`, `${k.ptr}/protection`, undefined, prot.id);
    i2 = aM ? null : setting !== undefined ? round(data.devices.breaker.conventional_trip_factor * setting, 3) : conventionalCurrent(data.devices, kind, rated) ?? null;
    if (i2 === null && !aM) d('warning', 'EL-PROTECTION-I2', `${prot.id}: no conventional operating current in the reference data for ${rated} A; I2 check not possible`, `${k.ptr}/protection`, undefined, prot.id);
    if (aM) d('warning', 'EL-FUSE-AM', `${prot.id}: aM fuses give short-circuit protection only; overload coordination not checked, a separate overload device is needed`, `${k.ptr}/protection`, undefined, prot.id);
    res.protection = { id: prot.id, kind, rated_current_a: rated, ...(typeof prot.f.characteristic === 'string' ? { characteristic: prot.f.characteristic } : {}),
      ...(typeof prot.f.class === 'string' ? { class: prot.f.class } : {}), ...(setting !== undefined ? { overload_setting_a: setting } : {}),
      conventional_current_a: i2 === null ? null : round(i2, 3), smallest_preferred_rating_a: ib !== undefined && setting === undefined ? selectRating(series, ib) ?? null : null };
    if (ib !== undefined && !aM) {
      res.coordination.ib_le_in = ib <= inA;
      if (ib > inA) d('error', 'EL-PROTECTION-UNDERSIZED', `${prot.id}: ${setting !== undefined ? 'overload setting' : 'rated current'} ${inA} A is below the design current Ib = ${ib} A (Ib ≤ In)`, `${k.ptr}/protection`,
        res.protection.smallest_preferred_rating_a ? `smallest preferred rating ≥ Ib: ${res.protection.smallest_preferred_rating_a} A` : undefined, prot.id);
    }
    if (aM) inA = undefined;
  }

  // ---- cables
  usedTables.add(data.ampacity.table);
  const amb = supply.ambient_c;
  const ambientOk = amb === undefined || amb <= data.ampacity.conditions.ambient_c;
  if (!ambientOk) d('warning', 'EL-AMBIENT-DERATING', `ambient ${amb} °C is above the table's ${data.ampacity.conditions.ambient_c} °C and no derating data is loaded; cable ampacity of ${k.id} not checked`, k.ptr);
  let izMin: number | null = null, izComplete = true;
  const rho = resistivity(data.voltageDrop);
  let dropV = 0, dropComplete = true;
  for (const cc of k.cables) {
    const cab = get(cc.cable, ['cable'], `${cc.ptr}/cable`, 'cable');
    if (!cab) { izComplete = false; dropComplete = false; continue; }
    const cs = cab.f.cross_section_mm2 as number;
    const method = (cab.f.installation as InstallationMethod | undefined) ?? null;
    const r: CableResult = { id: cab.id, ...(cab.tag ? { tag: cab.tag } : {}), length_m: cc.length_m, cross_section_mm2: cs, installation: method, iz_a: null, iz_basis: '', min_cross_section_mm2: null };
    res.cables.push(r);
    const cu = String(cab.f.material).toLowerCase() === 'cu', pvc = String(cab.f.insulation).toUpperCase() === 'PVC';
    if (!cu || !pvc) {
      r.iz_basis = `no reference table for ${cab.f.material}/${cab.f.insulation}`;
      d('warning', 'EL-CABLE-NO-TABLE', `${cab.id}: no ampacity data for ${cab.f.material}/${cab.f.insulation} (only Cu/PVC loaded); not checked`, `${cc.ptr}/cable`, undefined, cab.id);
      izComplete = false;
    } else if (!data.ampacity.rows.has(cs)) {
      r.iz_basis = `${cs} mm² is not a row of the reference table`;
      d('warning', 'EL-CABLE-SECTION-UNKNOWN', `${cab.id}: ${cs} mm² is not in the ampacity table (${[...data.ampacity.rows.keys()].join(', ')} mm²); not checked`, `${cc.ptr}/cable`, undefined, cab.id);
      izComplete = false;
    } else if (!ambientOk) {
      r.iz_basis = 'ambient above table conditions, no derating data';
      izComplete = false;
    } else {
      if (!method) d('warning', 'EL-CABLE-INSTALLATION', `${cab.id}: installation method not declared; using the lowest Iz over methods ${data.ampacity.methods.join(', ')}`, `${cc.ptr}/cable`, `declare installation: ${data.ampacity.methods.join(' | ')}`, cab.id);
      r.iz_a = ampacity(data.ampacity, cs, method ?? 'min')!;
      r.iz_basis = `${data.ampacity.table} ${cs} mm² ${method ?? 'lowest of ' + data.ampacity.methods.join('/')}, ${data.ampacity.conditions.loaded_conductors} loaded conductors, ${data.ampacity.conditions.ambient_c} °C`;
      if (supply.phases === 1) r.iz_basis += ' (single-phase: 2 loaded conductors, table value is conservative)';
      izMin = izMin === null ? r.iz_a : Math.min(izMin, r.iz_a);
      const need = Math.max(ib ?? 0, inA ?? 0, i2 !== null ? i2 / data.coordination.i2_limit_factor : 0);
      r.min_cross_section_mm2 = need > 0 ? minCrossSection(data.ampacity, need, method ?? 'min') ?? null : null;
      const sug = r.min_cross_section_mm2 ? `smallest cross-section in the table that satisfies the circuit: ${r.min_cross_section_mm2} mm²` : undefined;
      if (ib !== undefined && ib > r.iz_a) d('error', 'EL-CABLE-OVERLOADED', `${cab.id}: Iz = ${r.iz_a} A at ${cs} mm² is below the design current Ib = ${ib} A`, `${cc.ptr}/cable`, sug, cab.id);
      if (inA !== undefined && inA > r.iz_a) d('error', 'EL-CABLE-NOT-PROTECTED', `${cab.id}: ${cs} mm² (Iz = ${r.iz_a} A) is not protected by ${prot!.id} (In = ${inA} A > Iz)`, `${cc.ptr}/cable`, sug, cab.id);
      if (i2 !== null && i2 > data.coordination.i2_limit_factor * r.iz_a) d('error', 'EL-CABLE-I2', `${cab.id}: I2 = ${round(i2, 2)} A of ${prot!.id} exceeds ${data.coordination.i2_limit_factor} · Iz = ${round(data.coordination.i2_limit_factor * r.iz_a, 2)} A`, `${cc.ptr}/cable`, sug, cab.id);
    }
    if (ib !== undefined) dropV += voltageDrop(cc.length_m, ib, cs, supply.phases, rho);
  }
  if (izComplete && izMin !== null) {
    usedTables.add(data.coordination.table);
    res.coordination.iz_min_a = izMin;
    res.coordination.in_le_iz = inA !== undefined ? inA <= izMin : null;
    res.coordination.i2_le_limit = i2 !== null ? i2 <= data.coordination.i2_limit_factor * izMin : null;
  }

  // ---- voltage drop
  if (ib !== undefined && dropComplete && k.cables.length > 0) {
    usedTables.add(data.voltageDrop.table);
    const pct = (dropV / supply.voltage_v) * 100;
    const limit = data.voltageDrop.max_drop_percent;
    res.voltage_drop = { volts: round(dropV, 3), percent: round(pct, 3), limit_percent: limit, within_limit: pct <= limit,
      scope: `declared machine cables only (${k.cables.map((c) => c.cable).join(', ')}), resistive, conductor at ${data.voltageDrop.conductor_temperature_c} °C, Ib = ${ib} A` };
    if (pct > limit) d('error', 'EL-VOLTAGE-DROP', `${k.id}: voltage drop ${round(pct, 2)} % (${round(dropV, 2)} V) exceeds ${limit} % over the declared cables`, k.ptr, 'increase the cross-section or shorten the run');
    else d('note', 'EL-VOLTAGE-DROP-SCOPE', `${k.id}: voltage drop ${round(pct, 3)} % covers the declared machine cables only; the drop in the upstream installation counts against the same limit`, k.ptr);
  }

  // ---- switching devices and terminals
  k.switching.forEach((id, i) => {
    const c = get(id, ['contactor'], `${k.ptr}/switching/${i}`, 'switching device');
    if (!c || ib === undefined) return;
    const r = c.f.rated_current_ac3_a as number | undefined;
    if (r === undefined) d('warning', 'EL-CONTACTOR-RATING', `${c.id}: rated_current_ac3_a not declared; not checked against Ib = ${ib} A`, `${k.ptr}/switching/${i}`, undefined, c.id);
    else if (r < ib) d('error', 'EL-CONTACTOR-UNDERSIZED', `${c.id}: AC-3 rating ${r} A is below Ib = ${ib} A`, `${k.ptr}/switching/${i}`, undefined, c.id);
  });
  k.terminals.forEach((id, i) => {
    const t = get(id, ['terminal'], `${k.ptr}/terminals/${i}`, 'terminal');
    if (!t) return;
    const r = t.f.rated_current_a as number | undefined;
    if (r === undefined) d('warning', 'EL-TERMINAL-RATING', `${t.id}: rated_current_a not declared; not checked`, `${k.ptr}/terminals/${i}`, undefined, t.id);
    else if (ib !== undefined && r < ib) d('error', 'EL-TERMINAL-UNDERSIZED', `${t.id}: rated ${r} A is below Ib = ${ib} A`, `${k.ptr}/terminals/${i}`, undefined, t.id);
    const max = t.f.max_cross_section_mm2 as number | undefined;
    if (max !== undefined) for (const cr of res.cables) if (cr.cross_section_mm2 > max) d('error', 'EL-TERMINAL-SECTION', `${t.id}: takes at most ${max} mm², ${cr.id} is ${cr.cross_section_mm2} mm²`, `${k.ptr}/terminals/${i}`, undefined, t.id);
  });
  return res;
}

/** Compare machine.yaml characteristics (open-safety's free-text facts) with the plan. */
function crossCheckManifest(manifest: MachineManifest, components: Component[], supply: Supply | null, diags: Diagnostic[], supplyLine?: number) {
  const ch = manifest.characteristics;
  const motorsKw = components.filter((c) => c.kind === 'motor' && !c.invalid).reduce((s, c) => s + (c.f.rated_power_kw as number), 0);
  if (typeof ch.rated_power_kw === 'number' && motorsKw > 0 && Math.abs(ch.rated_power_kw - motorsKw) > 1e-9) diags.push({ severity: 'warning', rule: 'EL-MANIFEST-POWER', file: COMPONENTS_FILE,
    message: `motors total ${round(motorsKw, 3)} kW, machine.yaml characteristics.rated_power_kw says ${ch.rated_power_kw} kW` });
  if (supply && typeof ch.supply === 'string') {
    const v = /(\d+(?:\.\d+)?)\s*V\b/.exec(ch.supply);
    const ph = /single[- ]phase|1\s*~|1-ph/i.test(ch.supply) ? 1 : /three[- ]phase|3\s*~|3-ph/i.test(ch.supply) ? 3 : undefined;
    if (!v || ph === undefined) diags.push({ severity: 'note', rule: 'EL-MANIFEST-SUPPLY', file: 'machine.yaml', message: `cannot read voltage and phases from characteristics.supply "${ch.supply}"; not compared with ${CIRCUITS_FILE}` });
    else if (Number(v[1]) !== supply.voltage_v || ph !== supply.phases) diags.push({ severity: 'warning', rule: 'EL-MANIFEST-SUPPLY', file: CIRCUITS_FILE, line: supplyLine,
      message: `supply ${supply.voltage_v} V ${supply.phases}-phase differs from machine.yaml characteristics.supply "${ch.supply}"` });
  }
}
