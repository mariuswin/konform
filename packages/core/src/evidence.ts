// Evidence: a claim points to a file in the project, pinned by its SHA-256
// (docs/ecosystem.md §6). konform verifies what it can see: the file exists inside
// the project and its checksum matches. A ref without checksum is accepted with a note.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';
import type { Where } from './ids.ts';

export interface EvidenceRef {
  /** path relative to the machine project directory, normally evidence/… */
  file: string;
  sha256?: string;
  kind?: string;
  title?: string;
}

export type EvidenceStatus = 'ok' | 'unpinned' | 'missing' | 'mismatch' | 'invalid-path';

/** one edge of the evidence graph: claim subject -> document */
export interface EvidenceNode {
  subject: string;
  file: string;
  kind?: string;
  title?: string;
  sha256_declared?: string;
  sha256_actual?: string;
  status: EvidenceStatus;
  /** set by the tool that owns the claim, e.g. konform-electrical */
  claimed_by: string;
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function checkEvidence(root: string, items: { subject: string; ref: EvidenceRef; at: Where; by: string }[]):
  { nodes: EvidenceNode[]; diagnostics: Diagnostic[] } {
  const nodes: EvidenceNode[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const { subject, ref, at, by } of items) {
    const node: EvidenceNode = { subject, file: ref.file, claimed_by: by, status: 'ok',
      ...(ref.kind ? { kind: ref.kind } : {}), ...(ref.title ? { title: ref.title } : {}), ...(ref.sha256 ? { sha256_declared: ref.sha256 } : {}) };
    nodes.push(node);
    const d = (severity: Diagnostic['severity'], rule: string, message: string, suggestion?: string) =>
      diagnostics.push({ severity, rule, subject, file: at.file, line: at.line, message, suggestion });

    const norm = normalize(ref.file);
    if (isAbsolute(ref.file) || norm === '..' || norm.startsWith('..' + sep)) {
      node.status = 'invalid-path';
      d('error', 'CORE-EVIDENCE-PATH', `evidence path "${ref.file}" must be relative and inside the machine project`);
      continue;
    }
    const path = join(root, norm);
    if (!existsSync(path) || !statSync(path).isFile()) {
      node.status = 'missing';
      d('error', 'CORE-EVIDENCE-MISSING', `evidence file ${ref.file} for ${subject} does not exist`);
      continue;
    }
    const actual = sha256File(path);
    node.sha256_actual = actual;
    if (!ref.sha256) {
      node.status = 'unpinned';
      d('note', 'CORE-EVIDENCE-UNPINNED', `evidence ${ref.file} for ${subject} has no sha256; a change to it would go unnoticed`, `add sha256: ${actual}`);
    } else if (ref.sha256.toLowerCase() !== actual) {
      node.status = 'mismatch';
      d('error', 'CORE-EVIDENCE-CHECKSUM', `evidence ${ref.file} for ${subject} changed: sha256 is ${actual}, declared ${ref.sha256}`,
        'review the document, then update the declared sha256');
    }
  }
  return { nodes, diagnostics };
}
