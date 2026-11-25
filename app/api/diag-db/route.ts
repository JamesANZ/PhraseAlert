/**
 * @title Temporary database probe
 * @notice Reports which production queries fail, with connection strings redacted.
 * @dev Removed once the watches and trending server errors are fixed.
 */
import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function redact(message: string): string {
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://redacted")
    .slice(0, 600);
}

export async function GET() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    return NextResponse.json({ ok: false, error: "DATABASE_URL missing" });
  }

  let sql: ReturnType<typeof neon>;
  try {
    sql = neon(databaseUrl);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: redact(message) });
  }

  const probes = [
    ["select1", "select 1 as ok"],
    ["watches", "select id from watches limit 1"],
    ["watches_source", "select source_tweet_id from watches limit 1"],
    ["user_digest", 'select weekly_digest_enabled from "user" limit 1'],
    ["user_twitter", 'select twitter_id from "user" limit 1'],
    ["trends", "select cache_key from trend_boards limit 1"],
    ["checks_escalated", "select escalated from checks limit 1"],
    ["checks_outcome", "select outcome from checks limit 1"],
  ] as const;

  const results = [];
  for (const [label, query] of probes) {
    try {
      const rows = await sql.query(query);
      results.push({
        label,
        ok: true,
        rows: Array.isArray(rows) ? rows.length : null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      results.push({ label, ok: false, error: redact(message) });
    }
  }

  return NextResponse.json({ results });
}
