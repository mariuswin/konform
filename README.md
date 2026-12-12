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

Status: v0.2 slice — `packages/core`, `packages/electrical` (motor current, cable ampacity,
breaker/fuse coordination, voltage drop) and `packages/cli`. The electrical reference
tables in `packages/electrical/data/` carry their source and are **not yet verified**
against the published standards; every result says so. See [AGENTS.md](AGENTS.md).

License: Apache-2.0.
