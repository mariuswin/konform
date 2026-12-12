# konform — agent notes

konform is the monorepo for the non-safety part of the konform family: one machine
project directory, checked by independent packages. The contract is
[docs/ecosystem.md](docs/ecosystem.md) (v0.4.0) — read it first.

## Layout

- `packages/core` — machine.yaml / konform.yaml loaders, ID prefix registry, project
  layout validation, evidence (file + sha256), `.konform/out` writer, `Diagnostic` model.
- `packages/electrical` — EN 60204-1 slice: `electrical/components.yaml` +
  `electrical/circuits.yaml` + `electrical/design-basis.yaml` → motor current, ampacity,
  protective-device coordination, voltage drop. **konform ships no normative values**:
  every value a check uses is declared by the project with a `source`
  (`manufacturer | clause | assumption`); a missing one is an error, never a lookup.
  `packages/electrical/reference/*.yaml` (all `verified: false`, non-normative) only feed
  plausibility warnings. Never add a fallback value to the checker.
- **Citations:** `clause` / `manufacturer` mean the author read that document there. Never
  write one from memory — declare `assumption` and say what to check
  ([docs/sources.md](docs/sources.md)). `disciplines` lives in `konform.yaml`, never in
  `machine.yaml` (open-safety's file).
- `packages/cli` — `konform check | ids | init`.
- `examples/bench-drill` — the bd-350 bench drill, mirroring open-safety's example.
- `tests/**/*.test.ts` — node:test; fixtures in `tests/fixtures`.

## Commands

```
nix develop -c npm test                          # typecheck + all tests
nix develop -c konform check examples/bench-drill
nix develop -c konform ids examples/bench-drill
```

Node 24 runs the TypeScript sources directly (type stripping): no build step, no bundler.
One flake, one lockfile, one node_modules. Dependencies: `yaml` only (plus typescript and
@types/node for typechecking). Nothing installed globally.

## Rules

- **open-safety is a separate repo and read-only from here.** Safety (EN ISO 12100 /
  13849, CE dossier) lives there with its own CLI. Never import its code, never copy it,
  never write into it. konform reads only its machine-readable output in a machine project
  (`.open-safety/model.json`, or `.konform/out/safety.json` if open-safety emits it).
- Tests must pass without a sibling checkout of open-safety.
- A tool never fails on a neighbour's data: unknown prefixes and unresolved references
  are warnings. Duplicate IDs in our own files are errors.
- No verdict without declared data: a value the check needs and the project does not
  declare is an `EL-DECLARATION-MISSING` error; what konform cannot check at all is a note.
- Code and paths English; normative German terms (Stromlaufplan, Klemmenplan,
  Stückliste) stay in content.
