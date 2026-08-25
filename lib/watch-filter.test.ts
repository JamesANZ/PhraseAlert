import { describe, expect, it } from "vitest";
import {
  initialWatchFilter,
  isActiveWatch,
  isFindingsWatch,
  isInactiveWatch,
  isTriggeredWatch,
  watchFilterLabel,
  watchHasFindings,
  watchStatusLabel,
} from "./watch-filter";

describe("watch status filters", () => {
  it("counts only watching alerts as active", () => {
    expect(isActiveWatch({ status: "watching" })).toBe(true);
    expect(isActiveWatch({ status: "paused" })).toBe(false);
    expect(isActiveWatch({ status: "triggered" })).toBe(false);
  });

  it("counts paused alerts as inactive", () => {
    expect(isInactiveWatch({ status: "paused" })).toBe(true);
    expect(isInactiveWatch({ status: "watching" })).toBe(false);
    expect(isInactiveWatch({ status: "triggered" })).toBe(false);
  });

  it("keeps triggered alerts in their own bucket", () => {
    expect(isTriggeredWatch({ status: "triggered" })).toBe(true);
    expect(isTriggeredWatch({ status: "watching" })).toBe(false);
    expect(isTriggeredWatch({ status: "paused" })).toBe(false);
  });

  it("treats lastActivityAt after create as stored findings", () => {
    expect(
      watchHasFindings({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      watchHasFindings({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-01T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      watchHasFindings({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: null,
      }),
    ).toBe(false);
  });

  it("filters non-triggered alerts that already have findings", () => {
    expect(
      isFindingsWatch({
        status: "watching",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      isFindingsWatch({
        status: "paused",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      isFindingsWatch({
        status: "triggered",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      isFindingsWatch({
        status: "watching",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-01T00:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("defaults to Active when watching and paused both exist", () => {
    expect(
      initialWatchFilter([
        { status: "watching" },
        { status: "paused" },
        { status: "triggered" },
      ]),
    ).toBe("active");
  });

  it("defaults to Inactive when nothing is watching", () => {
    expect(
      initialWatchFilter([{ status: "paused" }, { status: "triggered" }]),
    ).toBe("inactive");
  });

  it("labels watch status for the UI", () => {
    expect(watchStatusLabel("watching")).toBe("Active");
    expect(watchStatusLabel("triggered")).toBe("Triggered");
    expect(watchStatusLabel("paused")).toBe("Paused");
  });

  it("labels dashboard filter tabs", () => {
    expect(watchFilterLabel("active")).toBe("Active");
    expect(watchFilterLabel("inactive")).toBe("Inactive");
    expect(watchFilterLabel("findings")).toBe("Findings");
    expect(watchFilterLabel("triggered")).toBe("Triggered");
  });
});
