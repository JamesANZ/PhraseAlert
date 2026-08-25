import { describe, expect, it } from "vitest";
import {
  initialWatchFilter,
  isActiveWatch,
  isInactiveWatch,
  isTriggeredWatch,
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
});
