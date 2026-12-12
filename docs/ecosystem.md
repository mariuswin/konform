# konform — ecosystem contract

Version: v0.1 (draft — nothing depends on it yet)
Date: 2026-12-12

konform is the design workbench for the engineer who designs a machine. It is not one
program. It is a family of tools that work on **one machine project directory**. Each
tool is usable alone; used together, they are the same project, and in the end state they
check and optimize against each other.

## 1. Members

| Repo | Function | Status |
|---|---|---|
| `konform` | integration: manifest, ID scheme, evidence graph, dossier assembly, design agent | this repo |
| `open-safety` | safety functions, EN ISO 12100 / 13849, verdict, CE dossier | exists |
| `konform-electrical` | EN 60204-1: Stromlaufplan, Klemmenplan, cable and fuse sizing | next |
| `konform-process` | R&I-Fließbild, mass and energy balance | later |
| `konform-cad` | geometry, ISO 13857 distances | later |
| `konform-sim` | machine simulation | only when a real machine needs it |

Language: code, repo names and paths are English. The normative German term stays in the
content (Stromlaufplan, R&I-Fließbild, Stückliste) because the standards use it. A German
UI/documentation translation can follow a working English release.

## 2. Boundary rule

A **repo** is a function with its own checks, its own toolchain and its own agent skill
set, usable without the others. Everything else is a **directory** in the machine project.
By this rule a Stückliste is not a tool: it is `bom/`, computed by whoever owns the parts.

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
konform ──drives──▶ each tool (CLI + files)
konform ◀─results─  .konform/out
open-safety ─reads──▶ machine.yaml, safety/, evidence/ (optional, degrades to alone)
no tool ─imports─▶ another tool's code
```

## 8. Agent layer

The skills and instructions live with the tool they describe, never inside a sibling:
each repo ships `skills/` + `AGENTS.md`. `konform` ships the **design agent** that reads
the project, dispatches the tools' agents, compares their outputs and proposes the
trade-off (cheaper fuse vs. smaller drive, larger guard distance vs. shorter cycle time).
Agents hand work over through the files and IDs above, not through chat. Discovery is by
`AGENTS.md` in each repo plus the hub's node map.

## 9. Roadmap

1. v0.1 — this contract; the bench drill (`open-safety/examples/bench-drill`) becomes a
   konform project; `konform` keeps the manifest, IDs and evidence graph only.
2. v0.2 — `konform-electrical` on the bench drill: one drawing, one cable/fuse calculation,
   IDs cross-referenced with open-safety's safety functions.
3. v0.3 — design agent: a question answered from two tools' outputs plus one trade-off.
4. Then `konform-process`, `konform-cad`; `konform-sim` only on demand.

## 10. Non-goals

PDM/PLM, cloud storage, a web UI before the CLI works, a proprietary file format, a
second monorepo (`konform` holds no discipline engine), and any feature that makes a
member tool unusable on its own.
