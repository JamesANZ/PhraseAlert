/**
 * @title Retrieval trace
 * @notice Mutable record of what a check searched, filled in by retrieveCandidates.
 * @dev Kept outside the retrieval barrel so check tests can read it without the mock.
 */

/** @dev One check's retrieval notes. Dropped URLs are recorded by the filter, not here. */
export interface RetrievalTrace {
  provider: string;
  queries: string[];
  primarySources: string[];
  extractFallbacks: string[];
}

/** @notice Empty trace for one check. Provider is the active search backend. */
export function emptyRetrievalTrace(provider: string): RetrievalTrace {
  return {
    provider,
    queries: [],
    primarySources: [],
    extractFallbacks: [],
  };
}
