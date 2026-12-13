import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { formatChange, formatExact, formatValue, type ValueKind } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Icon } from "../ui/icon";

/** Abbreviated on screen, exact on hover and to screen readers. */
export function Num({ value, kind = "count", currency }: { value: number; kind?: ValueKind; currency?: string }) {
  const short = formatValue(value, kind, currency);
  const exact = formatExact(value, kind, currency);
  return (
    <span className="num" title={exact}>
      {short}
    </span>
  );
}

export function Delta({ ratio, higherIsBetter = true, pill }: { ratio: number | null; higherIsBetter?: boolean; pill?: boolean }) {
  if (ratio === null) return <span className="text-xs text-text-3">No prior data</span>;
  const flat = Math.abs(ratio) < 0.0005;
  const good = ratio > 0 === higherIsBetter;
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-0.5 align-middle text-xs font-medium",
        pill
          ? cn("rounded-full px-2 py-0.5 font-semibold text-on-solid", flat ? "bg-solid-neutral" : good ? "bg-positive-solid" : "bg-negative-solid")
          : flat ? "text-text-3" : good ? "text-positive" : "text-negative",
      )}
    >
      <Icon icon={flat ? Minus : ratio > 0 ? ArrowUp : ArrowDown} />
      {formatChange(ratio)}
      <span className="sr-only">{flat ? ", unchanged" : good ? ", better" : ", worse"}</span>
    </span>
  );
}
