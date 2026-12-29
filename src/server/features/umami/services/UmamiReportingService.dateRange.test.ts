import { describe, expect, it, vi } from "vitest";

import { requireKeyConnection } from "../analytics/keyProviderReports";
import type { UmamiRange } from "../../../lib/umamiClient";
import { UmamiReportingService } from "./UmamiReportingService";
import { umamiRange } from "./umamiReportSupport";
import { UmamiService } from "./UmamiService";

vi.mock("../analytics/keyProviderReports", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../analytics/keyProviderReports")>();
  return {
    ...actual,
    requireKeyConnection: vi.fn(),
  };
});

vi.mock("./UmamiService", () => ({
  UmamiService: {
    clientFor: vi.fn(),
  },
}));

const projectId = "project-fixture";
const siteId = "site-fixture";
const expectedRange = {
  startAt: Date.parse("2018-10-25T21:00:00.000Z"),
  endAt: Date.parse("2018-10-26T21:59:59.999Z"),
  timeZone: "Asia/Amman",
};

const connection = {
  host: "https://umami.example.test",
  siteId,
  siteName: "Synthetic Umami fixture",
  timeZone: "Asia/Amman",
} as Awaited<ReturnType<typeof requireKeyConnection>>;

const metrics = vi.fn(
  async (
    _websiteId: string,
    _options: {
      type: string;
      range: UmamiRange;
      limit: number;
      filters?: Record<string, string>;
    },
  ) => [],
);

const client = { metrics } as unknown as Awaited<
  ReturnType<typeof UmamiService.clientFor>
>;

describe("umamiRange", () => {
  it("covers the 25-hour day when midnight repeats in Asia/Amman", () => {
    const range = umamiRange(
      { startDate: "2018-10-26", endDate: "2018-10-26" },
      "Asia/Amman",
    );

    expect(range).toEqual(expectedRange);
    expect(range.endAt - range.startAt).toBe(25 * 60 * 60 * 1000 - 1);
  });
});

describe("UmamiReportingService.getTrafficAcquisition", () => {
  it("sends one request for the fixture site across the full 25-hour day", async () => {
    vi.mocked(requireKeyConnection).mockResolvedValue(connection);
    vi.mocked(UmamiService.clientFor).mockResolvedValue(client);

    await UmamiReportingService.getTrafficAcquisition({
      projectId,
      startDate: "2018-10-26",
      endDate: "2018-10-26",
    });

    expect(metrics).toHaveBeenCalledTimes(1);
    const call = metrics.mock.calls[0];
    if (!call) throw new Error("Expected one Umami metrics call.");

    const [calledSiteId, options] = call;
    expect(calledSiteId).toBe(siteId);
    expect(options.range.startAt).toBe(expectedRange.startAt);
    expect(options.range.endAt).toBe(expectedRange.endAt);
    expect(options.range.timeZone).toBe("Asia/Amman");
  });
});
