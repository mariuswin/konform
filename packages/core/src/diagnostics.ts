// The Diagnostic / CheckResult model shared by every konform package.
// One shape for the terminal, for .konform/out/*.json and for agents.

export type Severity = 'error' | 'warning' | 'note';

export interface Diagnostic {
  severity: Severity;
  /** stable rule id, e.g. CORE-LAYOUT-MISSING-DIR, EL-CABLE-NOT-PROTECTED */
  rule: string;
  message: string;
  /** path relative to the machine project directory */
  file?: string;
  line?: number;
  /** the ID the diagnostic is about (EL-03, SF-01 …) */
  subject?: string;
  suggestion?: string;
}

export interface CheckResult {
  /** package that produced the result, e.g. "konform-core", "konform-electrical" */
  tool: string;
  version: string;
  ok: boolean;
  diagnostics: Diagnostic[];
}

const RANK: Record<Severity, number> = { error: 0, warning: 1, note: 2 };

export function hasErrors(diags: readonly Diagnostic[]): boolean {
  return diags.some((d) => d.severity === 'error');
}

/** Errors first, then by file, line, rule — stable for diffs of .konform/out. */
export function sortDiagnostics(diags: readonly Diagnostic[]): Diagnostic[] {
  return [...diags].sort((a, b) =>
    RANK[a.severity] - RANK[b.severity]
    || (a.file ?? '').localeCompare(b.file ?? '')
    || (a.line ?? 0) - (b.line ?? 0)
    || a.rule.localeCompare(b.rule)
    || a.message.localeCompare(b.message));
}

export function count(diags: readonly Diagnostic[]): Record<Severity, number> {
  const c: Record<Severity, number> = { error: 0, warning: 0, note: 0 };
  for (const d of diags) c[d.severity]++;
  return c;
}
