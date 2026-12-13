"use client";

import { Menu as MenuIcon } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { BRAND_ICON } from "@/lib/sections";
import { useDashboard } from "@/lib/state";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { Modal } from "../ui/overlay";
import { AddProject } from "./add-project";
import { DateRangePicker } from "./date-range";
import { AccountMenu, Notifications } from "./menus";
import { ProjectSelector } from "./project-selector";
import { GlobalSearch } from "./search";
import { SidebarNav } from "./sidebar";

export function Shell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const { href } = useDashboard();
  const brand = (
    <Link href={href("/overview")} className="flex items-center gap-2 rounded-sm px-2 text-sm font-semibold tracking-wide">
      <Icon icon={BRAND_ICON} className="text-accent" />
      PADDIE
    </Link>
  );

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface px-2 sm:gap-3 sm:px-3">
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open sections menu" onClick={() => setMenu(true)}>
          <Icon icon={MenuIcon} />
        </Button>
        <div className="w-28 min-w-0 sm:w-52">
          <ProjectSelector />
        </div>
        <div className="flex min-w-0 flex-1 justify-end md:justify-center">
          <GlobalSearch />
        </div>
        <DateRangePicker />
        <div className="flex items-center gap-1">
          <AddProject />
          <span className="hidden sm:contents">
            <Notifications />
          </span>
          <AccountMenu />
        </div>
      </header>
      <div className="flex">
        <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-56 shrink-0 flex-col overflow-y-auto border-r border-border bg-surface lg:flex">
          <SidebarNav />
          <div className="mt-auto border-t border-border px-2 py-3">
            {brand}
            <p className="px-2 pt-1 text-xs text-text-3">Demo data. No tracker connected.</p>
          </div>
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-3 outline-none sm:p-5">
          <div className="mx-auto flex max-w-[92rem] flex-col gap-4">{children}</div>
        </main>
      </div>
      <Modal open={menu} onOpenChange={setMenu} title="PADDIE" variant="drawer-left">
        <div className="-m-4">
          <SidebarNav onNavigate={() => setMenu(false)} />
        </div>
      </Modal>
    </>
  );
}
