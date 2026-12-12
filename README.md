# konform

Design workbench for the engineer who designs a machine: independent tools over one
machine project directory.

| Where | Function |
|---|---|
| **konform** (this repo) | `packages/core` manifest, ID scheme, evidence graph, dossier assembly; `packages/electrical` (EN 60204-1: Stromlaufplan, Klemmenplan, cable and fuse sizing); `packages/process` (R&I-Fließbild, mass and energy balance); `packages/cad` (geometry, ISO 13857); `packages/cli`; design agent |
| [open-safety](https://github.com/mariuswin/open-safety) | safety functions, EN ISO 12100 / 13849, CE dossier, own CLI |

Two repos, one contract: both work alone, and both read and write the same machine project
directory. [docs/ecosystem.md](docs/ecosystem.md) is the contract.

License: Apache-2.0.
