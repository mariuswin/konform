# konform — ecosystem contract

Version: v0.2
Date: 2026-12-12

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
machine.yaml          identity, characteristics, standards, disciplines
konform.yaml          which konform tools and versions this project uses
safety/               open-safety inputs (machine.yaml facts, 01-limits … 05-evidence)
electrical/           konform-electrical inputs and drawings
process/              konform-process inputs
cad/                  konform-cad inputs
bom/                  parts list, references into packs (catalogues)
evidence/             documents: manuals, test reports, certificates, photos
.konform/out/*.json   machine-readable results of every tool
.konform/dossier/     assembled document (open-safety writes its CE dossier here)
```

`machine.yaml` stays compatible with open-safety's current `schema: open-safety/v0`; the
`disciplines` key is additive. Frozen in v0.2 after the bench drill runs through
`konform-electrical`.

## 5. IDs

One namespace per machine. A kind prefix, a number, a short separator: `SF-02`, `M-05`,
`H-01`, `EV-07` — the forms open-safety already uses. `konform` owns the registry of
prefixes and guarantees uniqueness; each tool owns its own range:

| Prefix | Owner |
|---|---|
| `L-`, `H-`, `SF-`, `M-`, `EV-` | open-safety |
| `EL-` | konform-electrical |
| `PR-` | konform-process |
| `BOM-` | bom/ (konform) |

IDs are stable, never reused, and are the only cross-tool reference. A tool that cannot
resolve an ID emits a warning and keeps going; it never fails on another tool's data.

## 6. Evidence graph

One graph, owned by the contract, not by a tool: every compliance claim points to evidence
with kind, file, checksum and validity. Each tool may read it; the tool that owns a claim
appends to it. `konform` assembles the dossier from the graph, so a document can never
cite evidence that has since changed.

## 7. Dependency direction

```
konform CLI ──drives──▶ its packages (in-process)      ──files──▶ .konform/out
open-safety ◀──reads─── machine.yaml, safety/, evidence/ (optional; degrades to alone)
konform     ◀──reads─── open-safety's machine-readable output (never its code)
neither repo ─imports─▶ the other's code
```

## 8. Agent layer

The skills and instructions live with the tool they describe, never inside a sibling:
each repo ships `skills/` + `AGENTS.md`. `konform` ships the **design agent** that reads
the project, dispatches the tools' agents, compares their outputs and proposes the
trade-off (cheaper fuse vs. smaller drive, larger guard distance vs. shorter cycle time).
Agents hand work over through the files and IDs above, not through chat. Discovery is by
`AGENTS.md` in each repo plus the hub's node map.

## 9. Roadmap

1. v0.1 — this contract; machine project layout and ID prefixes fixed.
2. v0.2 — `packages/core` + `packages/electrical` + `packages/cli` in `konform`: read a
   machine directory, check it, emit `.konform/out/electrical.json`; one drawing and one
   cable/fuse calculation on the bench drill, IDs cross-referenced with open-safety's
   safety functions.
3. v0.3 — design agent: a question answered from two tools' outputs plus one trade-off.
4. Then `packages/process`, `packages/cad`, `packages/sim` only on demand.

## 10. Non-goals

PDM/PLM, cloud storage, a web UI before the CLI works, a proprietary file format, a
second monorepo (`konform` holds no discipline engine), and any feature that makes a
member tool unusable on its own.
