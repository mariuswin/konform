// The konform loop for one machine project: contract files, layout, IDs, evidence,
// then every konform package the project declares. Writes .konform/out/*.json.

import { existsSync, statSync } from 'node:fs';
import {
  checkDefinitions, checkLayout, checkPackages, checkReferences, define, hasErrors, loadKonformConfig, loadManifest,
  newRegistry, readOpenSafetyIds, sortDiagnostics, writeOut, count,
  type Diagnostic, type MachineManifest, type Owner, type Registry,
} from '../../core/src/index.ts';
import { checkElectrical, VERSION as ELECTRICAL_VERSION, type ElectricalOutput } from '../../electrical/src/index.ts';

export const CORE_VERSION = '0.1.0';
/** packages this konform installation provides (name in konform.yaml -> version) */
export const AVAILABLE_PACKAGES: Record<string, string> = { electrical: ELECTRICAL_VERSION };

export interface CoreOutput {
  schema: 'konform/core/v0';
  tool: 'konform-core';
  version: string;
  machine: string | null;
  ok: boolean;
  counts: ReturnType<typeof count>;
  disciplines: string[];
  packages_run: string[];
  open_safety_output: string | null;
  diagnostics: Diagnostic[];
}

export interface RunResult {
  ok: boolean;
  manifest: MachineManifest | null;
  registry: Registry;
  available: Set<Owner>;
  core: CoreOutput;
  electrical: ElectricalOutput | null;
  written: string[];
}

export interface RunOptions { write?: boolean }

export function run(root: string, opts: RunOptions = {}): RunResult {
  const coreDiags: Diagnostic[] = [];
  const registry = newRegistry();
  const available = new Set<Owner>();
  let electrical: ElectricalOutput | null = null;
  const packagesRun: string[] = [];

  if (!existsSync(root) || !statSync(root).isDirectory()) throw new UsageError(`not a directory: ${root}`);

  const man = loadManifest(root);
  coreDiags.push(...man.diagnostics);
  const manifest = man.value;
  const cfg = loadKonformConfig(root);
  coreDiags.push(...cfg.diagnostics);
  if (cfg.value && cfg.doc) coreDiags.push(...checkPackages(cfg.value, AVAILABLE_PACKAGES, cfg.doc.lineOf.bind(cfg.doc)));

  let osFile: string | null = null;
  if (manifest) {
    coreDiags.push(...checkLayout(root, manifest, cfg.value?.disciplines ?? []));

    const os = readOpenSafetyIds(root);
    coreDiags.push(...os.diagnostics);
    if (os.result) {
      osFile = os.result.file;
      available.add('open-safety');
      for (const { id } of os.result.ids) define(registry, id, { file: os.result.file }, 'open-safety');
    }

    const declared = new Set(cfg.value?.disciplines ?? []);
    const wanted = cfg.value ? new Set(Object.keys(cfg.value.packages)) : new Set<string>();
    if (declared.has('electrical') && cfg.value && !wanted.has('electrical')) coreDiags.push({ severity: 'warning', rule: 'CORE-PACKAGE-NOT-LISTED', file: 'konform.yaml',
      message: 'discipline "electrical" is declared in konform.yaml but its packages do not list "electrical"; not checked', suggestion: `add packages: { electrical: "^${ELECTRICAL_VERSION}" }` });
    if (wanted.has('electrical') && !declared.has('electrical')) coreDiags.push({ severity: 'warning', rule: 'CORE-PACKAGE-UNDECLARED', file: 'konform.yaml',
      message: 'konform.yaml lists package "electrical" but not discipline "electrical" under disciplines; not run' });
    const versionOk = !coreDiags.some((d) => d.rule === 'CORE-KONFORM-VERSION');
    if (declared.has('electrical') && wanted.has('electrical') && versionOk && existsSync(`${root}/electrical`)) {
      electrical = checkElectrical(root, manifest, registry);
      available.add('konform-electrical');
      packagesRun.push('electrical');
    }
  }

  // ID checks over everything the run has seen. A diagnostic lands in the output of the
  // tool that owns the file it points at, so every diagnostic appears exactly once.
  const idDiags = [...checkDefinitions(registry), ...checkReferences(registry, available)];
  for (const d of idDiags) {
    if (electrical && d.file?.startsWith('electrical/')) electrical.diagnostics.push(d);
    else coreDiags.push(d);
  }
  if (electrical) {
    electrical.diagnostics = sortDiagnostics(electrical.diagnostics);
    electrical.counts = count(electrical.diagnostics);
    electrical.ok = !hasErrors(electrical.diagnostics);
  }

  const sorted = sortDiagnostics(coreDiags);
  const core: CoreOutput = {
    schema: 'konform/core/v0', tool: 'konform-core', version: CORE_VERSION, machine: manifest?.machine.id ?? null,
    ok: !hasErrors(sorted), counts: count(sorted), disciplines: cfg.value?.disciplines ?? [], packages_run: packagesRun,
    open_safety_output: osFile, diagnostics: sorted,
  };
  const written: string[] = [];
  if (opts.write !== false && manifest) {
    written.push(writeOut(root, 'core', core));
    if (electrical) written.push(writeOut(root, 'electrical', electrical));
  }
  return { ok: core.ok && (electrical?.ok ?? true), manifest, registry, available, core, electrical, written };
}

export class UsageError extends Error {}
