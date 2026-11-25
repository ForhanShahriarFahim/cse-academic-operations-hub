/** GOV-01A D-3: the fingerprint of what a publication would contain. Server only (node:crypto). */
import { createHash } from "node:crypto";
import type { PublicationSnapshotV3 } from "./serialize";

/** JSON with object keys sorted, so equal content always hashes equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
const byId = <T extends { id: number | string }>(rows: readonly T[]) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id), "en", { numeric: true }));

/**
 * The fingerprint of what a publication would contain: everything in the
 * snapshot except its generation time and version number.
 */
export function contentFingerprint(snapshot: PublicationSnapshotV3): string {
  const { generatedAt: _generatedAt, versionNumber: _versionNumber, ...content } = snapshot;
  const ordered = {
    ...content,
    meetings: byId(content.meetings),
    batches: byId(content.batches),
    breaks: byId(content.breaks),
    externalCommitments: byId(content.externalCommitments),
    issues: byId(content.issues),
  };
  return createHash("sha256").update(canonical(ordered)).digest("hex");
}

