# konform

Design workbench for the engineer who designs a machine: a family of independent tools
over one machine project directory.

| Repo | Function |
|---|---|
| **konform** (this) | manifest, ID scheme, evidence graph, dossier assembly, design agent |
| [open-safety](https://github.com/mariuswin/open-safety) | safety functions, EN ISO 12100 / 13849, CE dossier |
| konform-electrical | EN 60204-1: Stromlaufplan, Klemmenplan, cable and fuse sizing |
| konform-process | R&I-Fließbild, mass and energy balance |
| konform-cad | geometry, ISO 13857 distances |

Every tool runs alone. Used together on one project they check and optimize each other.
The contract that ties them together is [docs/ecosystem.md](docs/ecosystem.md).

License: Apache-2.0.
