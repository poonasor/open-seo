import { useQuery } from "@tanstack/react-query";
import { UsersIcon } from "@phosphor-icons/react";
import { Panel, PanelHead, Spinner } from "@/client/components/optic";
import { percentChange } from "@/client/components/MetricsTable";
import { QueryState } from "@/client/components/QueryState";
import { Button } from "@/client/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/client/components/ui/tabs";
import { formatCount } from "@/client/features/search-performance/SearchPerformanceColumns";
import {
  isWebAnalyticsPeriod,
  WEB_ANALYTICS_PERIODS,
  type WebAnalyticsPeriod,
} from "@/types/schemas/web-analytics";
import { getWebAnalyticsOverview } from "@/serverFunctions/webAnalytics";
import { WebAnalyticsBreakdown } from "./WebAnalyticsBreakdown";

const PERIOD_LABELS: Record<WebAnalyticsPeriod, string> = {
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
};

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatBucket(bucket: string, granularity: "hour" | "day"): string {
  if (granularity === "hour") {
    // "2026-10-25T14" -> "14:00"
    return `${bucket.slice(11)}:00`;
  }
  const [, month, day] = bucket.split("-");
  return new Date(
    Number(bucket.slice(0, 4)),
    Number(month) - 1,
    Number(day),
  ).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatDelta(current: number, previous: number): string {
  const change = percentChange(current, previous);
  if (change === null) return "—";
  return `${change > 0 ? "+" : ""}${change}% vs previous`;
}

function TrafficChart({
  series,
  granularity,
}: {
  series: Array<{ bucket: string; visitors: number; pageviews: number }>;
  granularity: "hour" | "day";
}) {
  const width = 640;
  const height = 220;
  const pad = { top: 12, right: 12, bottom: 28, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(
    1,
    ...series.map((point) => Math.max(point.visitors, point.pageviews)),
  );
  const x = (index: number) =>
    pad.left +
    (series.length <= 1 ? innerW / 2 : (index / (series.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - (value / max) * innerH;
  const line = (key: "visitors" | "pageviews") =>
    series
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${x(index)} ${y(point[key])}`,
      )
      .join(" ");
  const first = series[0];
  const last = series.at(-1);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-64 w-full"
      role="img"
      aria-label={`Visitors and pageviews${first && last ? `, ${formatBucket(first.bucket, granularity)} to ${formatBucket(last.bucket, granularity)}` : ""}`}
    >
      <path
        d={`${line("pageviews")} L${x(series.length - 1)} ${pad.top + innerH} L${x(0)} ${pad.top + innerH} Z`}
        fill="var(--color-muted-foreground)"
        fillOpacity={0.12}
      />
      <path
        d={line("pageviews")}
        fill="none"
        stroke="var(--color-muted-foreground)"
        strokeWidth={2}
      />
      <path
        d={line("visitors")}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth={2}
      />
      {first ? (
        <text
          x={pad.left}
          y={height - 8}
          className="fill-muted-foreground text-[11px]"
        >
          {formatBucket(first.bucket, granularity)}
        </text>
      ) : null}
      {last && last !== first ? (
        <text
          x={width - pad.right}
          y={height - 8}
          textAnchor="end"
          className="fill-muted-foreground text-[11px]"
        >
          {formatBucket(last.bucket, granularity)}
        </text>
      ) : null}
    </svg>
  );
}

function KpiCard({
  label,
  value,
  current,
  previous,
}: {
  label: string;
  value: string;
  current: number;
  previous: number;
}) {
  return (
    <Panel className="space-y-1">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">
        {formatDelta(current, previous)}
      </p>
    </Panel>
  );
}

export function WebAnalyticsDashboard({
  projectId,
  snippet,
  period,
  onPeriodChange,
  onDisable,
  disabling,
}: {
  projectId: string;
  snippet: string;
  period: WebAnalyticsPeriod;
  onPeriodChange: (period: WebAnalyticsPeriod) => void;
  onDisable: () => void;
  disabling: boolean;
}) {
  const overviewQuery = useQuery({
    queryKey: ["webAnalyticsOverview", projectId, period],
    queryFn: () => getWebAnalyticsOverview({ data: { projectId, period } }),
  });

  return (
    <QueryState
      query={overviewQuery}
      errorFallback="Could not load web analytics."
      loading={
        <div className="flex justify-center py-12">
          <Spinner label="Loading web analytics" />
        </div>
      }
    >
      {({ kpis, previous, online, series }) => {
        const granularity = period === "today" ? "hour" : "day";

        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                <UsersIcon className="size-3.5" aria-hidden />
                {formatCount(online)} online now
              </span>
              <div className="flex items-center gap-2">
                <Tabs
                  value={period}
                  onValueChange={(value) => {
                    if (isWebAnalyticsPeriod(value)) onPeriodChange(value);
                  }}
                >
                  <TabsList>
                    {WEB_ANALYTICS_PERIODS.map((value) => (
                      <TabsTrigger key={value} value={value}>
                        {PERIOD_LABELS[value]}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onDisable}
                  disabled={disabling}
                >
                  Disable
                </Button>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <KpiCard
                label="Visitors"
                value={formatCount(kpis.visitors)}
                current={kpis.visitors}
                previous={previous.visitors}
              />
              <KpiCard
                label="Sessions"
                value={formatCount(kpis.sessions)}
                current={kpis.sessions}
                previous={previous.sessions}
              />
              <KpiCard
                label="Pageviews"
                value={formatCount(kpis.pageviews)}
                current={kpis.pageviews}
                previous={previous.pageviews}
              />
              <KpiCard
                label="Bounce rate"
                value={`${Math.round(kpis.bounceRate * 100)}%`}
                current={kpis.bounceRate}
                previous={previous.bounceRate}
              />
              <KpiCard
                label="Avg. engaged time"
                value={formatDuration(kpis.avgDurationMs)}
                current={kpis.avgDurationMs}
                previous={previous.avgDurationMs}
              />
            </div>

            <Panel className="space-y-3">
              <PanelHead title="Visitors and pageviews" />
              {series.length === 0 ? (
                <p className="text-sm text-muted-foreground">No data yet</p>
              ) : (
                <TrafficChart series={series} granularity={granularity} />
              )}
            </Panel>

            <div className="grid gap-4 lg:grid-cols-2">
              <WebAnalyticsBreakdown
                projectId={projectId}
                period={period}
                dimension="page"
                title="Top pages"
                valueLabel="Pageviews"
              />
              <WebAnalyticsBreakdown
                projectId={projectId}
                period={period}
                dimension="source"
                title="Traffic sources"
                valueLabel="Visitors"
              />
              <WebAnalyticsBreakdown
                projectId={projectId}
                period={period}
                dimension="country"
                title="Countries"
                valueLabel="Visitors"
              />
              <WebAnalyticsBreakdown
                projectId={projectId}
                period={period}
                dimension="device"
                title="Devices"
                valueLabel="Visitors"
              />
            </div>

            <Panel className="space-y-3">
              <PanelHead title="Install the tracker" />
              <p className="text-sm text-muted-foreground">
                Add this tag to every page of your site (or its layout
                template). It also tracks single-page-app navigation, outbound
                links and{" "}
                <code className="rounded bg-muted px-1">data-wa-goal</code>{" "}
                attributes.
              </p>
              <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">
                {snippet}
              </pre>
            </Panel>
          </div>
        );
      }}
    </QueryState>
  );
}
