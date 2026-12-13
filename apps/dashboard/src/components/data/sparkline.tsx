export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const points = values.map((v) => (Number.isFinite(v) ? v : 0));
  if (points.length < 2) return <div className="h-7" />;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1;
  const at = (v: number, i: number) => [(i / (points.length - 1)) * 100, 26 - ((v - min) / span) * 24] as const;
  const path = points.map((v, i) => at(v, i).map((n) => n.toFixed(2)).join(",")).join(" ");
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label} className="h-7 w-full overflow-visible">
      <polygon points={`0,28 ${path} 100,28`} fill="var(--series)" fillOpacity="0.12" />
      <polyline points={path} fill="none" stroke="var(--series)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
