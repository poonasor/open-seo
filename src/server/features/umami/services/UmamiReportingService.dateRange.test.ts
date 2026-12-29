import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AnalyticsKeyConnectionRepository,
  type AnalyticsKeyConnection,
} from "../../analytics/repositories/AnalyticsKeyConnectionRepository";
import { testDouble } from "../../../../testing/testDouble";
import { UmamiReportingService } from "./UmamiReportingService";
import { umamiRange } from "./umamiReportSupport";
import { UmamiService } from "./UmamiService";

// Only the saved connection's lookup and the outbound client are replaced.
// The report's date and range code stays real.
vi.mock(
  "../../analytics/repositories/AnalyticsKeyConnectionRepository",
  () => ({ AnalyticsKeyConnectionRepository: { getByProjectId: vi.fn() } }),
);

vi.mock("./UmamiService", () => ({
  UmamiService: { clientFor: vi.fn() },
}));

type UmamiClient = Awaited<ReturnType<typeof UmamiService.clientFor>>;

// Jordan turned its clocks back over midnight on 2018-10-26, so 00:00 came
// twice and the day lasted 25 hours.
const day = { startDate: "2018-10-26", endDate: "2018-10-26" };
const expectedRange = {
  startAt: Date.parse("2018-10-25T21:00:00.000Z"),
  endAt: Date.parse("2018-10-26T21:59:59.999Z"),
  timeZone: "Asia/Amman",
};

const siteId = "site-fixture";
const metrics = vi.fn<UmamiClient["metrics"]>(async () => []);
const client = testDouble<UmamiClient>({ metrics });
const connection = testDouble<AnalyticsKeyConnection>({
  host: "https://umami.example.test",
  siteId,
  siteName: "Synthetic Umami fixture",
  timeZone: "Asia/Amman",
});

describe("umamiRange", () => {
  it("covers all 25 hours of a day whose midnight repeats in Asia/Amman", () => {
    const range = umamiRange(day, "Asia/Amman");

    expect(range).toEqual(expectedRange);
    expect(range.endAt - range.startAt).toBe(25 * 60 * 60 * 1000 - 1);
  });
});

describe("UmamiReportingService.getTrafficAcquisition", () => {
  beforeEach(() => {
    vi.mocked(
      AnalyticsKeyConnectionRepository.getByProjectId,
    ).mockResolvedValue(connection);
    vi.mocked(UmamiService.clientFor).mockResolvedValue(client);
  });

  it("asks Umami for the whole 25-hour day in one request", async () => {
    await UmamiReportingService.getTrafficAcquisition({
      projectId: "project-fixture",
      ...day,
    });

    expect(metrics).toHaveBeenCalledTimes(1);
    expect(metrics).toHaveBeenCalledWith(
      siteId,
      expect.objectContaining({ range: expectedRange }),
    );
  });
});
