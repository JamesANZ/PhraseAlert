/**
 * @title Quiet-check change gate
 * @notice Fingerprints extract text so unchanged pages skip expensive re-judgment.
 * @dev Hashes are stored on plan_state.url_fingerprints (no DB migration).
 */
import { createHash } from "node:crypto";
import { normalizeUrl } from "@/lib/filter";
import type { PlanRuntimeState } from "@/types";

/**
 * @notice Normalize extract text then SHA-256 it for stable comparisons.
 * @dev Collapse whitespace so trivial formatting churn does not reopen the gate.
 */
export function hashExtractContent(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/**
 * @notice True when we already have this exact content hash for the URL.
 */
export function isUnchangedFingerprint(
  state: PlanRuntimeState,
  url: string,
  contentHash: string,
): boolean {
  const key = normalizeUrl(url);
  const prev = state.url_fingerprints[key];
  return Boolean(prev && prev.content_hash === contentHash);
}

/**
 * @notice Store or refresh a URL's content fingerprint after extract (and judgment).
 */
export function recordFingerprint(
  state: PlanRuntimeState,
  url: string,
  contentHash: string,
  now: string,
): PlanRuntimeState {
  const key = normalizeUrl(url);
  return {
    ...state,
    url_fingerprints: {
      ...state.url_fingerprints,
      [key]: { content_hash: contentHash, last_seen_at: now },
    },
  };
}
