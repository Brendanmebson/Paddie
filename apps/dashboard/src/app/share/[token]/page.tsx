import { createClient } from "@supabase/supabase-js";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/shell/logo";
import { Panel } from "@/components/ui/panel";
import { formatBucket } from "@/lib/dates";
import { abbreviate, formatDuration, formatPercent } from "@/lib/format";
import { LIVE, SUPABASE_URL } from "@/lib/supabase/env";

export const metadata: Metadata = { title: "Shared dashboard", robots: { index: false, follow: false } };

type Row = { key: string; sessions: number; pageviews: number };
type Report = {
  name: string;
  domain: string;
  timezone: string;
  days: number;
  totals: { users: number; sessions: number; pageviews: number; bounces: number; duration_ms: number } | null;
  series: { at: number; sessions: number; pageviews: number }[];
  path: Row[];
  channel: Row[];
  referrer: Row[];
  country: Row[];
  device: Row[];
};

const TABLES = [["path", "Top pages", "Page"], ["channel", "Channels", "Channel"], ["referrer", "Referrers", "Referrer"], ["country", "Countries", "Country"], ["device", "Devices", "Device"]] as const;
const RANGES = [7, 30, 90];

async function load(token: string, days: number): Promise<Report | null> {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!LIVE || !secret || !/^[0-9a-f]{64}$/.test(token)) return null;
  const client = createClient(SUPABASE_URL, secret, { db: { schema: "paddie" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("shared_report", { p_token: token, p_days: days });
  if (error) throw new Error("The shared page could not be loaded.");
  return data as Report | null;
}

export default async function SharedPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ days?: string }> }) {
  const { token } = await params;
  const asked = Number((await searchParams).days);
  const report = await load(token, RANGES.includes(asked) ? asked : 30);
  if (!report) notFound();

  const t = report.totals ?? { users: 0, sessions: 0, pageviews: 0, bounces: 0, duration_ms: 0 };
  const figures = [
    ["Visitors", abbreviate(t.users)],
    ["Sessions", abbreviate(t.sessions)],
    ["Pageviews", abbreviate(t.pageviews)],
    ["Bounce rate", formatPercent(t.sessions ? t.bounces / t.sessions : Number.NaN)],
    ["Avg. session", formatDuration(t.sessions ? t.duration_ms / 1000 / t.sessions : Number.NaN)],
  ];
  const most = Math.max(1, ...report.series.map((s) => s.sessions));
  const day = (at: number) => formatBucket(at, "day", report.timezone);

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Logo />
          <h1 className="mt-2 text-xl font-semibold tracking-tight">{report.name}</h1>
          <p className="text-sm text-text-3">{report.domain}</p>
        </div>
        <nav aria-label="Range" className="flex gap-1 text-sm">
          {RANGES.map((d) => (
            <Link key={d} href={`?days=${d}`} aria-current={d === report.days ? "page" : undefined} className="rounded-full border border-border px-3 py-1 aria-[current=page]:bg-accent aria-[current=page]:text-on-accent">
              {d} days
            </Link>
          ))}
        </nav>
      </header>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {figures.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface p-3">
            <dt className="text-xs text-text-3">{label}</dt>
            <dd className="num text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <Panel title="Sessions each day">
        <svg viewBox={`0 0 ${report.series.length * 10} 100`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={`Sessions each day, at most ${most}`}>
          {report.series.map((s, i) => (
            <rect key={s.at} x={i * 10 + 1} width="8" y={100 - (s.sessions / most) * 100} height={(s.sessions / most) * 100} className="fill-accent">
              <title>{`${day(s.at)}: ${s.sessions}`}</title>
            </rect>
          ))}
        </svg>
        <p className="flex justify-between text-xs text-text-3">
          <span>{report.series[0] && day(report.series[0].at)}</span>
          <span>Most in a day: {most}</span>
          <span>{report.series.at(-1) && day(report.series.at(-1)!.at)}</span>
        </p>
      </Panel>
      <div className="grid gap-4 md:grid-cols-2">
        {TABLES.map(([field, title, heading]) => (
          <Panel key={field} title={title}>
            {report[field].length ? (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-3">
                  <tr>
                    <th className="py-1 font-medium">{heading}</th>
                    <th className="py-1 text-right font-medium">Sessions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report[field].map((row) => (
                    <tr key={row.key}>
                      <td className="max-w-0 truncate py-1.5">{row.key}</td>
                      <td className="num w-20 py-1.5 text-right">{abbreviate(row.sessions)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-text-3">Nothing in this range.</p>
            )}
          </Panel>
        ))}
      </div>
    </main>
  );
}
