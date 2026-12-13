// konform-electrical: check the declared plan with the values the project declares,
// each with its source. konform ships no normative values: a value the checker needs
// and the project does not declare is an error, never a silent lookup. The reference
// tables in ../reference only raise plausibility warnings; they never pass or fail.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assumptionNotes, checkEvidence, define, formatSource, hasErrors, reference, sortDiagnostics,
  type Cited, type Diagnostic, type EvidenceNode, type MachineManifest, type Registry, type Source,
} from '../../core/src/index.ts';
import { BASIS_FILE, HOW_TO_DECLARE, loadBasis, type AmpacityEntry, type Basis } from './basis.ts';
import { motorCurrent, resistivity, round, voltageDrop, type Phases } from './calc.ts';
import { CIRCUITS_FILE, cite, COMPONENTS_FILE, loadPlan, RATED, type Circuit, type Component, type Kind, type Supply } from './model.ts';
import { loadReference, referenceI2Factor, referenceIz, tableMetas, type InstallationMethod, type ReferenceData, type TableMeta } from './reference.ts';

export const TOOL = 'konform-electrical';
export const VERSION: string = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version;
export const OUTPUT_SCHEMA = 'konform/electrical/v1';
/** konform's plausibility heuristic (not a normative value): warn when a declared value is this far off the reference */
export const PLAUSIBILITY_MARGIN = 0.3;

export type CurrentBasis = 'nameplate' | 'computed' | 'lower-bound' | 'declared';

export interface Derived { value: number; unit: string; formula: string; inputs: Record<string, Cited<number | string | boolean>> }

export interface CableResult {
  id: string;
  tag?: string;
  length_m: number;
  cross_section_mm2: number;
  installation: InstallationMethod | null;
  /** declared Iz with its source; null when not declared or not applicable */
  iz_a: Cited<number> | null;
  /** smallest declared cross-section (same method) that would satisfy the circuit */
  min_declared_cross_section_mm2: number | null;
}

export interface CircuitResult {
  id: string;
  title?: string;
  file: string;
  line: number;
  load: string;
  design_current: { ib_a: number; basis: CurrentBasis; formula: string; inputs: Record<string, Cited<number | string | boolean>> } | null;
  protection: {
    id: string; kind: 'breaker' | 'fuse'; rated_current_a: Cited<number>; characteristic?: Cited<string>; class?: Cited<string>;
    overload_setting_a?: number; i2_a: Derived | null;
  } | null;
  cables: CableResult[];
  /** null = not checked (reason in diagnostics) */
  coordination: { ib_le_in: boolean | null; ib_le_iz: boolean | null; in_le_iz: boolean | null; i2_le_limit: boolean | null; iz_min_a: number | null; i2_limit_factor: Cited<number> | null };
  voltage_drop: { volts: number; percent: number; limit_percent: Cited<number> | null; within_limit: boolean | null; resistivity: Derived; scope: string } | null;
  devices: { id: string; kind: Kind; field: string; rating: Cited<number> | null; ok: boolean | null }[];
}

export interface Citation { n: number; source: Source; backs: string[] }

export interface ElectricalOutput {
  schema: typeof OUTPUT_SCHEMA;
  tool: typeof TOOL;
  version: string;
  machine: string;
  ok: boolean;
  counts: { error: number; warning: number; note: number };
  supply: Supply | null;
  components: { id: string; kind: Kind; tag?: string; file: string; line: number; source: Source | null }[];
  circuits: CircuitResult[];
  /** every source a number in this file rests on, with what it backs */
  citations: Citation[];
  evidence: EvidenceNode[];
  /** non-normative, plausibility warnings only */
  reference_tables: (TableMeta & { use: 'plausibility-only' })[];
  diagnostics: Diagnostic[];
}

const NOT_CHECKED = [
  'minimum conductor cross-sections (EN 60204-1 Table 5)',
  'fault loop impedance / automatic disconnection and short-circuit ratings',
  'motor starting current against the breaker tripping characteristic',
  'ampacity derating for grouping of circuits',
  'cables shared by several circuits: each circuit is checked with its own current only, currents are not summed',
];

interface Ctx {
  basis: Basis;
  ref: ReferenceData;
  diags: Diagnostic[];
  used: Set<string>;
  byId: Map<string, Component>;
  missingSeen: Set<string>;
  lineOf?: (p: string) => number;
}

/** A required declaration is absent: an error saying which value, for what, and how to declare it. */
function missing(ctx: Ctx, key: string, d: Omit<Diagnostic, 'severity' | 'rule'>) {
  if (ctx.missingSeen.has(key)) return;
  ctx.missingSeen.add(key);
  ctx.diags.push({ severity: 'error', rule: 'EL-DECLARATION-MISSING', ...d });
}

export function checkElectrical(root: string, manifest: MachineManifest, registry: Registry, ref: ReferenceData = loadReference()): ElectricalOutput {
  const diags: Diagnostic[] = [];
  const { plan, diagnostics: loadDiags } = loadPlan(root);
  const { basis, diagnostics: basisDiags } = loadBasis(root);
  diags.push(...loadDiags, ...basisDiags);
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

  const ctx: Ctx = { basis, ref, diags, used: new Set(), byId, missingSeen: new Set(), lineOf: plan.circuitsDoc?.lineOf.bind(plan.circuitsDoc) };
  const circuits: CircuitResult[] = [];
  if (plan.supply) for (const k of plan.circuits) circuits.push(checkCircuit(k, plan.supply, ctx));

  for (const c of plan.components) {
    if (!ctx.used.has(c.id)) diags.push({ severity: 'note', rule: 'EL-COMPONENT-UNUSED', subject: c.id, file: c.file, line: c.line, message: `${c.id} (${c.kind}) is not part of any circuit; not checked` });
  }
  if (plan.components.some((c) => c.kind === 'contactor') && !plan.circuits.some((k) => byId.get(k.load)?.kind === 'psu')) diags.push({ severity: 'note', rule: 'EL-CONTROL-CIRCUIT-MISSING', file: CIRCUITS_FILE,
    message: 'no control circuit declared (no circuit with a psu load): the supply of contactor coils and safety relay is not checked', suggestion: 'declare the control supply (psu) and its protection once it is documented' });

  crossCheckManifest(manifest, plan.components, plan.supply, diags, plan.circuitsDoc?.lineOf('/supply'));
  diags.push(...plausibility(basis, plan.components, ref));
  for (const n of NOT_CHECKED) diags.push({ severity: 'note', rule: 'EL-NOT-CHECKED', message: `not checked: ${n}` });

  // every assumption is named as the author's
  const componentCited = plan.components.flatMap((c) => RATED[c.kind].filter((k) => k in c.f && (c.fieldSources[k] ?? c.source)).map((k) => ({
    what: `${c.id} ${k}`, source: (c.fieldSources[k] ?? c.source)!, file: c.file, line: c.fieldSources[k] ? c.fieldLines[k] : c.line })));
  diags.push(...assumptionNotes([...basis.cited, ...componentCited], 'EL-ASSUMPTION'));

  const ev = checkEvidence(root, plan.components.flatMap((c) => c.evidence.map((r, i) => ({
    subject: c.id, ref: r, by: TOOL, at: { file: c.file, line: plan.componentsDoc?.lineOf(`${c.ptr}/evidence/${i}`) },
  }))));
  diags.push(...ev.diagnostics);

  const sorted = sortDiagnostics(diags);
  const counts = { error: 0, warning: 0, note: 0 };
  for (const d of sorted) counts[d.severity]++;
  return {
    schema: OUTPUT_SCHEMA, tool: TOOL, version: VERSION, machine: manifest.machine.id, ok: !hasErrors(sorted), counts,
    supply: plan.supply,
    components: plan.components.map((c) => ({ id: c.id, kind: c.kind, ...(c.tag ? { tag: c.tag } : {}), file: c.file, line: c.line, source: c.source })),
    circuits,
    citations: collectCitations(circuits),
    evidence: ev.nodes,
    reference_tables: tableMetas(ref).map((t) => ({ ...t, use: 'plausibility-only' as const })),
    diagnostics: sorted,
  };
}

function checkCircuit(k: Circuit, supply: Supply, ctx: Ctx): CircuitResult {
  const { basis, diags, byId } = ctx;
  const at = (ptr: string) => ({ file: CIRCUITS_FILE, line: ctx.lineOf?.(ptr) ?? k.line });
  const d = (severity: Diagnostic['severity'], rule: string, message: string, ptr = k.ptr, suggestion?: string, subject = k.id) =>
    diags.push({ severity, rule, subject, ...at(ptr), message, ...(suggestion ? { suggestion } : {}) });
  const dc = (c: Component, severity: Diagnostic['severity'], rule: string, message: string, suggestion?: string) =>
    diags.push({ severity, rule, subject: c.id, file: c.file, line: c.line, message: `${message} (in circuit ${k.id})`, ...(suggestion ? { suggestion } : {}) });
  const res: CircuitResult = { id: k.id, ...(k.title ? { title: k.title } : {}), file: CIRCUITS_FILE, line: k.line, load: k.load,
    design_current: null, protection: null, cables: [], devices: [],
    coordination: { ib_le_in: null, ib_le_iz: null, in_le_iz: null, i2_le_limit: null, iz_min_a: null, i2_limit_factor: null }, voltage_drop: null };

  const get = (id: string, kinds: Kind[], ptr: string, role: string): Component | undefined => {
    if (!id) return undefined;
    ctx.used.add(id);
    const c = byId.get(id);
    if (!c) { d('error', 'EL-REF-UNKNOWN', `${k.id}: ${role} ${id} is not defined in ${COMPONENTS_FILE}`, ptr); return undefined; }
    if (!kinds.includes(c.kind)) { d('error', 'EL-REF-KIND', `${k.id}: ${role} ${id} is a ${c.kind}, expected ${kinds.join(' or ')}`, ptr); return undefined; }
    return c.invalid ? undefined : c;
  };

  // ---- design current Ib
  const load = get(k.load, ['motor', 'psu'], `${k.ptr}/load`, 'load');
  if (load?.kind === 'motor') {
    const p = load.f.rated_power_kw as number, u = load.f.rated_voltage_v as number, ph = load.f.phases as Phases;
    if (ph !== supply.phases) dc(load, 'error', 'EL-MOTOR-PHASES', `${load.id}: ${ph}-phase motor on a ${supply.phases}-phase supply`);
    if (u !== supply.voltage_v) dc(load, 'error', 'EL-MOTOR-VOLTAGE', `${load.id}: rated voltage ${u} V differs from supply ${supply.voltage_v} V`);
    const formula = ph === 3 ? 'I = P / (√3 · U · η · cos φ)' : 'I = P / (U · η · cos φ)';
    const has = (f: string) => load.f[f] !== undefined;
    const pu = { rated_power_kw: cite<number>(load, 'rated_power_kw', 'kW'), rated_voltage_v: cite<number>(load, 'rated_voltage_v', 'V'), phases: cite<number>(load, 'phases') };
    if (has('current_a')) {
      // nameplate full-load current beats the power formula
      const nameplate = load.f.current_a as number;
      const product = (p * 1000) / ((ph === 3 ? Math.sqrt(3) : 1) * u * nameplate);
      if (product > 1) dc(load, 'error', 'EL-MOTOR-NAMEPLATE', `${load.id}: nameplate current_a ${nameplate} A is below P/U = ${round(motorCurrent(p, u, ph), 2)} A (η·cos φ would be ${round(product, 2)} > 1); the nameplate data are inconsistent`);
      res.design_current = { ib_a: nameplate, basis: 'nameplate', formula: 'full-load current from the nameplate (current_a)', inputs: { current_a: cite<number>(load, 'current_a', 'A') } };
      dc(load, 'note', 'EL-MOTOR-CURRENT-NAMEPLATE', `${load.id}: Ib from nameplate: ${nameplate} A (current_a); the power formula is not used`);
    } else if (has('efficiency') && has('power_factor')) {
      const eta = load.f.efficiency as number, pf = load.f.power_factor as number;
      res.design_current = { ib_a: round(motorCurrent(p, u, ph, eta, pf), 3), basis: 'computed', formula,
        inputs: { ...pu, efficiency: cite<number>(load, 'efficiency'), power_factor: cite<number>(load, 'power_factor') } };
      dc(load, 'note', 'EL-MOTOR-CURRENT-COMPUTED', `${load.id}: Ib = ${res.design_current.ib_a} A computed from power, voltage, efficiency and power factor; the nameplate current is authoritative`, 'add current_a from the nameplate');
    } else {
      const eta = has('efficiency') ? (load.f.efficiency as number) : 1, pf = has('power_factor') ? (load.f.power_factor as number) : 1;
      const ib = round(motorCurrent(p, u, ph, eta, pf), 3);
      res.design_current = { ib_a: ib, basis: 'lower-bound', formula: `${formula} with undeclared η, cos φ taken as 1`, inputs: pu };
      dc(load, 'warning', 'EL-MOTOR-CURRENT-LOWER-BOUND', `${load.id}: no nameplate current and efficiency and/or power factor not declared; Ib = ${ib} A from P / U is a lower bound, the real full-load current is higher; add current_a from the nameplate`,
        'add current_a from the nameplate');
    }
    // overload protection of motors: threshold declared by the project
    const mp = basis.motor_protection;
    if (!mp) missing(ctx, 'motor_protection', { file: BASIS_FILE, subject: load.id,
      message: `motor_protection.overload_required_above_kw not declared — needed to decide whether ${load.id} (${p} kW) needs overload protection`, suggestion: HOW_TO_DECLARE.motor_protection });
    else if (p > mp.overload_required_above_kw.value) {
      const prot = byId.get(k.protection);
      const hasOverload = prot?.kind === 'breaker' && prot.f.overload_setting_a !== undefined;
      if (!hasOverload && load.f.thermal_protector !== true) dc(load, 'warning', 'EL-MOTOR-OVERLOAD', `${load.id}: ${p} kW motor without overload protection (no overload_setting_a on the protective device, no thermal_protector on the motor); declared threshold ${mp.overload_required_above_kw.value} kW [${formatSource(mp.overload_required_above_kw.source)}]`);
    }
  } else if (load?.kind === 'psu') {
    if (load.f.input_current_a === undefined) dc(load, 'error', 'EL-DECLARATION-MISSING', `${load.id}: input_current_a not declared; the circuit cannot be sized`, 'declare input_current_a from the data sheet, with its source');
    else res.design_current = { ib_a: load.f.input_current_a as number, basis: 'declared', formula: 'input current from the data sheet', inputs: { input_current_a: cite<number>(load, 'input_current_a', 'A') } };
  }
  const ib = res.design_current?.ib_a;

  // ---- protective device: In, curve/type, I2 — all declared
  const prot = get(k.protection, ['breaker', 'fuse'], `${k.ptr}/protection`, 'protection');
  let inA: number | undefined, i2: number | undefined;
  if (prot) {
    const kind = prot.kind as 'breaker' | 'fuse';
    const rated = prot.f.rated_current_a as number;
    const setting = prot.f.overload_setting_a as number | undefined;
    const aM = kind === 'fuse' && prot.f.class === 'aM';
    inA = aM ? undefined : setting ?? rated;
    if (setting !== undefined && setting > rated) dc(prot, 'error', 'EL-PROTECTION-SETTING', `${prot.id}: overload setting ${setting} A exceeds the rated current ${rated} A`);
    let i2d: Derived | null = null;
    if (prot.f.i2_a !== undefined) {
      i2 = prot.f.i2_a as number;
      i2d = { value: i2, unit: 'A', formula: 'declared I2 (i2_a)', inputs: { i2_a: cite<number>(prot, 'i2_a', 'A') } };
    } else if (prot.f.i2_factor !== undefined) {
      const base = setting ?? rated;
      i2 = round((prot.f.i2_factor as number) * base, 3);
      i2d = { value: i2, unit: 'A', formula: `I2 = i2_factor · ${setting !== undefined ? 'overload setting' : 'In'}`, inputs: { i2_factor: cite<number>(prot, 'i2_factor'), ...(setting === undefined ? { rated_current_a: cite<number>(prot, 'rated_current_a', 'A') } : {}) } };
    } else if (!aM) {
      missing(ctx, `i2:${prot.id}`, { file: prot.file, line: prot.line, subject: prot.id,
        message: `${prot.id} (${kind}${prot.tag ? ' ' + prot.tag : ''}): conventional operating current I2 not declared — needed for I2 ≤ k·Iz in circuit ${k.id}`,
        suggestion: `add i2_factor (I2 / In) or i2_a to ${prot.id} in ${COMPONENTS_FILE}, from the device data sheet or its product standard, with its source` });
    }
    if (aM) dc(prot, 'warning', 'EL-FUSE-AM', `${prot.id}: aM fuses give short-circuit protection only; overload coordination not checked, a separate overload device is needed`);
    res.protection = { id: prot.id, kind, rated_current_a: cite<number>(prot, 'rated_current_a', 'A'),
      ...(kind === 'breaker' ? { characteristic: cite<string>(prot, 'characteristic') } : { class: cite<string>(prot, 'class') }),
      ...(setting !== undefined ? { overload_setting_a: setting } : {}), i2_a: i2d };
    if (ib !== undefined && inA !== undefined) {
      res.coordination.ib_le_in = ib <= inA;
      if (ib > inA) d('error', 'EL-PROTECTION-UNDERSIZED', `${prot.id}: ${setting !== undefined ? 'overload setting' : 'rated current'} ${inA} A is below the design current Ib = ${ib} A (Ib ≤ In)`, `${k.ptr}/protection`, undefined, prot.id);
    }
  }

  // ---- cables: Iz only from declared ampacity
  const kf = basis.coordination?.i2_limit_factor;
  const amb = supply.ambient_c;
  let izMin: number | null = null, izComplete = true;
  const cables: { c: Component; entry: AmpacityEntry | undefined; length: number }[] = [];
  for (const cc of k.cables) {
    const cab = get(cc.cable, ['cable'], `${cc.ptr}/cable`, 'cable');
    if (!cab) { izComplete = false; continue; }
    const cs = cab.f.cross_section_mm2 as number;
    const method = (cab.f.installation as InstallationMethod | undefined) ?? null;
    const r: CableResult = { id: cab.id, ...(cab.tag ? { tag: cab.tag } : {}), length_m: cc.length_m, cross_section_mm2: cs, installation: method, iz_a: null, min_declared_cross_section_mm2: null };
    res.cables.push(r);
    let entry: AmpacityEntry | undefined;
    if (!method) {
      missing(ctx, `method:${cab.id}`, { file: cab.file, line: cab.line, subject: cab.id,
        message: `${cab.id}${cab.tag ? ' (' + cab.tag + ')' : ''}: installation method not declared — needed to select the declared ampacity`, suggestion: `add installation: B1 | B2 | C | E to ${cab.id}` });
    } else {
      entry = basis.ampacity.find((a) => a.cross_section_mm2 === cs && a.installation === method);
      if (!entry) missing(ctx, `amp:${cs}:${method}`, { file: cab.file, line: cab.line, subject: cab.id,
        message: `${cab.id}${cab.tag ? ' (' + cab.tag + ')' : ''}: no ampacity declared for ${cs} mm² installation ${method} — needed for Iz in circuit ${k.id}`, suggestion: HOW_TO_DECLARE.ampacity(cs, method) });
    }
    cables.push({ c: cab, entry, length: cc.length_m });
    if (!entry) { izComplete = false; continue; }
    if (entry.ambient_c !== undefined && amb === undefined) d('note', 'EL-AMBIENT-UNDECLARED', `${cab.id}: supply.ambient_c not declared; the declared Iz for ${cs} mm² ${method} holds only up to ${entry.ambient_c} °C ambient — check the actual ambient`, `${cc.ptr}/cable`, 'declare supply.ambient_c in electrical/circuits.yaml once known', cab.id);
    if (entry.ambient_c === undefined) d('note', 'EL-AMBIENT-UNSTATED', `declared Iz for ${cs} mm² ${method} has no ambient_c; cannot compare with the supply ambient`, `${cc.ptr}/cable`, undefined, cab.id);
    else if (amb !== undefined && amb > entry.ambient_c) {
      d('warning', 'EL-AMBIENT-ABOVE-DECLARED', `${cab.id}: ambient ${amb} °C is above the ${entry.ambient_c} °C of the declared Iz for ${cs} mm² ${method}; Iz not applicable, not checked`, `${cc.ptr}/cable`, 'declare an Iz for the actual ambient (derated), with its source', cab.id);
      izComplete = false;
      continue;
    }
    r.iz_a = entry.iz_a;
    const iz = entry.iz_a.value;
    izMin = izMin === null ? iz : Math.min(izMin, iz);
    const need = Math.max(ib ?? 0, inA ?? 0, i2 !== undefined && kf ? i2 / kf.value : 0);
    r.min_declared_cross_section_mm2 = basis.ampacity.filter((a) => a.installation === method && a.iz_a.value >= need).sort((a, b) => a.cross_section_mm2 - b.cross_section_mm2)[0]?.cross_section_mm2 ?? null;
    const sug = r.min_declared_cross_section_mm2 ? `smallest declared cross-section (${method}) that satisfies the circuit: ${r.min_declared_cross_section_mm2} mm²` : undefined;
    const cited = `Iz = ${iz} A [${formatSource(entry.iz_a.source)}]`;
    if (ib !== undefined && ib > iz) d('error', 'EL-CABLE-OVERLOADED', `${cab.id}: ${cs} mm² ${method}, ${cited}, is below the design current Ib = ${ib} A`, `${cc.ptr}/cable`, sug, cab.id);
    if (inA !== undefined && inA > iz) d('error', 'EL-CABLE-NOT-PROTECTED', `${cab.id}: ${cs} mm² ${method} (${cited}) is not protected by ${prot!.id} (In = ${inA} A > Iz)`, `${cc.ptr}/cable`, sug, cab.id);
    if (i2 !== undefined) {
      if (!kf) missing(ctx, 'coordination', { file: BASIS_FILE, subject: k.id, message: `coordination.i2_limit_factor not declared — needed for I2 ≤ k·Iz in circuit ${k.id}`, suggestion: HOW_TO_DECLARE.coordination });
      else if (i2 > kf.value * iz) d('error', 'EL-CABLE-I2', `${cab.id}: I2 = ${round(i2, 2)} A of ${prot!.id} exceeds ${kf.value} · Iz = ${round(kf.value * iz, 2)} A [${formatSource(kf.source)}]`, `${cc.ptr}/cable`, sug, cab.id);
    }
  }
  if (izComplete && izMin !== null) {
    res.coordination.iz_min_a = izMin;
    res.coordination.ib_le_iz = ib !== undefined ? ib <= izMin : null;
    res.coordination.in_le_iz = inA !== undefined ? inA <= izMin : null;
    res.coordination.i2_le_limit = i2 !== undefined && kf ? i2 <= kf.value * izMin : null;
    res.coordination.i2_limit_factor = kf ?? null;
  }

  // ---- voltage drop: conductor constants and the applied limit are declared
  if (ib !== undefined && cables.length === k.cables.length && k.cables.length > 0) {
    const cond = basis.conductor, lim = basis.voltage_drop?.limit_percent;
    if (!cond) missing(ctx, 'conductor', { file: BASIS_FILE, subject: k.id, message: `conductor constants not declared — needed for the voltage drop of circuit ${k.id}`, suggestion: HOW_TO_DECLARE.conductor });
    if (!lim) missing(ctx, 'voltage_drop', { file: BASIS_FILE, subject: k.id, message: `voltage_drop.limit_percent not declared — needed to judge the voltage drop of circuit ${k.id}`, suggestion: HOW_TO_DECLARE.voltage_drop });
    if (cond) {
      const rho = resistivity(cond.resistivity_ohm_mm2_per_m_20c.value, cond.temperature_coefficient_per_k.value, cond.temperature_c.value);
      const dropV = cables.reduce((s, x) => s + voltageDrop(x.length, ib, x.c.f.cross_section_mm2 as number, supply.phases, rho), 0);
      const pct = (dropV / supply.voltage_v) * 100;
      res.voltage_drop = { volts: round(dropV, 3), percent: round(pct, 3), limit_percent: lim ?? null, within_limit: lim ? pct <= lim.value : null,
        resistivity: { value: round(rho, 6), unit: 'Ω·mm²/m', formula: 'ρθ = ρ20 · (1 + α (θ − 20))', inputs: { ...cond } },
        scope: `declared machine cables only (${k.cables.map((c) => c.cable).join(', ')}), resistive, ${supply.phases === 3 ? '√3' : '2'} · L · Ib · ρθ / A, Ib = ${ib} A` };
      if (lim && pct > lim.value) d('error', 'EL-VOLTAGE-DROP', `${k.id}: voltage drop ${round(pct, 2)} % (${round(dropV, 2)} V) exceeds the declared limit ${lim.value} % [${formatSource(lim.source)}]`, k.ptr, 'increase the cross-section or shorten the run');
      else if (lim) d('note', 'EL-VOLTAGE-DROP-SCOPE', `${k.id}: voltage drop ${round(pct, 3)} % covers the declared machine cables only; the drop in the upstream installation counts against the same limit`, k.ptr);
    }
  }

  // ---- switching devices and terminals: their own declared ratings
  k.switching.forEach((id, i) => {
    const c = get(id, ['contactor'], `${k.ptr}/switching/${i}`, 'switching device');
    if (!c) return;
    const has = c.f.rated_current_ac3_a !== undefined;
    const ok = has && ib !== undefined ? (c.f.rated_current_ac3_a as number) >= ib : null;
    res.devices.push({ id: c.id, kind: c.kind, field: 'rated_current_ac3_a', rating: has ? cite<number>(c, 'rated_current_ac3_a', 'A') : null, ok });
    if (!has) missing(ctx, `ac3:${c.id}`, { file: c.file, line: c.line, subject: c.id, message: `${c.id} (contactor${c.tag ? ' ' + c.tag : ''}): rated_current_ac3_a not declared — needed to check it against Ib in circuit ${k.id}`, suggestion: `add rated_current_ac3_a from the contactor data sheet, with its source` });
    else if (ok === false) d('error', 'EL-CONTACTOR-UNDERSIZED', `${c.id}: AC-3 rating ${c.f.rated_current_ac3_a} A is below Ib = ${ib} A`, `${k.ptr}/switching/${i}`, undefined, c.id);
  });
  k.terminals.forEach((id, i) => {
    const t = get(id, ['terminal'], `${k.ptr}/terminals/${i}`, 'terminal');
    if (!t) return;
    const r = t.f.rated_current_a as number | undefined;
    const ok = r !== undefined && ib !== undefined ? r >= ib : null;
    res.devices.push({ id: t.id, kind: t.kind, field: 'rated_current_a', rating: r !== undefined ? cite<number>(t, 'rated_current_a', 'A') : null, ok });
    if (r === undefined) missing(ctx, `term:${t.id}`, { file: t.file, line: t.line, subject: t.id, message: `${t.id} (terminal${t.tag ? ' ' + t.tag : ''}): rated_current_a not declared — needed to check it against Ib in circuit ${k.id}`, suggestion: 'add rated_current_a from the terminal data sheet, with its source' });
    else if (ok === false) d('error', 'EL-TERMINAL-UNDERSIZED', `${t.id}: rated ${r} A is below Ib = ${ib} A`, `${k.ptr}/terminals/${i}`, undefined, t.id);
    const max = t.f.max_cross_section_mm2 as number | undefined;
    if (max !== undefined) for (const cr of res.cables) if (cr.cross_section_mm2 > max) d('error', 'EL-TERMINAL-SECTION', `${t.id}: takes at most ${max} mm², ${cr.id} is ${cr.cross_section_mm2} mm²`, `${k.ptr}/terminals/${i}`, undefined, t.id);
  });
  return res;
}

/**
 * Plausibility only: compare declared values with the non-normative reference tables
 * and warn when one is far off in the unsafe direction. Never an error, never a pass.
 */
function plausibility(basis: Basis, components: Component[], ref: ReferenceData): Diagnostic[] {
  const out: Diagnostic[] = [];
  const m = PLAUSIBILITY_MARGIN;
  const warn = (file: string, line: number | undefined, message: string, table: string, subject?: string) => out.push({ severity: 'warning', rule: 'EL-PLAUSIBILITY',
    file, ...(line ? { line } : {}), ...(subject ? { subject } : {}), message: `${message}; check your source`,
    suggestion: `the comparison value is from the non-normative reference packages/electrical/reference/${table}.yaml (verified: false), never a requirement` });
  const pct = (a: number, b: number) => `${Math.round(Math.abs(a / b - 1) * 100)} %`;
  for (const a of basis.ampacity) {
    const r = referenceIz(ref, a.cross_section_mm2, a.installation);
    if (r !== undefined && a.iz_a.value > r * (1 + m)) warn(BASIS_FILE, a.line, `declared ${a.iz_a.value} A for ${a.cross_section_mm2} mm² ${a.installation} looks implausible: ${pct(a.iz_a.value, r)} above the reference ${r} A (${ref.ampacity.conditions.insulation}/${ref.ampacity.conditions.material}, ${ref.ampacity.conditions.ambient_c} °C)`, 'ampacity-pvc-cu');
  }
  const k = basis.coordination?.i2_limit_factor;
  if (k && k.value > ref.coordination.i2_limit_factor * (1 + m)) warn(BASIS_FILE, Number(k.at.split(':')[1]), `declared i2_limit_factor ${k.value} looks implausible: ${pct(k.value, ref.coordination.i2_limit_factor)} above the reference ${ref.coordination.i2_limit_factor}`, 'coordination');
  const v = basis.voltage_drop?.limit_percent;
  if (v && v.value > ref.voltageDrop.max_drop_percent * (1 + m)) warn(BASIS_FILE, Number(v.at.split(':')[1]), `declared voltage-drop limit ${v.value} % looks implausible: ${pct(v.value, ref.voltageDrop.max_drop_percent)} above the reference ${ref.voltageDrop.max_drop_percent} %`, 'voltage-drop');
  const rho = basis.conductor?.resistivity_ohm_mm2_per_m_20c;
  const rref = ref.voltageDrop.copper.resistivity_ohm_mm2_per_m_20c;
  if (rho && rho.value < rref / (1 + m)) warn(BASIS_FILE, Number(rho.at.split(':')[1]), `declared resistivity ${rho.value} Ω·mm²/m looks implausible: ${pct(rho.value, rref)} below the copper reference ${rref}`, 'voltage-drop');
  const mp = basis.motor_protection?.overload_required_above_kw;
  if (mp && mp.value > ref.motorProtection.overload_protection_above_kw * (1 + m)) warn(BASIS_FILE, Number(mp.at.split(':')[1]), `declared overload threshold ${mp.value} kW looks implausible: ${pct(mp.value, ref.motorProtection.overload_protection_above_kw)} above the reference ${ref.motorProtection.overload_protection_above_kw} kW`, 'motor-protection');
  for (const c of components) {
    if ((c.kind !== 'breaker' && c.kind !== 'fuse') || c.invalid || (c.kind === 'fuse' && c.f.class !== 'gG')) continue;
    const rated = c.f.rated_current_a as number;
    const factor = c.f.i2_factor !== undefined ? (c.f.i2_factor as number) : c.f.i2_a !== undefined ? (c.f.i2_a as number) / rated : undefined;
    const r = referenceI2Factor(ref, c.kind, rated);
    if (factor !== undefined && r !== undefined && factor < r / (1 + m)) warn(c.file, c.fieldLines.i2_factor ?? c.fieldLines.i2_a ?? c.line,
      `${c.id}: declared I2 = ${round(factor, 3)} · In looks implausible: ${pct(factor, r)} below the reference ${r} · In`, 'protective-devices', c.id);
  }
  return out;
}

/** Number every distinct source and list what it backs, in order of first use. */
function collectCitations(circuits: CircuitResult[]): Citation[] {
  const map = new Map<string, Citation>();
  const add = (what: string, c: Cited<unknown> | null | undefined) => {
    if (!c) return;
    const key = JSON.stringify(c.source);
    const e = map.get(key) ?? { n: map.size + 1, source: c.source, backs: [] };
    const label = `${what} = ${c.value}${c.unit ? ' ' + c.unit : ''} (${c.at})`;
    if (!e.backs.includes(label)) e.backs.push(label);
    map.set(key, e);
  };
  for (const k of circuits) {
    for (const [n, c] of Object.entries(k.design_current?.inputs ?? {})) add(`${k.load} ${n}`, c);
    if (k.protection) {
      add(`${k.protection.id} rated_current_a`, k.protection.rated_current_a);
      add(`${k.protection.id} characteristic`, k.protection.characteristic);
      add(`${k.protection.id} class`, k.protection.class);
      for (const [n, c] of Object.entries(k.protection.i2_a?.inputs ?? {})) add(`${k.protection.id} ${n}`, c);
    }
    for (const cb of k.cables) add(`Iz ${cb.cross_section_mm2} mm² ${cb.installation}`, cb.iz_a);
    add('coordination.i2_limit_factor', k.coordination.i2_limit_factor);
    if (k.voltage_drop) {
      add('voltage_drop.limit_percent', k.voltage_drop.limit_percent);
      for (const [n, c] of Object.entries(k.voltage_drop.resistivity.inputs)) add(`conductor.${n}`, c);
    }
    for (const dv of k.devices) add(`${dv.id} ${dv.field}`, dv.rating);
  }
  return [...map.values()];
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
