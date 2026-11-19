import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WatchList, type WatchListItem } from "./WatchList";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));

function watch(
  overrides: Partial<WatchListItem> &
    Pick<WatchListItem, "id" | "rawInput" | "createdAt">,
): WatchListItem {
  return {
    clarifiedStatement: overrides.rawInput,
    status: "watching",
    triggeredAt: null,
    lastActivityAt: overrides.createdAt,
    lastViewedAt: overrides.createdAt,
    category: "General",
    allowedSources: null,
    pageTargetSite: null,
    sharePath: `/a/${overrides.id}`,
    starred: false,
    ...overrides,
  };
}

describe("WatchList added-date sort", () => {
  it("renders a search sort that lists the newest alert first", () => {
    const html = renderToStaticMarkup(
      <WatchList
        watches={[
          watch({
            id: "older",
            rawInput: "older alert phrase",
            createdAt: "2026-07-01T00:00:00.000Z",
          }),
          watch({
            id: "newer",
            rawInput: "newer alert phrase",
            createdAt: "2026-08-09T00:00:00.000Z",
          }),
        ]}
      />,
    );

    expect(html).toContain("Most recently added");
    expect(html).toContain("Oldest first");
    expect(html.indexOf("newer alert phrase")).toBeLessThan(
      html.indexOf("older alert phrase"),
    );
  });
});
