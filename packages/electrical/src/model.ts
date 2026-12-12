// electrical/components.yaml and electrical/circuits.yaml: the declared plan.
// The loader validates types per component kind and keeps the line of every field.

import { isObj, readYamlFile, type Diagnostic, type EvidenceRef, type YamlDoc, type YamlMap, type YamlValue } from '../../core/src/index.ts';
import { INSTALLATION_METHODS, type InstallationMethod } from './data.ts';
import type { Phases } from './calc.ts';

export const COMPONENTS_FILE = 'electrical/components.yaml';
export const CIRCUITS_FILE = 'electrical/circuits.yaml';

export const KINDS = ['motor', 'contactor', 'breaker', 'fuse', 'cable', 'terminal', 'psu'] as const;
export type Kind = (typeof KINDS)[number];

type FieldType = 'number' | 'string' | 'bool' | 'phases' | 'idlist' | 'evidence' | readonly string[];
const COMMON: Record<string, FieldType> = { id: 'string', kind: 'string', tag: 'string', title: 'string', safety_functions: 'idlist', evidence: 'evidence' };
const FIELDS: Record<Kind, { required: string[]; fields: Record<string, FieldType> }> = {
  motor: { required: ['rated_power_kw', 'rated_voltage_v', 'phases'],
    fields: { rated_power_kw: 'number', rated_voltage_v: 'number', phases: 'phases', efficiency: 'number', power_factor: 'number', rated_current_a: 'number', thermal_protector: 'bool' } },
  contactor: { required: [], fields: { rated_current_ac3_a: 'number', coil_voltage_v: 'number' } },
  breaker: { required: ['rated_current_a'], fields: { rated_current_a: 'number', characteristic: ['B', 'C', 'D', 'K'], poles: 'number', overload_setting_a: 'number' } },
  fuse: { required: ['rated_current_a', 'class'], fields: { rated_current_a: 'number', class: ['gG', 'aM'] } },
  cable: { required: ['cross_section_mm2', 'material', 'insulation'],
    fields: { cross_section_mm2: 'number', cores: 'number', material: 'string', insulation: 'string', installation: INSTALLATION_METHODS } },
  terminal: { required: [], fields: { rated_current_a: 'number', max_cross_section_mm2: 'number' } },
  psu: { required: [], fields: { input_current_a: 'number', output_voltage_v: 'number', output_current_a: 'number' } },
};

export interface Component {
  id: string;
  kind: Kind;
  tag?: string;
  title?: string;
  safety_functions: string[];
  evidence: EvidenceRef[];
  /** kind-specific fields, already type-checked */
  f: Record<string, number | string | boolean>;
  /** a field failed validation (already reported); calculations skip this component */
  invalid: boolean;
  file: string;
  line: number;
  /** JSON pointer of the component, for field lines */
  ptr: string;
}

export interface Supply { voltage_v: number; frequency_hz?: number; phases: Phases; earthing?: string; ambient_c?: number }

export interface CircuitCable { cable: string; length_m: number; ptr: string }

export interface Circuit {
  id: string;
  title?: string;
  load: string;
  protection: string;
  switching: string[];
  terminals: string[];
  cables: CircuitCable[];
  safety_functions: string[];
  line: number;
  ptr: string;
}

export interface Plan {
  components: Component[];
  supply: Supply | null;
  circuits: Circuit[];
  componentsDoc: YamlDoc | null;
  circuitsDoc: YamlDoc | null;
}

function typeOk(t: FieldType, v: YamlValue): boolean {
  if (Array.isArray(t)) return typeof v === 'string' && t.includes(v);
  switch (t) {
    case 'number': return typeof v === 'number' && Number.isFinite(v) && v > 0;
    case 'string': return typeof v === 'string' && v.length > 0;
    case 'bool': return typeof v === 'boolean';
    case 'phases': return v === 1 || v === 3;
    case 'idlist': return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'evidence': return Array.isArray(v) && v.every((x) => isObj(x) && typeof x.file === 'string' && (x.sha256 === undefined || typeof x.sha256 === 'string'));
  }
  return false;
}

const describe = (t: FieldType) => (Array.isArray(t) ? `one of ${t.join(', ')}` : ({ number: 'a positive number', string: 'a string', bool: 'true or false', phases: '1 or 3', idlist: 'a list of IDs', evidence: 'a list of { file, sha256 }' } as Record<string, string>)[t as string]);

export function loadPlan(root: string): { plan: Plan; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const plan: Plan = { components: [], supply: null, circuits: [], componentsDoc: null, circuitsDoc: null };

  // ---- components.yaml
  const cdoc = readYamlFile(root, COMPONENTS_FILE, diagnostics, 'EL-COMPONENTS');
  plan.componentsDoc = cdoc;
  if (cdoc) {
    const e = (ptr: string, message: string, severity: Diagnostic['severity'] = 'error', subject?: string, suggestion?: string) =>
      diagnostics.push({ severity, rule: 'EL-COMPONENT-FIELD', file: COMPONENTS_FILE, line: cdoc.lineOf(ptr), message, ...(subject ? { subject } : {}), ...(suggestion ? { suggestion } : {}) });
    const v = cdoc.value;
    if (!isObj(v) || !Array.isArray(v.components)) e('', 'components.yaml needs a top-level "components" list');
    else v.components.forEach((raw, i) => {
      const ptr = `/components/${i}`;
      if (!isObj(raw)) return e(ptr, 'a component must be a mapping');
      const id = typeof raw.id === 'string' ? raw.id : undefined;
      if (!id) return e(ptr, 'component without "id"');
      if (typeof raw.kind !== 'string' || !(KINDS as readonly string[]).includes(raw.kind)) {
        return e(`${ptr}/kind`, `${id}: "kind" must be one of ${KINDS.join(', ')}`, 'error', id);
      }
      const kind = raw.kind as Kind;
      const spec = FIELDS[kind];
      let bad = false;
      for (const r of spec.required) if (raw[r] === undefined) { e(ptr, `${id} (${kind}) is missing "${r}"`, 'error', id); bad = true; }
      const f: Record<string, number | string | boolean> = {};
      for (const [k, val] of Object.entries(raw)) {
        const t = COMMON[k] ?? spec.fields[k];
        if (!t) { e(`${ptr}/${k}`, `${id}: field "${k}" is not known for kind ${kind}; ignored`, 'warning', id, `known: ${[...Object.keys(spec.fields)].join(', ')}`); continue; }
        if (!typeOk(t, val)) { e(`${ptr}/${k}`, `${id}: "${k}" must be ${describe(t)}`, 'error', id); bad = true; continue; }
        if (!(k in COMMON)) f[k] = val as number | string | boolean;
      }
      if (typeof f.efficiency === 'number' && f.efficiency > 1) { e(`${ptr}/efficiency`, `${id}: efficiency is a fraction (0..1), not a percentage`, 'error', id); bad = true; }
      if (typeof f.power_factor === 'number' && f.power_factor > 1) { e(`${ptr}/power_factor`, `${id}: power_factor must be at most 1`, 'error', id); bad = true; }
      plan.components.push({
        id, kind, f, invalid: bad, file: COMPONENTS_FILE, line: cdoc.lineOf(ptr), ptr,
        ...(typeof raw.tag === 'string' ? { tag: raw.tag } : {}),
        ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
        safety_functions: Array.isArray(raw.safety_functions) ? (raw.safety_functions as string[]) : [],
        evidence: Array.isArray(raw.evidence) && !bad ? (raw.evidence as YamlMap[]).map((x) => ({ file: x.file as string,
          ...(typeof x.sha256 === 'string' ? { sha256: x.sha256 } : {}), ...(typeof x.kind === 'string' ? { kind: x.kind } : {}), ...(typeof x.title === 'string' ? { title: x.title } : {}) })) : [],
      });
    });
  }

  // ---- circuits.yaml
  const kdoc = readYamlFile(root, CIRCUITS_FILE, diagnostics, 'EL-CIRCUITS');
  plan.circuitsDoc = kdoc;
  if (kdoc) {
    const e = (ptr: string, message: string, subject?: string) =>
      diagnostics.push({ severity: 'error', rule: 'EL-CIRCUIT-FIELD', file: CIRCUITS_FILE, line: kdoc.lineOf(ptr), message, ...(subject ? { subject } : {}) });
    const v = kdoc.value;
    if (!isObj(v)) e('', 'circuits.yaml must be a mapping with "supply" and "circuits"');
    else {
      const s = v.supply;
      if (!isObj(s)) e('/supply', 'missing "supply" (voltage_v, phases)');
      else {
        let ok = true;
        if (!typeOk('number', s.voltage_v ?? null)) { e('/supply/voltage_v', 'supply.voltage_v must be a positive number'); ok = false; }
        if (!typeOk('phases', s.phases ?? null)) { e('/supply/phases', 'supply.phases must be 1 or 3'); ok = false; }
        for (const k of ['frequency_hz', 'ambient_c'] as const) if (s[k] !== undefined && typeof s[k] !== 'number') { e(`/supply/${k}`, `supply.${k} must be a number`); ok = false; }
        if (ok) plan.supply = { voltage_v: s.voltage_v as number, phases: s.phases as Phases,
          ...(typeof s.frequency_hz === 'number' ? { frequency_hz: s.frequency_hz } : {}),
          ...(typeof s.earthing === 'string' ? { earthing: s.earthing } : {}),
          ...(typeof s.ambient_c === 'number' ? { ambient_c: s.ambient_c } : {}) };
      }
      if (!Array.isArray(v.circuits)) e('/circuits', 'missing "circuits" list');
      else v.circuits.forEach((raw, i) => {
        const ptr = `/circuits/${i}`;
        if (!isObj(raw) || typeof raw.id !== 'string') return e(ptr, 'a circuit needs an "id"');
        const id = raw.id;
        const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : (e(ptr, `${id}: "${k}" must be a component ID`, id), ''));
        const list = (k: string) => (raw[k] === undefined ? [] : typeOk('idlist', raw[k]) ? (raw[k] as string[]) : (e(`${ptr}/${k}`, `${id}: "${k}" must be a list of IDs`, id), []));
        const cables: CircuitCable[] = [];
        if (!Array.isArray(raw.cables) || raw.cables.length === 0) e(ptr, `${id}: "cables" must list at least one { cable, length_m }`, id);
        else raw.cables.forEach((c, j) => {
          const cp = `${ptr}/cables/${j}`;
          if (!isObj(c) || typeof c.cable !== 'string' || !typeOk('number', c.length_m ?? null)) e(cp, `${id}: each cable entry needs "cable" (ID) and "length_m" (positive number)`, id);
          else cables.push({ cable: c.cable, length_m: c.length_m as number, ptr: cp });
        });
        const known = new Set(['id', 'title', 'load', 'protection', 'switching', 'terminals', 'cables', 'safety_functions']);
        for (const k of Object.keys(raw)) if (!known.has(k)) diagnostics.push({ severity: 'warning', rule: 'EL-CIRCUIT-FIELD', file: CIRCUITS_FILE, line: kdoc.lineOf(`${ptr}/${k}`), subject: id, message: `${id}: field "${k}" is not known; ignored` });
        plan.circuits.push({ id, load: str('load'), protection: str('protection'), switching: list('switching'), terminals: list('terminals'),
          safety_functions: list('safety_functions'), cables, line: kdoc.lineOf(ptr), ptr,
          ...(typeof raw.title === 'string' ? { title: raw.title } : {}) });
      });
    }
  }
  return { plan, diagnostics };
}
