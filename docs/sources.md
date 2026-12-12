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

The `clause` line shows the shape only. The bench-drill example declares every value as an
`assumption`, because nobody has read the standards or a data sheet for it yet
(see `examples/bench-drill/electrical/`).

## Reference tables are not sources

`packages/electrical/reference/` holds transcribed tables with `verified: false`. They only
raise plausibility warnings and are not a source: copying a value from them into a project
and citing the standard would be a guessed citation. See
[`packages/electrical/reference/README.md`](../packages/electrical/reference/README.md).
