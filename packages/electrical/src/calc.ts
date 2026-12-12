// Pure calculations. Formulas are physics (stated in the output); every number
// that comes from a standard is passed in from data/ and never hard-coded here.

import type { AmpacityTable, InstallationMethod, ProtectiveDeviceTable, VoltageDropTable } from './data.ts';

export type Phases = 1 | 3;

/**
 * Motor current from rated (shaft) power: I = P / (U · η · cos φ) single-phase,
 * I = P / (√3 · U · η · cos φ) three-phase, U = line-to-line voltage for three-phase.
 * With η = cos φ = 1 this is a lower bound, not the full-load current.
 */
export function motorCurrent(powerKw: number, voltageV: number, phases: Phases, efficiency = 1, powerFactor = 1): number {
  const k = phases === 3 ? Math.sqrt(3) : 1;
  return (powerKw * 1000) / (k * voltageV * efficiency * powerFactor);
}

/** Iz for a cross-section and method; undefined when the table has no such row. */
export function ampacity(table: AmpacityTable, crossSectionMm2: number, method: InstallationMethod | 'min'): number | undefined {
  const row = table.rows.get(crossSectionMm2);
  if (!row) return undefined;
  return method === 'min' ? Math.min(...table.methods.map((m) => row[m])) : row[method];
}

/** Smallest cross-section in the table with Iz >= current. */
export function minCrossSection(table: AmpacityTable, currentA: number, method: InstallationMethod | 'min'): number | undefined {
  return [...table.rows.keys()].sort((a, b) => a - b).find((cs) => (ampacity(table, cs, method) ?? 0) >= currentA);
}

/** Smallest rated current from the preferred series that is >= Ib. */
export function selectRating(series: readonly number[], designCurrentA: number): number | undefined {
  return [...series].sort((a, b) => a - b).find((r) => r >= designCurrentA);
}

/** Conventional operating current I2 of a device (tripping / fusing current). */
export function conventionalCurrent(devices: ProtectiveDeviceTable, kind: 'breaker' | 'fuse', ratedA: number): number | undefined {
  if (kind === 'breaker') return devices.breaker.conventional_trip_factor * ratedA;
  const band = devices.fuse_gG.conventional_fuse_factor.find((b) => (b.inclusive ? ratedA <= b.up_to_a : ratedA < b.up_to_a));
  return band ? band.factor * ratedA : undefined;
}

/** Copper resistivity at the conductor temperature, ρθ = ρ20 · (1 + α (θ − 20)). */
export function resistivity(vd: VoltageDropTable): number {
  return vd.copper.resistivity_ohm_mm2_per_m_20c * (1 + vd.copper.temperature_coefficient_per_k * (vd.conductor_temperature_c - 20));
}

/**
 * Resistive voltage drop, reactance neglected and cos φ taken as 1 (upper bound for
 * the resistive part): ΔU = 2 · L · I · ρ / A single-phase, √3 · L · I · ρ / A three-phase.
 */
export function voltageDrop(lengthM: number, currentA: number, crossSectionMm2: number, phases: Phases, rho: number): number {
  const k = phases === 3 ? Math.sqrt(3) : 2;
  return (k * lengthM * currentA * rho) / crossSectionMm2;
}

export const round = (x: number, digits = 2) => Math.round(x * 10 ** digits) / 10 ** digits;
