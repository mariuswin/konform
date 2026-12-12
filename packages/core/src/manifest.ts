// machine.yaml: identity, characteristics, standards, disciplines (docs/ecosystem.md §4).
// Stays compatible with open-safety's `schema: open-safety/v0`: the keys open-safety
// writes are accepted and kept as they are; `disciplines` is the additive konform key.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';
import { isObj, parseYaml, YamlError, type YamlDoc, type YamlMap, type YamlValue } from './yaml.ts';

export const MACHINE_FILE = 'machine.yaml';
export const MACHINE_SCHEMAS = ['open-safety/v0'] as const;
export const DISCIPLINES = ['safety', 'electrical', 'process', 'cad', 'bom'] as const;
export type Discipline = (typeof DISCIPLINES)[number];

/** keys open-safety v0 writes; konform reads what it needs and leaves the rest alone */
const OPEN_SAFETY_KEYS = ['characteristics', 'editions', 'regulations', 'standards', 'packs', 'include'];
const KNOWN_KEYS = new Set(['schema', 'machine', 'disciplines', ...OPEN_SAFETY_KEYS]);

export interface StandardRef { ref: string; scope?: string }

export interface MachineManifest {
  schema: string;
  machine: { id: string; name: string; type?: string; model?: string; manufacturer?: string; description?: string };
  characteristics: YamlMap;
  editions: YamlMap;
  regulations: string[];
  standards: StandardRef[];
  /** open-safety pack declarations, passed through untouched */
  packs: YamlValue[];
  /** open-safety `include` (directories with its Markdown model) */
  include: string[];
  disciplines: Discipline[];
}

export interface Loaded<T> {
  value: T | null;
  doc: YamlDoc | null;
  diagnostics: Diagnostic[];
}

/** Read and parse a YAML contract file; parse errors become diagnostics with a line. */
export function readYamlFile(root: string, rel: string, diags: Diagnostic[], rulePrefix: string): YamlDoc | null {
  const path = join(root, rel);
  if (!existsSync(path)) {
    diags.push({ severity: 'error', rule: `${rulePrefix}-MISSING`, file: rel, message: `${rel} not found` });
    return null;
  }
  try {
    return parseYaml(readFileSync(path, 'utf8'));
  } catch (e) {
    const line = e instanceof YamlError ? e.line : undefined;
    diags.push({ severity: 'error', rule: `${rulePrefix}-YAML`, file: rel, line, message: `invalid YAML: ${(e as Error).message}` });
    return null;
  }
}

const strList = (v: YamlValue | undefined): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null;

export function loadManifest(root: string): Loaded<MachineManifest> {
  const diagnostics: Diagnostic[] = [];
  const doc = readYamlFile(root, MACHINE_FILE, diagnostics, 'CORE-MANIFEST');
  if (!doc) return { value: null, doc, diagnostics };
  const at = (ptr: string) => ({ file: MACHINE_FILE, line: doc.lineOf(ptr) });
  const err = (ptr: string, message: string, suggestion?: string) =>
    diagnostics.push({ severity: 'error', rule: 'CORE-MANIFEST-FIELD', ...at(ptr), message, suggestion });

  const v = doc.value;
  if (!isObj(v)) {
    err('', 'machine.yaml must be a mapping');
    return { value: null, doc, diagnostics };
  }

  if (typeof v.schema !== 'string') err('/schema', 'missing "schema"', `add "schema: ${MACHINE_SCHEMAS[0]}"`);
  else if (!(MACHINE_SCHEMAS as readonly string[]).includes(v.schema)) err('/schema', `unsupported schema "${v.schema}"`, `supported: ${MACHINE_SCHEMAS.join(', ')}`);

  const m = v.machine;
  if (!isObj(m)) err('/machine', 'missing "machine" mapping with id and name');
  else {
    if (typeof m.id !== 'string' || !m.id) err('/machine/id', 'missing machine.id');
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(m.id)) err('/machine/id', `machine.id "${m.id}" must be a lowercase slug such as bd-350`);
    if (typeof m.name !== 'string' || !m.name) err('/machine/name', 'missing machine.name');
  }

  for (const k of ['characteristics', 'editions'] as const) {
    if (v[k] !== undefined && !isObj(v[k])) err(`/${k}`, `"${k}" must be a mapping`);
  }
  const regulations = strList(v.regulations);
  if (!regulations) err('/regulations', '"regulations" must be a list of strings');
  const include = strList(v.include);
  if (!include) err('/include', '"include" must be a list of strings');

  const standards: StandardRef[] = [];
  if (v.standards !== undefined) {
    if (!Array.isArray(v.standards)) err('/standards', '"standards" must be a list');
    else v.standards.forEach((s, i) => {
      if (isObj(s) && typeof s.ref === 'string') standards.push({ ref: s.ref, ...(typeof s.scope === 'string' ? { scope: s.scope } : {}) });
      else err(`/standards/${i}`, 'a standard needs "ref" (and optionally "scope")');
    });
  }
  if (v.packs !== undefined && !Array.isArray(v.packs)) err('/packs', '"packs" must be a list');

  const disciplines: Discipline[] = [];
  const dl = strList(v.disciplines);
  if (!dl) err('/disciplines', '"disciplines" must be a list of strings');
  else dl.forEach((d, i) => {
    if (!(DISCIPLINES as readonly string[]).includes(d)) err(`/disciplines/${i}`, `unknown discipline "${d}"`, `known: ${DISCIPLINES.join(', ')}`);
    else if (disciplines.includes(d as Discipline)) err(`/disciplines/${i}`, `discipline "${d}" listed twice`);
    else disciplines.push(d as Discipline);
  });

  for (const k of Object.keys(v)) {
    if (!KNOWN_KEYS.has(k)) diagnostics.push({ severity: 'note', rule: 'CORE-MANIFEST-UNKNOWN-KEY', ...at(`/${k}`),
      message: `machine.yaml key "${k}" is not part of the contract; konform ignores it` });
  }

  if (diagnostics.some((d) => d.severity === 'error')) return { value: null, doc, diagnostics };
  const mm = m as YamlMap;
  const opt = (k: string) => (typeof mm[k] === 'string' ? { [k]: mm[k] as string } : {});
  return {
    doc,
    diagnostics,
    value: {
      schema: v.schema as string,
      machine: { id: mm.id as string, name: mm.name as string, ...opt('type'), ...opt('model'), ...opt('manufacturer'), ...opt('description') },
      characteristics: (v.characteristics as YamlMap | undefined) ?? {},
      editions: (v.editions as YamlMap | undefined) ?? {},
      regulations: regulations ?? [],
      standards,
      packs: (v.packs as YamlValue[] | undefined) ?? [],
      include: include ?? [],
      disciplines,
    },
  };
}
