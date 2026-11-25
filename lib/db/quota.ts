/**
 * @title Database quota errors
 * @notice Detects a Neon plan-limit rejection so pages can explain it.
 * @dev Neon answers an exhausted project with HTTP 402. The driver surfaces that as a server error string.
 */

/** @notice True when Neon refused the query because the project is over its plan limit. */
export function isDatabaseQuotaError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("exceeded the quota") ||
    message.includes("HTTP status 402")
  );
}
