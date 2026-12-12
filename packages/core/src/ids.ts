// ID registry: one namespace per machine, a kind prefix, a number (docs/ecosystem.md §5).
// konform owns the prefix registry; each tool owns its range. A tool never fails on a
// neighbour's data: an unknown prefix or an unresolved reference is a warning.

import type { Diagnostic } from './diagnostics.ts';

export type Owner = 'open-safety' | 'konform-electrical' | 'konform-process' | 'konform-bom';

export interface PrefixEntry {
  prefix: string;
  owner: Owner;
  kind: string;
  /** set when the prefix is accepted because a member tool uses it today, not because the contract lists it */
  note?: string;
}

export const PREFIXES: readonly PrefixEntry[] = [
  { prefix: 'L', owner: 'open-safety', kind: 'limit' },
  { prefix: 'H', owner: 'open-safety', kind: 'hazard' },
  { prefix: 'SF', owner: 'open-safety', kind: 'safety function' },
  { prefix: 'M', owner: 'open-safety', kind: 'protective measure' },
  { prefix: 'EV', owner: 'open-safety', kind: 'evidence' },
  // open-safety v0 writes evidence as E-01 … (examples/bench-drill/safety/05-evidence.md);
  // the contract lists EV-. Accepted so reading open-safety's real output does not warn.
  { prefix: 'E', owner: 'open-safety', kind: 'evidence', note: 'open-safety v0 form; contract §5 lists EV-' },
  { prefix: 'EL', owner: 'konform-electrical', kind: 'electrical item' },
  { prefix: 'PR', owner: 'konform-process', kind: 'process item' },
  { prefix: 'BOM', owner: 'konform-bom', kind: 'parts list item' },
];

const ID_RE = /^([A-Z]+)-(\d+)$/;

export interface ParsedId { prefix: string; number: number }

export function parseId(id: string): ParsedId | null {
  const m = ID_RE.exec(id);
  return m ? { prefix: m[1], number: Number(m[2]) } : null;
}

export function prefixEntry(id: string): PrefixEntry | undefined {
  const p = parseId(id);
  return p ? PREFIXES.find((e) => e.prefix === p.prefix) : undefined;
}

export function ownerOf(id: string): Owner | undefined {
  return prefixEntry(id)?.owner;
}

export interface Where { file: string; line?: number }

export interface Registry {
  /** every definition site of every ID (duplicates have length > 1) */
  defined: Map<string, (Where & { by: string })[]>;
  /** every reference site */
  references: { id: string; from: string; at: Where }[];
}

export function newRegistry(): Registry {
  return { defined: new Map(), references: [] };
}

/** `by` names the producer (konform-electrical, open-safety output …) */
export function define(reg: Registry, id: string, at: Where, by: string): void {
  const list = reg.defined.get(id) ?? [];
  list.push({ ...at, by });
  reg.defined.set(id, list);
}

export function reference(reg: Registry, id: string, from: string, at: Where): void {
  reg.references.push({ id, from, at });
}

/**
 * Check what a tool defines in its own files: format, prefix ownership, duplicates.
 * `owner` is the tool whose files are being checked; IDs outside its range are
 * warnings (never errors), duplicates are errors (an ID is the only cross-tool reference).
 */
export function checkDefinitions(reg: Registry): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const [id, sites] of reg.defined) {
    const p = parseId(id);
    if (!p) {
      for (const s of sites) out.push({ severity: 'error', rule: 'CORE-ID-FORMAT', subject: id, file: s.file, line: s.line,
        message: `"${id}" is not an ID: expected PREFIX-NUMBER such as EL-01`, suggestion: 'use an uppercase prefix, a dash and a number' });
      continue;
    }
    const entry = PREFIXES.find((e) => e.prefix === p.prefix);
    for (const s of sites) {
      if (!entry) {
        out.push({ severity: 'warning', rule: 'CORE-ID-UNKNOWN-PREFIX', subject: id, file: s.file, line: s.line,
          message: `ID prefix "${p.prefix}-" is not in the konform prefix registry`, suggestion: `registered prefixes: ${PREFIXES.map((e) => e.prefix + '-').join(', ')}` });
      } else if (s.by.startsWith('konform-') && entry.owner !== s.by) {
        out.push({ severity: 'warning', rule: 'CORE-ID-FOREIGN-RANGE', subject: id, file: s.file, line: s.line,
          message: `${id} is defined by ${s.by}, but prefix "${p.prefix}-" belongs to ${entry.owner}` });
      }
    }
    if (sites.length > 1) {
      const [first, ...rest] = sites;
      for (const s of rest) out.push({ severity: 'error', rule: 'CORE-ID-DUPLICATE', subject: id, file: s.file, line: s.line,
        message: `duplicate ID ${id} (first defined at ${first.file}${first.line ? ':' + first.line : ''})`, suggestion: 'IDs are never reused: give this item the next free number' });
    }
  }
  return out;
}

/**
 * Unresolved references. `available` says which owners' data was actually read; a
 * reference into an owner whose output is absent is reported as "cannot check", still a warning.
 */
export function checkReferences(reg: Registry, available: ReadonlySet<Owner>): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const r of reg.references) {
    if (reg.defined.has(r.id)) continue;
    const p = parseId(r.id);
    const owner = ownerOf(r.id);
    let message: string;
    if (!p) message = `reference "${r.id}" is not an ID (expected PREFIX-NUMBER)`;
    else if (!owner) message = `reference ${r.id} has an unregistered prefix "${p.prefix}-"`;
    else if (!available.has(owner)) message = `cannot resolve ${r.id}: no output from ${owner} found in this project`;
    else message = `${r.id} is not defined by ${owner}`;
    out.push({ severity: 'warning', rule: 'CORE-ID-UNRESOLVED', subject: r.id, file: r.at.file, line: r.at.line, message,
      suggestion: owner === 'open-safety' && !available.has(owner) ? 'run `open-safety check` on this project to produce .open-safety/model.json' : undefined });
  }
  return out;
}
