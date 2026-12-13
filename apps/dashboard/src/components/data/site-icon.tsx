"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";

/** A coloured initial, covered by the site's icon once it loads. */
export function SiteIcon({ src, name, color, className }: { src?: string; name: string; color: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden
      className={cn("relative flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-sm text-xs font-bold text-on-solid", className)}
      style={{ background: color }}
    >
      {name.charAt(0).toUpperCase()}
      {src && failed !== src && (
        // eslint-disable-next-line @next/next/no-img-element -- tiny icons from addresses known only at run time
        <img src={src} alt="" referrerPolicy="no-referrer" className="absolute inset-0 size-full bg-on-solid object-contain" onError={() => setFailed(src)} />
      )}
    </span>
  );
}
