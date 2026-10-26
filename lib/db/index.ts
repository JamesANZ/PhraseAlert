/**
 * @title Neon Postgres database client
 * @notice Drizzle client over Neon's serverless HTTP driver.
 * @dev Schema changes run through `npm run db:migrate` during deployment, never
 *      in application requests or cron cold starts.
 */
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required (Neon Postgres connection string)");
}
if (
  databaseUrl.startsWith("./") ||
  databaseUrl.endsWith(".db") ||
  databaseUrl.startsWith("file:")
) {
  throw new Error(
    "DATABASE_URL must be a Neon Postgres URL, not a local SQLite path",
  );
}

const sqlClient = neon(databaseUrl);
export const db = drizzle(sqlClient, { schema });

/**
 * @deprecated Database schema is deployed with `npm run db:migrate`.
 * @dev Retained as a no-op while callers move away from runtime initialization.
 */
export function initDb(): Promise<void> {
  return Promise.resolve();
}
