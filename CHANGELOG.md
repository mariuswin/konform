# Changelog

## 0.2.0 — 2026-12-13 (`@konform/electrical` 0.2.0, contract v0.3.0)

**konform ships no normative values.** Every value a check uses is a project input with a
cited source.

- New required input `electrical/design-basis.yaml`: ampacity per cross-section and
  installation method, coordination factor, the applied voltage-drop limit (a project
  convention unless you cite a clause), conductor constants, motor-protection threshold.
- Protective devices declare In, curve/class and `i2_factor` or `i2_a`; every rating of a
  component carries `source: { kind: manufacturer | clause | assumption, ref }` (component-level
  or per field as `{ value, source }`). `clause` must name the standard and the table/clause;
  `manufacturer` needs a part number or URL; `assumption` is reported as a note.
- A missing value is an `EL-DECLARATION-MISSING` error naming the value, the item and how to
  declare it. No fallback to a built-in table.
- `packages/electrical/data/` → `packages/electrical/reference/`: still `verified: false`,
  now **non-normative**, used only for `EL-PLAUSIBILITY` warnings (declared value more than
  30 % off in the unsafe direction). Not to be copied into a project unchecked.
- `.konform/out/electrical.json` schema `konform/electrical/v1`: every number carries
  `{ value, source, at }`; new `citations` and `reference_tables`; `data_sources` and the
  preferred-rating suggestion removed. `konform check` prints numbered sources.
- Motor `current_a` (nameplate) is used as Ib when present.
- Bench-drill example declares its values: breaker from a manufacturer data sheet, ampacity
  and thresholds as clauses, voltage-drop limit, conductor constants and unselected parts as
  the author's assumptions.

## 0.1.0 — 2026-12-12

First slice: `packages/core`, `packages/electrical`, `packages/cli`, bench-drill example.
