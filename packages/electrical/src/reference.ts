// NON-NORMATIVE reference tables in packages/electrical/reference/. They are used for
// exactly one thing: a plausibility warning when a value the project declares is far
// off the reference. They never pass or fail a check and never fill in a missing value.
// Every table still carries its `source` and `verified: false`.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isObj, parseYaml, type YamlMap } from '../../core/src/index.ts';

export const REFERENCE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'reference');

export interface TableMeta {
  table: string;
  file: string;
  source: string;
  verified: boolean;
  verify_against?: string;
}

export const INSTALLATION_METHODS = ['B1', 'B2', 'C', 'E'] as const;
export type InstallationMethod = (typeof INSTALLATION_METHODS)[number];

export interface AmpacityTable extends TableMeta {
  conditions: { ambient_c: number; conductor_max_c: number; material: string; insulation: string; loaded_conductors: number };
  methods: InstallationMethod[];
  /** cross-section mm² -> Iz per method */
  rows: Map<number, Record<InstallationMethod, number>>;
}

export interface ProtectiveDeviceTable extends TableMeta {
  breaker: { rated_currents_a: number[]; conventional_trip_factor: number };
  fuse_gG: { rated_currents_a: number[]; conventional_fuse_factor: { up_to_a: number; inclusive: boolean; factor: number }[] };
}

export interface CoordinationTable extends TableMeta { i2_limit_factor: number }

export interface VoltageDropTable extends TableMeta {
  max_drop_percent: number;
  copper: { resistivity_ohm_mm2_per_m_20c: number; temperature_coefficient_per_k: number };
  conductor_temperature_c: number;
}

export interface MotorProtectionTable extends TableMeta { overload_protection_above_kw: number }

export interface ReferenceData {
  ampacity: AmpacityTable;
  devices: ProtectiveDeviceTable;
  coordination: CoordinationTable;
  voltageDrop: VoltageDropTable;
  motorProtection: MotorProtectionTable;
}

function meta(file: string, dir: string): { m: TableMeta; v: YamlMap } {
  const v = parseYaml(readFileSync(join(dir, file), 'utf8')).value;
  if (!isObj(v)) throw new Error(`reference/${file}: not a mapping`);
  if (typeof v.source !== 'string' || !v.source.trim()) throw new Error(`reference/${file}: mandatory "source" missing`);
  if (typeof v.verified !== 'boolean') throw new Error(`reference/${file}: mandatory "verified" flag missing`);
  if (typeof v.table !== 'string') throw new Error(`reference/${file}: "table" missing`);
  return {
    m: { table: v.table, file: `packages/electrical/reference/${file}`, source: v.source.trim(), verified: v.verified,
      ...(typeof v.verify_against === 'string' ? { verify_against: v.verify_against } : {}) },
    v,
  };
}

const num = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} must be a number`);
  return v;
};
const nums = (v: unknown, what: string): number[] => {
  if (!Array.isArray(v)) throw new Error(`${what} must be a list of numbers`);
  return v.map((x, i) => num(x, `${what}[${i}]`));
};

export function loadReference(dir = REFERENCE_DIR): ReferenceData {
  const a = meta('ampacity-pvc-cu.yaml', dir);
  const methods = a.v.methods as InstallationMethod[];
  const rows = new Map<number, Record<InstallationMethod, number>>();
  for (const [cs, vals] of Object.entries(a.v.rows as YamlMap)) {
    const list = nums(vals, `ampacity row ${cs}`);
    if (list.length !== methods.length) throw new Error(`ampacity row ${cs}: expected ${methods.length} values`);
    rows.set(Number(cs), Object.fromEntries(methods.map((m, i) => [m, list[i]])) as Record<InstallationMethod, number>);
  }
  const d = meta('protective-devices.yaml', dir);
  const c = meta('coordination.yaml', dir);
  const vd = meta('voltage-drop.yaml', dir);
  const mp = meta('motor-protection.yaml', dir);
  const dv = d.v as unknown as Omit<ProtectiveDeviceTable, keyof TableMeta>;
  return {
    ampacity: { ...a.m, conditions: a.v.conditions as unknown as AmpacityTable['conditions'], methods, rows },
    devices: { ...d.m, breaker: { rated_currents_a: nums(dv.breaker.rated_currents_a, 'breaker'), conventional_trip_factor: num(dv.breaker.conventional_trip_factor, 'breaker factor') },
      fuse_gG: { rated_currents_a: nums(dv.fuse_gG.rated_currents_a, 'fuse'), conventional_fuse_factor: dv.fuse_gG.conventional_fuse_factor } },
    coordination: { ...c.m, i2_limit_factor: num(c.v.i2_limit_factor, 'i2_limit_factor') },
    voltageDrop: { ...vd.m, max_drop_percent: num(vd.v.max_drop_percent, 'max_drop_percent'),
      copper: vd.v.copper as unknown as VoltageDropTable['copper'], conductor_temperature_c: num(vd.v.conductor_temperature_c, 'conductor_temperature_c') },
    motorProtection: { ...mp.m, overload_protection_above_kw: num(mp.v.overload_protection_above_kw, 'overload_protection_above_kw') },
  };
}

export function tableMetas(data: ReferenceData): TableMeta[] {
  return [data.ampacity, data.devices, data.coordination, data.voltageDrop, data.motorProtection].map(
    ({ table, file, source, verified, verify_against }) => ({ table, file, source, verified, ...(verify_against ? { verify_against } : {}) }));
}

/** Reference Iz for a cross-section and method, if the reference table has one. */
export function referenceIz(ref: ReferenceData, crossSectionMm2: number, method: InstallationMethod): number | undefined {
  return ref.ampacity.rows.get(crossSectionMm2)?.[method];
}

/** Reference conventional-operating-current factor I2 / In for a device. */
export function referenceI2Factor(ref: ReferenceData, kind: 'breaker' | 'fuse', ratedA: number): number | undefined {
  if (kind === 'breaker') return ref.devices.breaker.conventional_trip_factor;
  return ref.devices.fuse_gG.conventional_fuse_factor.find((b) => (b.inclusive ? ratedA <= b.up_to_a : ratedA < b.up_to_a))?.factor;
}
