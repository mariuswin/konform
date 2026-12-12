// Pure calculations. Formulas are physics (stated in the output); every number that
// comes from a standard or a data sheet is passed in from the project's declarations.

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

/** Conductor resistivity at temperature θ: ρθ = ρ20 · (1 + α (θ − 20)). */
export function resistivity(rho20: number, alphaPerK: number, temperatureC: number): number {
  return rho20 * (1 + alphaPerK * (temperatureC - 20));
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
