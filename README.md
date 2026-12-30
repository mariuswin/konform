# konform

Design workbench for the engineer who designs a machine: independent tools over one
machine project directory.

| Where | Function |
|---|---|
| **konform** (this repo) | `packages/core` manifest, ID scheme, evidence graph, dossier assembly; `packages/electrical` (EN 60204-1: Stromlaufplan, Klemmenplan, cable and fuse sizing); `packages/process` (R&I-Fließbild, mass and energy balance); `packages/cad` (geometry, ISO 13857); `packages/cli`; design agent |
| [open-safety](https://github.com/mariuswin/open-safety) | safety functions, EN ISO 12100 / 13849, CE dossier, own CLI |

Two repos, one contract: both work alone, and both read and write the same machine project
directory. [docs/ecosystem.md](docs/ecosystem.md) is the contract.

## Quick start

```
nix develop -c npm test
nix develop -c konform check examples/bench-drill   # writes examples/bench-drill/.konform/out/*.json
nix develop -c konform ids examples/bench-drill
```

<p align="center">
  <img src="docs/img/check.png" alt="Terminal output of konform check: currents, cable ratings and voltage drop of a motor circuit, each number with a reference to a numbered source below" width="860"><br>
  <sub>Part of <code>konform check</code> on the example machine: every number points to its source, and an assumption is called one. (Long lines cut for the picture.)</sub>
</p>

Status: `packages/core`, `packages/electrical` (motor current, cable ampacity, breaker/fuse
coordination, voltage drop) and `packages/cli`. See [AGENTS.md](AGENTS.md) and
[CHANGELOG.md](CHANGELOG.md).

## Sources you must supply

konform ships **no normative values**. Every value a check relies on is an input of your
machine project and carries its source; a value that is missing is an error
(`EL-DECLARATION-MISSING`), never looked up from a built-in table.

| What | Where | Example |
|---|---|---|
| Iz per cross-section **and** installation method actually used | `electrical/design-basis.yaml` → `ampacity` | `{ cross_section_mm2: 1.5, installation: B1, iz_a: 13.5, ambient_c: 40, source: … }` |
| I2 / Iz coordination factor | `design-basis.yaml` → `coordination.i2_limit_factor` | |
| applied voltage-drop limit — **your convention**; cite a clause only if you rely on one | `design-basis.yaml` → `voltage_drop.limit_percent` | |
| conductor constants for the voltage drop (ρ20, α, conductor temperature) | `design-basis.yaml` → `conductor` | |
| motor power above which overload protection is required | `design-basis.yaml` → `motor_protection.overload_required_above_kw` | |
| protective device: In, curve (breaker) or class (fuse), and `i2_factor` or `i2_a` | on the device in `electrical/components.yaml` | |
| every rating of a bought part (motor data, AC-3 rating, terminal rating …) | on the component: `source:` for all its ratings, or `field: { value, source }` per field | |

Each `source` is one of:

```yaml
source: { kind: manufacturer, ref: "<document name>", part_number: "…" }   # or url: "…"
source: { kind: clause,       ref: "EN 60204-1:2018, Table 6" }           # shape: standard + table/clause
source: { kind: assumption,   ref: "<what you assume and what to check>" } # allowed; reported as a note
```

**`clause` and `manufacturer` mean "I read this document at this location."** A guessed or
remembered citation is a defect: declare it `assumption` and say what needs checking.
konform only checks the *shape* of a citation (standard + table/clause, part number or URL);
it cannot tell whether the document was read. The bench-drill example cites four documents
that were read (breaker product page, IEC 60898-1:2002 cl. 8.8.2.3, an ABB handbook quoting
IEC 60204-1 cl. 13.5, the Schneider Electrical Installation Guide's IEC 60364-5-52 table) and
declares everything else as an assumption. Details, one example of each kind and the reusable
list of sources read: [docs/sources.md](docs/sources.md).

The disciplines a project contains are declared in **`konform.yaml`** (`disciplines:
[electrical]`), not in `machine.yaml`: `machine.yaml` is open-safety's file, which it
validates strictly, and konform adds nothing to it.

Every number in `.konform/out/electrical.json` carries `{ value, source, at: file:line }`, and
`citations` lists each source with the values it backs, so a reviewer can trace every result.

`packages/electrical/reference/` holds transcribed reference tables (all `verified: false`,
**non-normative**). They only raise `EL-PLAUSIBILITY` warnings when a declared value is far
off; they never pass or fail a check. **Do not copy them into a project unchecked** — take
each value from your standard or data sheet and cite it.

## What is not checked yet

`konform check` reports these as notes instead of passing them:

- EN 60204-1 Table 5 minimum conductor cross-sections
- fault loop impedance / automatic disconnection (and short-circuit ratings)
- motor starting current against the breaker tripping characteristic
- ampacity derating for grouping of circuits
- cables shared by several circuits (each circuit is checked with its own current; currents are not summed)

The five reference tables in `packages/electrical/reference/` carry `verified: false`: their
values still need checking against the published standards (EN 60204-1, IEC 60364-4-43/-5-52,
IEC 60898-1, IEC 60269, IEC 60028). Since 0.2.0 they are used for plausibility warnings only.

License: Apache-2.0.
