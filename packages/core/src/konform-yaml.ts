// konform.yaml: which konform packages this project uses, and which versions.
//
//   schema: konform/v0
//   disciplines: [electrical]          # which discipline directories this project has
//   packages:
//     electrical: ">=0.2.0 <0.3.0"

import type { Diagnostic } from './diagnostics.ts';
import { DISCIPLINES, readYamlFile, type Discipline, type Loaded } from './manifest.ts';
import { satisfies, validRange } from './semver.ts';
import { isObj } from './yaml.ts';

export const KONFORM_FILE = 'konform.yaml';
export const KONFORM_SCHEMA = 'konform/v0';

export interface KonformConfig {
  schema: string;
  /** discipline directories this project declares (konform's key, not machine.yaml's) */
  disciplines: Discipline[];
  /** package name (electrical, process …) -> semver range */
  packages: Record<string, string>;
}

export function loadKonformConfig(root: string): Loaded<KonformConfig> {
  const diagnostics: Diagnostic[] = [];
  const doc = readYamlFile(root, KONFORM_FILE, diagnostics, 'CORE-KONFORM');
  if (!doc) return { value: null, doc, diagnostics };
  const err = (ptr: string, message: string, suggestion?: string) =>
    diagnostics.push({ severity: 'error', rule: 'CORE-KONFORM-FIELD', file: KONFORM_FILE, line: doc.lineOf(ptr), message, suggestion });
  const v = doc.value;
  if (!isObj(v)) {
    err('', 'konform.yaml must be a mapping');
    return { value: null, doc, diagnostics };
  }
  if (v.schema !== KONFORM_SCHEMA) err('/schema', `"schema" must be ${KONFORM_SCHEMA}`);
  const disciplines: Discipline[] = [];
  if (v.disciplines !== undefined) {
    if (!Array.isArray(v.disciplines) || !v.disciplines.every((d) => typeof d === 'string')) err('/disciplines', '"disciplines" must be a list of strings');
    else v.disciplines.forEach((d, i) => {
      if (!(DISCIPLINES as readonly string[]).includes(d as string)) err(`/disciplines/${i}`, `unknown discipline "${d}"`, `known: ${DISCIPLINES.join(', ')}`);
      else if (disciplines.includes(d as Discipline)) err(`/disciplines/${i}`, `discipline "${d}" listed twice`);
      else disciplines.push(d as Discipline);
    });
  }
  const packages: Record<string, string> = {};
  if (v.packages !== undefined) {
    if (!isObj(v.packages)) err('/packages', '"packages" must be a mapping of package name to version range');
    else for (const [name, range] of Object.entries(v.packages)) {
      if (typeof range !== 'string' || !validRange(range)) err(`/packages/${name}`, `version range for "${name}" must be a string such as ">=0.1.0 <0.2.0"`);
      else packages[name] = range;
    }
  }
  for (const k of Object.keys(v)) {
    if (!['schema', 'disciplines', 'packages'].includes(k)) diagnostics.push({ severity: 'note', rule: 'CORE-KONFORM-UNKNOWN-KEY', file: KONFORM_FILE, line: doc.lineOf(`/${k}`), message: `konform.yaml key "${k}" is ignored` });
  }
  if (diagnostics.some((d) => d.severity === 'error')) return { value: null, doc, diagnostics };
  return { value: { schema: KONFORM_SCHEMA, disciplines, packages }, doc, diagnostics };
}

/** Compare the declared packages with the ones this konform installation provides. */
export function checkPackages(cfg: KonformConfig, available: Record<string, string>, lineOf: (ptr: string) => number): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const [name, range] of Object.entries(cfg.packages)) {
    const line = lineOf(`/packages/${name}`);
    const have = available[name];
    if (have === undefined) out.push({ severity: 'warning', rule: 'CORE-KONFORM-UNKNOWN-PACKAGE', file: KONFORM_FILE, line,
      message: `package "${name}" is not provided by this konform installation; not run`, suggestion: `available: ${Object.keys(available).join(', ')}` });
    else if (!satisfies(have, range)) out.push({ severity: 'error', rule: 'CORE-KONFORM-VERSION', file: KONFORM_FILE, line,
      message: `package "${name}" ${have} does not satisfy "${range}"` });
  }
  return out;
}
