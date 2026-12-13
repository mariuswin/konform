# Changelog

## 2026-12-13 — first real citations in the example

### Changed
- `examples/bench-drill` cites four sources that were read (URLs in `docs/sources.md`):
  - breaker EL-02: Schneider Electric Acti9 iC60N **A9F79210** product page (2P, 10 A, C curve,
    6000 A IEC/EN 60898-1, 10 kA IEC/EN 60947-2), `manufacturer`;
  - `i2_factor` 1.45: IEC 60898-1:2002 cl. 8.8.2.3 and Table 7, read in the public IS/IEC
    60898-1:2002 copy, `clause`; the 2015 edition is not checked;
  - voltage-drop limit 5 %: ABB 1SDC010001D0204 section 2.2.2, PDF p. 59 (printed p. 56),
    quoting IEC 60204-1 cl. 13.5, `manufacturer`; IEC 60204-1 itself not read;
  - ampacity: Schneider Electrical Installation Guide 2018 (mirror), Fig. G21 p. G15 = IEC
    60364-5-52 table C.52.1, 2 PVC, B1 17 A / B2 15.5 A for 1.5 mm² Cu at 30 °C air,
    `manufacturer`. Installation-wiring data, not EN 60204-1 Table 6.
- Example Iz values change from 13.5 / 13.1 A (unread EN 60204-1 Table 6 recollection) to
  17 / 15.5 A (read, IEC 60364-5-52). Ib, breaker, I2 and voltage drop are unchanged.
- The invented 35 °C supply ambient is removed from the example; new note
  `EL-AMBIENT-UNDECLARED` when the supply ambient is not declared but the declared Iz has one.
- New test: every `manufacturer` / `clause` source in the example carries a URL or a clause
  number (shape check).

## 2026-12-13 — contract v0.4.0

### Changed
- `disciplines` moves from `machine.yaml` to `konform.yaml`. konform owns the key;
  `machine.yaml` stays exactly open-safety's schema, which open-safety validates strictly.
  `disciplines` in `machine.yaml` is an error that points at `konform.yaml`. `konform init`
  writes `disciplines: []` into `konform.yaml`.
- The citation check is called a **shape check**: it confirms the form of a `clause` or
  `manufacturer` source, not that anyone read the document.
- `konform check` prints how many citations are declared as read and how many are assumptions.

### Fixed
- The bench-drill example cited `manufacturer: Siemens … 5SY6210-7` and `clause: IEC 60898-1:2015,
  Table 7` from memory. Neither could be opened on 2026-12-13: the Siemens pages returned 403
  or JavaScript-only shells, and the IEC webstore previews served no document text. The other
  `clause` citations (EN 60204-1 Table 6 and 7.3, IEC 60364-4-43 433.1) had not been read
  either. All are now `assumption` sources naming what to check. Test fixtures use obviously
  fictional manufacturer citations and say so.

### Docs
- `docs/sources.md`: `clause` / `manufacturer` mean "the author read this document at this
  location"; a guessed citation is a defect and must be an `assumption`. One example per kind.
- Contract open item: EN 60204-1:2018 clause 13.5 may state the 5 % limit, to be confirmed
  in a copy.

## 0.2.0 — 2026-12-13 (`@konform/electrical` 0.2.0, contract v0.3.0)

**konform ships no normative values.** Every value a check uses is a project input with a
cited source.

### Requires
- `electrical/design-basis.yaml`: ampacity per cross-section and installation method,
  coordination factor, the applied voltage-drop limit (a project convention unless you cite a
  clause), conductor constants, motor-protection threshold.
- Protective devices: In, curve/class and `i2_factor` or `i2_a`.
- **A source on every rating of a bought part** (motor data, breaker/fuse data, contactor
  AC-3, terminal rating, PSU currents): `source: { kind: manufacturer | clause | assumption, ref }`
  on the component, or per field as `{ value, source }`. Design choices (cross-section,
  installation method, lengths, overload setting) need none.

### Changed
- A missing value is an `EL-DECLARATION-MISSING` error naming the value, the item and how to
  declare it. No fallback to a table.
- `packages/electrical/data/` → `packages/electrical/reference/`: still `verified: false`,
  now **non-normative**, used only for `EL-PLAUSIBILITY` warnings (declared value more than
  30 % off in the unsafe direction). Not to be copied into a project unchecked.
- `.konform/out/electrical.json` schema `konform/electrical/v1`: every number carries
  `{ value, source, at }`; new `citations` and `reference_tables`. `konform check` prints
  numbered sources.
- Motor `current_a` (nameplate) is used as Ib when present.
- `assumption` sources are reported as notes.

### Removed
- The built-in "smallest preferred breaker rating" suggestion: it came from a table konform
  shipped. The cross-section suggestion now uses only ampacity rows the project declared.
- `data_sources` in `electrical.json` (replaced by `citations` and `reference_tables`).

## 0.1.0 — 2026-12-12

First slice: `packages/core`, `packages/electrical`, `packages/cli`, bench-drill example.
