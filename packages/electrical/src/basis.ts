// electrical/design-basis.yaml: the values the checker needs that are not ratings of a
// single part — conductor ampacity, the coordination factor, the voltage-drop limit the
// project applies, conductor constants, the motor-protection threshold. Every entry
// carries its own source. Nothing here has a default: konform ships no normative values.

import { isObj, parseSource, readYamlFile, type Cited, type Diagnostic, type Source, type YamlDoc, type YamlMap } from '../../core/src/index.ts';
import { INSTALLATION_METHODS, type InstallationMethod } from './reference.ts';

export const BASIS_FILE = 'electrical/design-basis.yaml';

export interface AmpacityEntry {
  cross_section_mm2: number;
  installation: InstallationMethod;
  iz_a: Cited<number>;
  ambient_c?: number;
  conditions?: string;
  line: number;
}

export interface Basis {
  ampacity: AmpacityEntry[];
  coordination?: { i2_limit_factor: Cited<number> };
  voltage_drop?: { limit_percent: Cited<number> };
  conductor?: { resistivity_ohm_mm2_per_m_20c: Cited<number>; temperature_coefficient_per_k: Cited<number>; temperature_c: Cited<number> };
  motor_protection?: { overload_required_above_kw: Cited<number> };
  doc: YamlDoc | null;
  /** every declared value with its source, for assumption notes */
  cited: { what: string; source: Source; file: string; line?: number }[];
}

/** How to declare each section; quoted in the "missing declaration" errors. */
export const HOW_TO_DECLARE = {
  ampacity: (cs: number, m: string) => `add to ${BASIS_FILE} under ampacity: - { cross_section_mm2: ${cs}, installation: ${m}, iz_a: <A>, ambient_c: <°C>, source: { kind: clause | manufacturer | assumption, ref: "…" } }`,
  coordination: `add to ${BASIS_FILE}: coordination: { i2_limit_factor: <k in I2 ≤ k·Iz>, source: { kind: clause, ref: "<standard>, <clause>" } }`,
  voltage_drop: `add to ${BASIS_FILE}: voltage_drop: { limit_percent: <%>, source: { kind: clause | assumption, ref: "…" } } — the limit is the project's choice; cite the clause if you rely on one`,
  conductor: `add to ${BASIS_FILE}: conductor: { resistivity_ohm_mm2_per_m_20c: <ρ20>, temperature_coefficient_per_k: <α>, temperature_c: <θ>, source: { kind, ref } }`,
  motor_protection: `add to ${BASIS_FILE}: motor_protection: { overload_required_above_kw: <kW>, source: { kind: clause, ref: "<standard>, <clause>" } }`,
};

const SECTIONS: Record<string, string[]> = {
  coordination: ['i2_limit_factor'],
  voltage_drop: ['limit_percent'],
  conductor: ['resistivity_ohm_mm2_per_m_20c', 'temperature_coefficient_per_k', 'temperature_c'],
  motor_protection: ['overload_required_above_kw'],
};

export function loadBasis(root: string): { basis: Basis; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const basis: Basis = { ampacity: [], doc: null, cited: [] };
  const doc = readYamlFile(root, BASIS_FILE, diagnostics, 'EL-BASIS');
  basis.doc = doc;
  if (!doc) return { basis, diagnostics };
  const err = (ptr: string, message: string, suggestion?: string) =>
    diagnostics.push({ severity: 'error', rule: 'EL-BASIS-FIELD', file: BASIS_FILE, line: doc.lineOf(ptr), message, ...(suggestion ? { suggestion } : {}) });
  const at = (ptr: string) => `${BASIS_FILE}:${doc.lineOf(ptr)}`;
  const v = doc.value;
  if (!isObj(v)) { err('', 'design-basis.yaml must be a mapping'); return { basis, diagnostics }; }

  const src = (m: YamlMap, ptr: string, what: string): Source | null => {
    const { source, problems } = parseSource(m.source);
    if (!source) err(`${ptr}/source`, `${what}: ${problems.join('; ')}`, 'every declared value needs source: { kind: manufacturer | clause | assumption, ref: "…" }');
    return source;
  };
  const posnum = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x > 0;

  if (v.ampacity !== undefined) {
    if (!Array.isArray(v.ampacity)) err('/ampacity', '"ampacity" must be a list');
    else v.ampacity.forEach((e, i) => {
      const ptr = `/ampacity/${i}`;
      if (!isObj(e)) return err(ptr, 'an ampacity entry must be a mapping');
      let ok = true;
      if (!posnum(e.cross_section_mm2)) { err(ptr, 'ampacity entry needs cross_section_mm2 (positive number)'); ok = false; }
      if (typeof e.installation !== 'string' || !(INSTALLATION_METHODS as readonly string[]).includes(e.installation)) { err(ptr, `ampacity entry needs installation: ${INSTALLATION_METHODS.join(' | ')}`); ok = false; }
      if (!posnum(e.iz_a)) { err(ptr, 'ampacity entry needs iz_a (positive number, A)'); ok = false; }
      if (e.ambient_c !== undefined && typeof e.ambient_c !== 'number') { err(`${ptr}/ambient_c`, 'ambient_c must be a number'); ok = false; }
      for (const k of Object.keys(e)) if (!['cross_section_mm2', 'installation', 'iz_a', 'ambient_c', 'conditions', 'source'].includes(k)) err(`${ptr}/${k}`, `ampacity key "${k}" is not known`);
      const what = `Iz ${e.cross_section_mm2} mm² ${e.installation}`;
      const s = src(e, ptr, what);
      if (!ok || !s) return;
      const dup = basis.ampacity.find((a) => a.cross_section_mm2 === e.cross_section_mm2 && a.installation === e.installation);
      if (dup) return err(ptr, `ampacity for ${e.cross_section_mm2} mm² ${e.installation} declared twice (first at line ${dup.line})`);
      basis.ampacity.push({ cross_section_mm2: e.cross_section_mm2 as number, installation: e.installation as InstallationMethod,
        iz_a: { value: e.iz_a as number, unit: 'A', source: s, at: at(ptr) }, line: doc.lineOf(ptr),
        ...(typeof e.ambient_c === 'number' ? { ambient_c: e.ambient_c } : {}), ...(typeof e.conditions === 'string' ? { conditions: e.conditions } : {}) });
      basis.cited.push({ what, source: s, file: BASIS_FILE, line: doc.lineOf(ptr) });
    });
  }

  for (const [section, keys] of Object.entries(SECTIONS)) {
    const m = v[section];
    if (m === undefined) continue;
    const ptr = `/${section}`;
    if (!isObj(m)) { err(ptr, `"${section}" must be a mapping`); continue; }
    let ok = true;
    for (const k of keys) {
      const x = m[k];
      const valid = k === 'temperature_c' ? typeof x === 'number' && Number.isFinite(x) : posnum(x);
      if (!valid) { err(ptr, `${section}.${k} must be declared as a number`, (HOW_TO_DECLARE as Record<string, unknown>)[section] as string); ok = false; }
    }
    for (const k of Object.keys(m)) if (![...keys, 'source'].includes(k)) err(`${ptr}/${k}`, `${section} key "${k}" is not known`);
    const s = src(m, ptr, section);
    if (!ok || !s) continue;
    const entry = Object.fromEntries(keys.map((k) => [k, { value: m[k] as number, source: s, at: at(`${ptr}/${k}`) }]));
    (basis as unknown as Record<string, unknown>)[section] = entry;
    basis.cited.push({ what: keys.map((k) => `${section}.${k}`).join(', '), source: s, file: BASIS_FILE, line: doc.lineOf(ptr) });
  }
  for (const k of Object.keys(v)) if (!['ampacity', ...Object.keys(SECTIONS)].includes(k)) diagnostics.push({ severity: 'warning', rule: 'EL-BASIS-FIELD', file: BASIS_FILE, line: doc.lineOf(`/${k}`), message: `design-basis key "${k}" is not known; ignored` });
  return { basis, diagnostics };
}
