/**
 * @title GET /api/watch/suggestions
 * @notice Real-time alert phrase suggestions for the signed-in user.
 * @dev Does not compile or save a watch. Model and search failures return an empty list.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/session";
import { postgresSuggestionCache } from "@/lib/suggestions-cache";
import { suggestAlerts, type SuggestionSource } from "@/lib/suggestions";
import { listWatches, type WatchRow } from "@/lib/watches";

/**
 * @notice Suggest phrases from the user's alerts, or from live news when they have none.
 * @return 200 { suggestions } | 401 unauthorized
 */
export async function GET() {
  try {
    const userId = await requireUserId();
    const watches = await listWatches(userId);
    const suggestions = await suggestAlerts(
      { userId, watches: watches.map(toSource) },
      { cache: postgresSuggestionCache },
    );
    return NextResponse.json({ suggestions });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid request";
    if (message === "Unauthorized") {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    console.warn("[suggestions] route failed", err);
    return NextResponse.json({ suggestions: [] });
  }
}

function toSource(watch: WatchRow): SuggestionSource {
  return {
    id: watch.id,
    rawInput: watch.rawInput,
    clarifiedStatement: watch.spec.clarified_statement,
    category: watch.spec.category,
    entities: watch.spec.entities,
    starred: watch.starred,
    createdAt: watch.createdAt,
  };
}
