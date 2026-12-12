// Human-readable output: one line per diagnostic, file:line first so editors can jump.

import type { Cited, Diagnostic, Registry, Owner } from '../../core/src/index.ts';
import { formatSource, PREFIXES, parseId } from '../../core/src/index.ts';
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

export function formatElectricalSummary(e: ElectricalOutput): string {
  const num = new Map(e.citations.map((c) => [JSON.stringify(c.source), c.n]));
  const ref = (c: Cited<unknown> | null | undefined) => (c ? dim(`[${num.get(JSON.stringify(c.source)) ?? '?'}]`) : '');
  const val = (c: Cited<unknown> | null | undefined, unit = '') => (c ? `${c.value}${unit}${ref(c)}` : '—');
  const lines = [bold('Electrical (computed from declared values; [n] = source below)')];
  if (e.supply) lines.push(`  supply ${e.supply.voltage_v} V ${e.supply.phases}-phase${e.supply.frequency_hz ? ` ${e.supply.frequency_hz} Hz` : ''}${e.supply.earthing ? ` ${e.supply.earthing}` : ''}${e.supply.ambient_c !== undefined ? `, ambient ${e.supply.ambient_c} °C` : ''}`);
  for (const k of e.circuits) {
    lines.push(`  ${bold(k.id)}${k.title ? ' ' + k.title : ''}`);
    const dc = k.design_current;
    lines.push(`    Ib ${dc ? `${dc.ib_a} A (${dc.basis}) from ${Object.entries(dc.inputs).map(([n, c]) => `${n} ${val(c, c.unit ? ' ' + c.unit : '')}`).join(', ')}` : '— (not determined)'}`);
    if (k.protection) {
      const p = k.protection;
      const type = p.characteristic ? `curve ${val(p.characteristic)}` : `class ${val(p.class)}`;
      const i2 = p.i2_a ? `I2 ${p.i2_a.value} A (${p.i2_a.formula}${p.i2_a.inputs.i2_factor ? `, i2_factor ${val(p.i2_a.inputs.i2_factor)}` : p.i2_a.inputs.i2_a ? ` ${ref(p.i2_a.inputs.i2_a)}` : ''})` : 'I2 —';
      lines.push(`    ${p.id} ${p.kind} In ${val(p.rated_current_a, ' A')}, ${type}${p.overload_setting_a ? `, overload set ${p.overload_setting_a} A` : ''}, ${i2}`);
    }
    for (const cb of k.cables) lines.push(`    ${cb.id}${cb.tag ? ' ' + cb.tag : ''} ${cb.cross_section_mm2} mm² ${cb.installation ?? '(method?)'} ${cb.length_m} m: Iz ${val(cb.iz_a, ' A')}`);
    for (const dv of k.devices) lines.push(`    ${dv.id} ${dv.kind} ${dv.field} ${val(dv.rating, ' A')}${dv.ok === false ? red(' < Ib') : ''}`);
    const co = k.coordination;
    const yn = (b: boolean | null) => (b === null ? dim('n/a') : b ? green('yes') : red('NO'));
    lines.push(`    Ib ≤ In ${yn(co.ib_le_in)}   Ib ≤ Iz ${yn(co.ib_le_iz)}   In ≤ Iz ${yn(co.in_le_iz)}   I2 ≤ ${co.i2_limit_factor ? val(co.i2_limit_factor) : 'k'}·Iz ${yn(co.i2_le_limit)}`);
    if (k.voltage_drop) {
      const v = k.voltage_drop;
      lines.push(`    ΔU ${v.volts} V = ${v.percent} % (ρθ ${v.resistivity.value} Ω·mm²/m ${ref(v.resistivity.inputs.resistivity_ohm_mm2_per_m_20c as Cited<unknown>)}; limit ${val(v.limit_percent, ' %')}) ${v.within_limit === null ? dim('no limit') : v.within_limit ? green('ok') : red('exceeded')}`);
    }
  }
  if (e.citations.length) {
    lines.push(bold('  Sources'));
    for (const c of e.citations) lines.push(`  [${c.n}] ${c.source.kind === 'assumption' ? yellow(formatSource(c.source)) : formatSource(c.source)}\n      ${dim('backs: ' + c.backs.map((b) => b.replace(/ \(.*\)$/, '')).join('; '))}`);
  }
  const kinds = { manufacturer: 0, clause: 0, assumption: 0 };
  for (const c of e.citations) kinds[c.source.kind]++;
  const read = kinds.manufacturer + kinds.clause;
  lines.push(`  ${bold('Citations:')} ${read} declared as read (${kinds.manufacturer} manufacturer, ${kinds.clause} clause; konform checks their shape, not that they were read), ${kinds.assumption} ${kinds.assumption === 1 ? 'is an assumption' : 'are assumptions'}`);
  lines.push(dim(`  reference tables (${e.reference_tables.length}) are non-normative and only feed plausibility warnings`));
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
