# Sources: what a citation means

konform ships no normative values. Every value a check relies on is declared by the machine
project and carries a `source`. There are three kinds, and they are a statement by the author:

| kind | means | needs |
|---|---|---|
| `manufacturer` | **I read this manufacturer document, and the value is there.** | `ref` = document name, plus `part_number` or `url` |
| `clause` | **I read this standard at this table/clause, and the value is there.** | `ref` = `"<standard>, <table/clause>"` |
| `assumption` | I did not read it (yet), or it is my own design choice. | `ref` = what is assumed and what must be checked |

**A guessed or remembered citation is a defect.** If you have not read the document at that
location, declare the value as `assumption` and say what needs checking. Writing a clause
number from memory as `kind: clause` is exactly what this model exists to prevent. Change it
to `clause` or `manufacturer` once you have the document open.

konform cannot tell whether a document was read. It runs a **shape check** only: the kind is
known, `ref` is present, a `clause` names a standard and a table/clause, a `manufacturer`
source has a part number or URL. A well-formed citation can still be wrong. Every
`assumption` is reported as a note, and `konform check` prints how many citations are
declared as read and how many are assumptions.

## One example of each kind

```yaml
# manufacturer: the author has the data sheet open
source:
  kind: manufacturer
  ref: <maker> <series> miniature circuit breaker, technical data sheet, edition 2025-04
  part_number: <order number as printed on the data sheet>

# clause: the author has the standard open at this table
source:
  kind: clause
  ref: EN 60204-1:2018, Table 6

# assumption: not read yet, says what to check
source:
  kind: assumption
  ref: "recalled as EN 60204-1:2018 Table 6 (PVC Cu, 40 °C); not read. To check: Table 6 in a copy of EN 60204-1:2018"
```

The `clause` line shows the shape only. Real, read citations are in the table below and in
`examples/bench-drill/electrical/`.

## Sources read so far (reusable)

Each of these was opened and the cited text found at the stated place (2026-12-13). Reuse them
only for what the "proves" column says, and keep the caveat in your `ref`.

| kind | what it proves | where | URL | edition / caveat |
|---|---|---|---|---|
| `manufacturer` | Schneider Electric Acti9 iC60N **A9F79210** is an MCB, 2P, In = 10 A, C curve, 6000 A (IEC/EN 60898-1), 10 kA (IEC/EN 60947-2). 1-pole variant of the family: A9F79110 (stated by the reader, not checked here). | product page title and attributes | https://www.se.com/be/en/product/A9F79210/miniature-circuit-breaker-mcb-acti9-ic60n-2p-10a-c-curve-6000a-iec-en-608981-10ka-iec-en-609472/ | product page as read; the page's data-sheet PDF (https://www.se.com/be/en/product/download-pdf/A9F79210) was not opened. The page does not state I2. |
| `clause` | MCB conventional tripping current I2 = 1,45 In (cl. 8.8.2.3); conventional non-tripping current 1,13 In (cl. 8.8.2.2); Table 7 "Time-current operating characteristics" (1,13 In no trip ≤ 1 h, 1,45 In trip < 1 h for In ≤ 63 A; 2,55 In 1–60 s for In ≤ 32 A; B: 3 In / 5 In, C: 5 In / 10 In at 0,1 s) | IS/IEC 60898-1 : 2002, printed p. 30 (PDF p. 41) | https://law.resource.org/pub/in/bis/S05/is.iec.60898.1.2002.pdf | **2002 edition**; current edition is 2015 (not checked, clause numbering may differ). Indian adoption (IS), stated "identical with IEC 60898-1 : 2002". |
| `manufacturer` | ABB quotes IEC 60204-1 Clause 13.5: "the voltage drop from the point of supply to the load shall not exceed 5% of the rated voltage under normal operating conditions" (ABB: "recommends that") | ABB SACE, Electrical installation handbook vol. 2 "Electrical devices", 4th ed., 1SDC010001D0204, section 2.2.2, PDF p. 59 (printed p. 56) | https://library.e.abb.com/public/561a28a17753c444c125714f00360967/1SDC010001D0204.pdf | a **quotation by ABB** (2006 document); IEC 60204-1 itself not read. |
| `manufacturer` | Iz of PVC copper cables per IEC 60364-5-52 table C.52.1 (Fig. G21, p. G15), e.g. 1.5 mm², 2 PVC: B1 (column 6) 17 A, B2 (column 5) 15.5 A; 3 PVC: B1 (column 5) 15.5 A, B2 (column 4) 14.5 A. Table B.52.4 (Fig. G20, p. G14): PVC, three loaded conductors, 70 °C conductor, 30 °C air. Basis 30 °C air (p. G10). | Schneider Electric, Electrical Installation Guide 2018, Fig. G21 p. G15; Fig. G20 p. G14; p. G10 | https://electricalconnects.com/public/frontend/images/design_items/electrical-installation-guide-2018.pdf | a **mirror** of the Schneider publication. **Installation-wiring** data (IEC 60364-5-52); for machine wiring EN 60204-1 Table 6 governs (not publicly available, not read). The PDF text layer garbles the G21 header: read the column headings on the rendered page. |


## Reference tables are not sources

`packages/electrical/reference/` holds transcribed tables with `verified: false`. They only
raise plausibility warnings and are not a source: copying a value from them into a project
and citing the standard would be a guessed citation. See
[`packages/electrical/reference/README.md`](../packages/electrical/reference/README.md).
