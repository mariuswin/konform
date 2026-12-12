// Citations. konform ships no normative values: every value a check relies on is a
// project input carrying its own source, and that source travels into the output so
// a reviewer can trace each number to a data sheet, a clause or a stated assumption.
//
//   source: { kind: manufacturer, ref: "<document name>", part_number: "…" | url: "…" }
//   source: { kind: clause,       ref: "<standard>, <table/clause>" }   e.g. "EN 60204-1:2018, Table 6"
//   source: { kind: assumption,   ref: "<what is assumed and why>" }    reported as a note
//
// `manufacturer` and `clause` mean: the author read this document at this location.
// A guessed or remembered citation is a defect and must be declared `assumption`.
// konform cannot check that a document was read; parseSource only checks the SHAPE
// of a citation (kind known, ref present, standard + locator, part number or url).

import type { Diagnostic } from './diagnostics.ts';
import { isObj, type YamlValue } from './yaml.ts';

export const SOURCE_KINDS = ['manufacturer', 'clause', 'assumption'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export interface Source {
  kind: SourceKind;
  ref: string;
  url?: string;
  part_number?: string;
}

/** a value used by a calculation, with where it was declared and what backs it */
export interface Cited<T = number | string> {
  value: T;
  unit?: string;
  source: Source;
  /** file:line of the declaration */
  at: string;
}

/** a standard designation followed by a number: EN 60204-1, IEC 60364-4-43, DIN VDE 0298-4 … */
const STANDARD_RE = /\b(EN|IEC|ISO|DIN|VDE|HD|CENELEC|NFPA|UL)\b[^,;]*?\d/;
/** a table, annex or clause locator: "Table 6", "Annex D", "7.3", "433.1" */
const LOCATOR_RE = /\b(Table|Tabelle|Annex|Anhang|clause|Abschnitt)\b\s*[A-Z0-9]|\b\d+(\.\d+)+\b/i;

/**
 * Shape check of a `source` mapping — not a verification of the citation: it cannot tell
 * whether the document exists or says what is claimed. Returns the shape problems as
 * plain sentences (empty = well-formed).
 */
export function parseSource(v: YamlValue | undefined): { source: Source | null; problems: string[] } {
  const problems: string[] = [];
  if (v === undefined) return { source: null, problems: ['no source'] };
  if (!isObj(v)) return { source: null, problems: ['source must be a mapping { kind, ref }'] };
  const kind = v.kind;
  if (typeof kind !== 'string' || !(SOURCE_KINDS as readonly string[]).includes(kind)) problems.push(`source.kind must be one of ${SOURCE_KINDS.join(', ')}`);
  const ref = typeof v.ref === 'string' ? v.ref.trim() : '';
  if (!ref) problems.push('source.ref must name the document, clause or assumption');
  for (const k of Object.keys(v)) if (!['kind', 'ref', 'url', 'part_number'].includes(k)) problems.push(`source key "${k}" is not known (kind, ref, url, part_number)`);
  const url = typeof v.url === 'string' && v.url.trim() ? v.url.trim() : undefined;
  const part = typeof v.part_number === 'string' && v.part_number.trim() ? v.part_number.trim() : (typeof v.part_number === 'number' ? String(v.part_number) : undefined);
  if (kind === 'clause' && ref && !(STANDARD_RE.test(ref) && LOCATOR_RE.test(ref.replace(STANDARD_RE, '')))) {
    problems.push(`a clause source must have the shape "<standard>, <table/clause>", e.g. "EN 60204-1:2018, Table 6" (got "${ref}")`);
  }
  if (kind === 'manufacturer' && !url && !part) problems.push('a manufacturer source must have the document name in ref plus a url or part_number');
  if (problems.length) return { source: null, problems };
  return { source: { kind: kind as SourceKind, ref, ...(url ? { url } : {}), ...(part ? { part_number: part } : {}) }, problems };
}

export function formatSource(s: Source): string {
  return `${s.kind}: ${s.ref}${s.part_number ? `, ${s.part_number}` : ''}${s.url ? `, ${s.url}` : ''}`;
}

/** One note per distinct assumption: the report names every assumption as the author's. */
export function assumptionNotes(cited: { what: string; source: Source; file: string; line?: number }[], rule: string): Diagnostic[] {
  const seen = new Map<string, { whats: string[]; file: string; line?: number; ref: string }>();
  for (const c of cited) {
    if (c.source.kind !== 'assumption') continue;
    const key = `${c.file}\0${c.line}\0${c.source.ref}`;
    const e = seen.get(key) ?? { whats: [], file: c.file, line: c.line, ref: c.source.ref };
    if (!e.whats.includes(c.what)) e.whats.push(c.what);
    seen.set(key, e);
  }
  return [...seen.values()].map((e) => ({
    severity: 'note' as const, rule, file: e.file, ...(e.line ? { line: e.line } : {}),
    message: `author's assumption, not a cited source: ${e.whats.join(', ')} — "${e.ref}"`,
    suggestion: 'replace with a manufacturer document or a standard clause once available',
  }));
}
