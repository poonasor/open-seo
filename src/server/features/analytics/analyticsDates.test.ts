import { describe, expect, it } from "vitest";
import {
  dayRangeMs,
  startOfDayMs,
} from "@/server/features/analytics/analyticsDates";

const HOUR_MILLISECONDS = 3_600_000;

describe("dayRangeMs", () => {
  it.each([
    // Clocks spring forward at midnight: the day starts at 01:00.
    ["America/Santiago", "2026-09-06", "2026-09-06T04:00:00Z"],
    ["America/Havana", "2026-03-08", "2026-03-08T05:00:00Z"],
    // Clocks spring forward at 02:00: the day still starts at 00:00.
    ["America/New_York", "2026-03-08", "2026-03-08T05:00:00Z"],
    // Clocks turn back from 01:00 to 00:00: midnight happens twice, and the
    // day starts at the first one.
    ["Asia/Amman", "2018-10-26", "2018-10-25T21:00:00Z"],
  ])("starts %s's %s at its first instant", (timeZone, date, start) => {
    const range = dayRangeMs({ startDate: date, endDate: date }, timeZone);
    expect(range.startAt).toBe(Date.parse(start));
  });

  describe("a day on which midnight happens twice (Asia/Amman, 2018-10-26)", () => {
    const timeZone = "Asia/Amman";
    const day = { startDate: "2018-10-26", endDate: "2018-10-26" };

    it("covers all 25 hours, from the first midnight through the last millisecond", () => {
      const range = dayRangeMs(day, timeZone);
      expect(new Date(range.startAt).toISOString()).toBe(
        "2018-10-25T21:00:00.000Z",
      );
      expect(new Date(range.endAt).toISOString()).toBe(
        "2018-10-26T21:59:59.999Z",
      );
      expect(range.endAt + 1 - range.startAt).toBe(25 * HOUR_MILLISECONDS);
    });

    it("leaves the millisecond before its start to the previous local date", () => {
      const start = startOfDayMs("2018-10-26", timeZone);
      const dateAt = (instant: number) =>
        new Intl.DateTimeFormat("en-CA", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(instant);
      expect(dateAt(start)).toBe("2018-10-26");
      expect(dateAt(start - 1)).toBe("2018-10-25");
    });

    it("meets the adjoining days without a gap or overlap", () => {
      const before = dayRangeMs(
        { startDate: "2018-10-25", endDate: "2018-10-25" },
        timeZone,
      );
      const range = dayRangeMs(day, timeZone);
      const after = dayRangeMs(
        { startDate: "2018-10-27", endDate: "2018-10-27" },
        timeZone,
      );
      expect(before.endAt + 1).toBe(range.startAt);
      expect(range.endAt + 1).toBe(after.startAt);
      expect(before.endAt + 1 - before.startAt).toBe(24 * HOUR_MILLISECONDS);
      expect(after.endAt + 1 - after.startAt).toBe(24 * HOUR_MILLISECONDS);
    });

    it("ends a range that runs through it on the same inclusive end", () => {
      const range = dayRangeMs(
        { startDate: "2018-10-24", endDate: "2018-10-26" },
        timeZone,
      );
      expect(range.startAt).toBe(Date.parse("2018-10-23T21:00:00.000Z"));
      expect(range.endAt).toBe(Date.parse("2018-10-26T21:59:59.999Z"));
    });
  });
});
