# konform — ecosystem contract

Version: v0.4.0 — `disciplines` moves from `machine.yaml` to `konform.yaml`; a `clause` or
`manufacturer` source means the author read that document there (§7).
(v0.3.0: tools ship no normative values, every value is a project input with a cited source.
v0.2.1: evidence IDs `E-`, open-safety's output in `.open-safety/`, evidence attached inline.)
Date: 2026-12-13

konform is the design workbench for the engineer who designs a machine. It works on **one
machine project directory** and is usable alone; used together with `open-safety` it is the
same project, and in the end state the tools check and optimize against each other.

## 1. Members

Two repos, one contract.

| Repo | Contents | Status |
|---|---|---|
| `konform` | `packages/core` (manifest, ID scheme, evidence graph, dossier assembly), `packages/electrical`, `packages/process`, `packages/cad`, `packages/cli`, design agent | this repo |
| `open-safety` | safety functions, EN ISO 12100 / 13849, verdict, CE dossier, own CLI (clingo + Lean) | exists, published |

A package in `konform` becomes its own repo only when it needs its own toolchain, its own
users or its own release cycle — that is the only reason `open-safety` is separate. A
future `sim` starts as `packages/sim`.

Language: code, repo names and paths are English. The normative German term stays in the
content (Stromlaufplan, R&I-Fließbild, Stückliste) because the standards use it. A German
UI/documentation translation can follow a working English release.

## 2. Boundary rule

- A **repo** is justified by a different toolchain, different users, a different release cycle
  or a different licence.
- Otherwise a discipline is a **package** in `konform`.
- A document is a **directory** in the machine project. A Stückliste is not a tool: it is
  `bom/`, computed by whoever owns the parts (the catalogue is a pack, the shared mechanism).

## 3. Standalone, and better together

- Every tool runs on a machine project on its own, with nothing but the files.
- No tool imports another tool's code. Tools talk through files and their CLI, nothing else.
- No tool requires `konform` to work. `konform` requires nothing but the contract files.
- Joint use is worth more than the sum: `konform` drives the tools as one loop, and the
  tools reconcile (an electrical drawing must satisfy a safety function; a CAD geometry
  must not defeat a guard distance). This loop is the product. Single-tool use is the
  entry point, not the goal.

## 4. Machine project layout

```
machine.yaml          identity, characteristics, standards (open-safety's schema; konform adds nothing)
konform.yaml          disciplines this project contains; konform packages and versions it uses
safety/               open-safety inputs (machine.yaml facts, 01-limits … 05-evidence)
electrical/           konform-electrical inputs: components.yaml, circuits.yaml, design-basis.yaml; drawings
process/              konform-process inputs
cad/                  konform-cad inputs
bom/                  parts list, references into packs (catalogues)
evidence/             documents: manuals, test reports, certificates, photos
.konform/out/*.json   machine-readable results of konform's tools (core.json, electrical.json)
.open-safety/         open-safety's output: model.json, results.json, dossier/ (CE dossier draft)
```

open-safety writes its results to `.open-safety/` (`model.json` is the machine-readable
model konform reads). It may additionally emit into `.konform/` (`.konform/out/safety.json`);
konform reads that file first when it exists, `.open-safety/model.json` otherwise. Neither
is required: without open-safety output, references into its range stay unresolved warnings.
`.konform/dossier/` (dossier assembled by konform) is not written by any tool yet.

`machine.yaml` is open-safety's file (`schema: open-safety/v0`), which open-safety validates
with `additionalProperties: false`. konform reads it and adds nothing to it. konform's own
keys live in `konform.yaml`: `disciplines` (which discipline directories the project has) and
`packages` (which konform packages and versions it uses). konform reports `disciplines` in
`machine.yaml` as an error pointing at `konform.yaml`. Discipline-specific values live in the
discipline's directory (§7). The layout was frozen in v0.2
after the bench drill ran through `konform-electrical`; v0.3.0 adds `electrical/design-basis.yaml`.

## 5. IDs

One namespace per machine. A kind prefix, a number, a short separator: `SF-02`, `M-05`,
`H-01`, `E-03` — the forms open-safety already uses. `konform` owns the registry of
prefixes and guarantees uniqueness; each tool owns its own range:

| Prefix | Owner |
|---|---|
| `L-`, `H-`, `SF-`, `M-`, `E-` (evidence) | open-safety |
| `EL-` | konform-electrical |
| `PR-` | konform-process |
| `BOM-` | bom/ (konform) |

konform has no evidence-ID prefix of its own (see §6). An unregistered prefix is a
warning, not an error.

IDs are stable, never reused, and are the only cross-tool reference. A tool that cannot
resolve an ID emits a warning and keeps going; it never fails on another tool's data.

## 6. Evidence graph

Every compliance claim points to evidence: a file under `evidence/` pinned by its SHA-256.
What the tools do today:

- **open-safety** declares evidence as its own items with IDs `E-01` … (kind, `ref` file,
  `sha256`, issuer, validity, status) in `safety/05-evidence.md`, and verifies file and
  checksum itself.
- **konform** has no evidence IDs. A konform tool attaches evidence inline to the item that
  makes the claim — for electrical, on the component in `electrical/components.yaml`:
  `evidence: [{ file, sha256, kind }]`. `packages/core` verifies that the file exists inside
  the project and that the checksum matches; a missing checksum is a note. The result is
  listed per claim in that tool's `.konform/out/*.json` (`evidence`).

The graph is the union of both: each tool checks its own claims and reads the other's
output, never its files' internals. `konform` assembling a dossier from the graph (so a
document can never cite evidence that has since changed) is not built yet.

## 7. Values and sources

No tool ships normative values. Every value a check relies on — a conductor's current-carrying
capacity, a protective device's conventional operating current, a voltage-drop limit, a
threshold — is an input of the machine project and carries its source:

```yaml
source: { kind: manufacturer, ref: "<document name>", part_number: "…" }   # or url
source: { kind: clause,       ref: "<standard>, <table/clause>" }         # e.g. "EN 60204-1:2018, Table 6"
source: { kind: assumption,   ref: "<what is assumed and why>" }
```

- A value a check needs and the project does not declare is an **error** naming the value,
  the item and how to declare it. There is no fallback to a built-in table.
- `manufacturer` and `clause` mean **the author read that document at that location**. A
  guessed or remembered citation is a defect and must be declared `assumption`, stating what
  needs checking. Tools check only the *shape* of a citation (standard + table/clause, part
  number or URL); they cannot verify that it was read. See [sources.md](sources.md).
- `assumption` is allowed and is reported as a **note** naming it as the author's assumption.
- Ratings of a bought part sit on the part (`source:` on the component in
  `electrical/components.yaml`, or `field: { value, source }`); values that are not a part's
  rating sit in the discipline's design basis (`electrical/design-basis.yaml`). Not in
  `machine.yaml`: open-safety owns its schema, and a discipline's values belong to its directory.
- The output cites: every number in `.konform/out/<tool>.json` carries `{ value, source, at }`,
  plus a list of citations with the values each backs. The dossier step reads that.
- A tool may keep reference tables for **plausibility warnings only** (konform-electrical:
  `packages/electrical/reference/`, `verified: false`). They never pass or fail a check and
  are not to be copied into a project unchecked.

## 8. Dependency direction

```
konform CLI ──drives──▶ its packages (in-process)      ──files──▶ .konform/out
open-safety ◀──reads─── machine.yaml, safety/, evidence/ (optional; degrades to alone)
konform     ◀──reads─── open-safety's machine-readable output (never its code)
neither repo ─imports─▶ the other's code
```

## 9. Agent layer

The skills and instructions live with the tool they describe, never inside a sibling:
each repo ships `skills/` + `AGENTS.md`. `konform` ships the **design agent** that reads
the project, dispatches the tools' agents, compares their outputs and proposes the
trade-off (cheaper fuse vs. smaller drive, larger guard distance vs. shorter cycle time).
Agents hand work over through the files and IDs above, not through chat. Discovery is by
`AGENTS.md` in each repo plus the hub's node map.

## 10. Roadmap

1. v0.1 — this contract; machine project layout and ID prefixes fixed.
2. v0.2 — `packages/core` + `packages/electrical` + `packages/cli` in `konform`: read a
   machine directory, check it, emit `.konform/out/electrical.json`; cable/fuse
   calculation on the bench drill, IDs cross-referenced with open-safety's safety
   functions. Done in v0.2.1, except:
   - **open:** Stromlaufplan rendering (one drawing of the bench drill from
     `electrical/`) — not built.
3. v0.3.0 — values become cited project inputs (§7); konform-electrical 0.2.0. Done.
   v0.4.0 — `disciplines` in `konform.yaml`; citation meaning stated (§7). Done.
   Still **open**:
   - Stromlaufplan rendering (above).
   - Voltage drop 5 %: cited through ABB (1SDC010001D0204, PDF p. 59 / printed p. 56)
     quoting IEC 60204-1 clause 13.5; IEC 60204-1 itself not read. Cite the clause directly
     once a copy is read.
   - Ampacity in the bench-drill example is installation-wiring data (IEC 60364-5-52 table
     C.52.1 via Schneider's Electrical Installation Guide 2018). For machine wiring,
     EN 60204-1 Table 6 governs; it is not publicly available and has not been read.
   - Still assumptions in the example: coordination factor (IEC 60364-4-43 433.1), conductor
     constants, motor-protection threshold (EN 60204-1 7.3), motor data, contactors, terminal.
     The I2 factor rests on the 2002 edition of IEC 60898-1; the 2015 edition is not checked.
     Sources read so far: [sources.md](sources.md).
4. Next — design agent: a question answered from two tools' outputs plus one trade-off.
5. Then `packages/process`, `packages/cad`, `packages/sim` only on demand.

## 11. Non-goals

PDM/PLM, cloud storage, a web UI before the CLI works, a proprietary file format, a
second monorepo (`konform` holds no discipline engine), and any feature that makes a
member tool unusable on its own.
