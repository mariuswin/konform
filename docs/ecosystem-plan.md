# Engineering-as-code ecosystem — plan

Status: planning (2026-12-12). Sibling projects around open-safety that share one
engineering source of truth. Each repo: NixOS flake dev shell, no global installs,
docs/contract first, Git-native.

## Repos

1. **bom-as-code** (first) — hardware BOM as YAML with a shared part library:
   article numbers, MTTFd, B10d, DC metrics, certificates. Evidence (EC
   declarations, test reports) attaches to BOM items. open-safety safety
   functions pull MTTFd/DC directly from the BOM; changing a relay re-runs the
   Lean kernel proof.
2. **plant-as-code** (second) — pid-as-code + ad-as-code in one repo:
   - pid-as-code: P&ID as text/graph (tags, lines, instruments), renders to
     SVG, compiles to a graph. Cross-checks: every interlock path in a safety
     function must be a signal path in the P&ID; every hazard location maps to
     a tag.
   - ad-as-code (Anlagendokumentation): the glue/dossier layer — one machine
     repo where BOM, P&ID, CAD and the open-safety model live together; the CE
     dossier draft pulls component lists and drawings from the same source.
3. **cad-as-code** (later, own repo) — parametric FreeCAD/STEP scripts;
   geometry checks (guard distances, reach-over, ISO 13857) that no other
   layer can do.

## How they talk to each other

Open question of this plan. Candidates:

- **Stable IDs + semantic links**: every object (part, tag, safety function,
  document) carries a stable, namespaced ID (e.g. `bom:relay-k1`,
  `pid:tag-3.2`). Cross-repo references are those IDs; CI resolves and checks
  them. Cheap, Git-native, no runtime.
- **Asset Administration Shell (AAS, IEC 63278)** — the existing Industrie 4.0
  standard for exactly this: one asset, many submodels (nameplate, technical
  data, documentation, CAD). Heavyweight, but it *is* the engineering standard;
  we could emit AAS submodels as an export format while keeping YAML as the
  authoring format.
- Others that partially overlap: ISO 15926 (plant data integration, oil & gas),
  IPC-2581 (PCB BOM), CycloneDX/SPDX (software BOM — pattern to copy, not the
  format), OPC UA companion specs (runtime, not authoring).

Working hypothesis: YAML+Markdown authoring (same philosophy as open-safety),
stable IDs as the linking mechanism, and an AAS export so the result
interoperates with existing engineering tools. Decide after bom-as-code's
schema settles what actually needs to link.

## Order

bom-as-code schema + CLI → integrate as dependency of open-safety checks →
plant-as-code (P&ID graph first) → cad-as-code when FreeCAD scripting is
needed by a real machine project.
