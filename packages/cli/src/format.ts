// Human-readable output: one line per diagnostic, file:line first so editors can jump.

import type { Diagnostic, Registry, Owner } from '../../core/src/index.ts';
import { PREFIXES, parseId } from '../../core/src/index.ts';
import type { ElectricalOutput } from '../../electrical/src/index.ts';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: number) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const bold = c(1), red = c(31), yellow = c(33), cyan = c(36), dim = c(2), green = c(32);

const SEV = { error: red('error  '), warning: yellow('warning'), note: cyan('note   ') };

export function formatDiagnostic(d: Diagnostic): string {
  const where = d.file ? `${d.file}${d.line ? ':' + d.line : ''}` : '(project)';
  let s = `${where}  ${SEV[d.severity]}  ${dim(d.rule)}  ${d.message}`;
  if (d.suggestion) s += `\n    ${dim('→ ' + d.suggestion)}`;
  return s;
}

export function formatDiagnostics(title: string, diags: readonly Diagnostic[]): string {
  if (diags.length === 0) return '';
  return `${bold(title)}\n${diags.map(formatDiagnostic).join('\n')}\n`;
}

const fmtA = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x} A`);

export function formatElectricalSummary(e: ElectricalOutput): string {
  const lines = [bold('Electrical (computed)')];
  if (e.supply) lines.push(`  supply ${e.supply.voltage_v} V ${e.supply.phases}-phase${e.supply.frequency_hz ? ` ${e.supply.frequency_hz} Hz` : ''}${e.supply.earthing ? ` ${e.supply.earthing}` : ''}`);
  for (const k of e.circuits) {
    lines.push(`  ${bold(k.id)}${k.title ? ' ' + k.title : ''}`);
    const dc = k.design_current;
    lines.push(`    Ib ${dc ? `${dc.ib_a} A (${dc.basis}${dc.assumptions.length ? '; ' + dc.assumptions.join(', ') : ''})` : '— (not determined)'}`);
    if (k.protection) {
      const p = k.protection;
      const label = p.kind === 'breaker' ? `breaker ${p.characteristic ?? ''}${p.rated_current_a} A` : `fuse ${p.class ?? ''} ${p.rated_current_a} A`;
      lines.push(`    ${p.id} ${label}${p.overload_setting_a ? `, overload set ${p.overload_setting_a} A` : ''}, I2 ${fmtA(p.conventional_current_a)}, smallest preferred ≥ Ib: ${fmtA(p.smallest_preferred_rating_a)}`);
    }
    for (const cb of k.cables) lines.push(`    ${cb.id}${cb.tag ? ' ' + cb.tag : ''} ${cb.cross_section_mm2} mm² ${cb.installation ?? '(method?)'} ${cb.length_m} m: Iz ${fmtA(cb.iz_a)}`);
    const co = k.coordination;
    const yn = (b: boolean | null) => (b === null ? dim('n/a') : b ? green('yes') : red('NO'));
    lines.push(`    Ib ≤ In ${yn(co.ib_le_in)}   In ≤ Iz ${yn(co.in_le_iz)}   I2 ≤ 1.45·Iz ${yn(co.i2_le_limit)}`);
    if (k.voltage_drop) lines.push(`    ΔU ${k.voltage_drop.volts} V = ${k.voltage_drop.percent} % (limit ${k.voltage_drop.limit_percent} %) ${k.voltage_drop.within_limit ? green('ok') : red('exceeded')}`);
  }
  const unverified = e.data_sources.filter((t) => !t.verified).length;
  if (unverified) lines.push(dim(`  ${unverified} of ${e.data_sources.length} reference tables are not verified against the standard; see data_sources in electrical.json`));
  return lines.join('\n') + '\n';
}

export function formatIds(reg: Registry, available: ReadonlySet<Owner>, refDiags: readonly Diagnostic[], dupDiags: readonly Diagnostic[]): string {
  const out: string[] = [];
  const groups = new Map<string, string[]>();
  for (const id of [...reg.defined.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const p = parseId(id)?.prefix ?? '(invalid)';
    groups.set(p, [...(groups.get(p) ?? []), id]);
  }
  for (const e of PREFIXES) {
    const ids = groups.get(e.prefix) ?? [];
    const src = available.has(e.owner as Owner) ? '' : dim(' (no output from this owner in the project)');
    out.push(`${bold(e.prefix + '-')}  ${e.kind}, ${e.owner}${e.note ? dim(' — ' + e.note) : ''}${src}`);
    for (const id of ids) {
      const sites = reg.defined.get(id)!;
      out.push(`  ${id.padEnd(8)} ${sites.map((s) => `${s.file}${s.line ? ':' + s.line : ''}`).join(', ')}${sites.length > 1 ? red('  DUPLICATE') : ''}`);
    }
    groups.delete(e.prefix);
  }
  for (const [p, ids] of groups) {
    out.push(`${bold(p + (p.startsWith('(') ? '' : '-'))}  ${yellow('unregistered prefix')}`);
    for (const id of ids) out.push(`  ${id.padEnd(8)} ${reg.defined.get(id)!.map((s) => `${s.file}${s.line ? ':' + s.line : ''}`).join(', ')}`);
  }
  out.push('');
  out.push(bold(`References (${reg.references.length})`));
  for (const r of reg.references) out.push(`  ${r.from} → ${r.id}  ${reg.defined.has(r.id) ? green('resolved') : yellow('unresolved')}  ${dim(`${r.at.file}${r.at.line ? ':' + r.at.line : ''}`)}`);
  out.push('');
  out.push(formatDiagnostics('Diagnostics', [...dupDiags, ...refDiags]) || dim('no duplicate or unresolved IDs\n'));
  return out.join('\n');
}
