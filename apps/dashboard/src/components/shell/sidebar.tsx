"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { hueVar, tint } from "@/lib/colors";
import { GROUPS } from "@/lib/sections";
import { useDashboard } from "@/lib/state";
import { Icon } from "../ui/icon";

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { href } = useDashboard();
  const [closed, setClosed] = useState<string[]>([]);

  return (
    <nav aria-label="Sections" className="flex flex-col gap-3 p-2">
      {GROUPS.map((group) => {
        const open = !closed.includes(group.label);
        return (
          <div key={group.label}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setClosed(open ? [...closed, group.label] : closed.filter((g) => g !== group.label))}
              className="flex w-full items-center justify-between rounded-md px-2 py-1 text-xs font-semibold text-text-3 hover:text-text"
            >
              {group.label}
              <Icon icon={open ? ChevronDown : ChevronRight} />
            </button>
            {open && (
              <ul className="mt-0.5 flex flex-col gap-px">
                {group.sections.map((section) => {
                  const active = pathname === `/${section.slug}`;
                  return (
                    <li key={section.slug}>
                      <Link
                        href={href(`/${section.slug}`)}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm",
                          active ? "font-semibold text-text" : "text-text-2 hover:bg-surface-3 hover:text-text",
                          active && !section.hue && "bg-surface-3",
                        )}
                        style={active && section.hue ? { backgroundColor: tint(hueVar(section.hue)) } : undefined}
                      >
                        <span className="inline-flex" style={section.hue && { color: hueVar(section.hue) }}>
                          <Icon icon={section.icon} />
                        </span>
                        {section.label}
                      </Link>
                      {active && section.anchors && (
                        <ul className="my-1 ml-4 border-l border-border">
                          {section.anchors.map(([id, label]) => (
                            <li key={id}>
                              <a
                                href={`#${id}`}
                                onClick={onNavigate}
                                className="block rounded-sm py-1 pl-3.5 pr-2 text-xs text-text-3 hover:text-text"
                              >
                                {label}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}
