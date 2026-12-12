# Reference tables — NON-NORMATIVE

These files are **not** a source of values for a project and are **not** normative.

- They are transcribed reference values (EN 60204-1 Table 6, IEC 60898-1 / 60269,
  IEC 60364-4-43, EN 60204-1 7.3, a voltage-drop figure, copper constants), each with a
  `source` string and `verified: false`. Nobody has checked them against the published
  standards.
- konform uses them for exactly one thing: an `EL-PLAUSIBILITY` **warning** when a value a
  project declares is far off (more than 30 %, in the unsafe direction) from the
  reference. They never pass or fail a check and never fill in a missing declaration.
- **Do not copy them into a project's `electrical/design-basis.yaml` unchecked.** Take each
  value from your copy of the standard or the manufacturer's data sheet and cite it there.
