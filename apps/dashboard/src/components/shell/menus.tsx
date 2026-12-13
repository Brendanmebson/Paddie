"use client";

import { Bell, CircleUser, LogOut, Monitor, Moon, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LIVE } from "@/lib/supabase/env";
import { useDashboard } from "@/lib/state";
import { useRecentAlerts } from "@/lib/use-alerts";
import { supabase } from "@/lib/supabase/browser";
import { useData } from "@/lib/use-data";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "../ui/overlay";

export function Notifications() {
  const { href } = useDashboard();
  const alerts = useRecentAlerts();
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications: ${alerts?.length ?? 0} alerts triggered`} className="relative">
          <Icon icon={Bell} />
          {alerts && alerts.length > 0 && <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-negative" />}
        </Button>
      </MenuTrigger>
      <MenuContent align="end" className="w-72">
        <MenuLabel>Alerts triggered yesterday</MenuLabel>
        {alerts?.length ? (
          alerts.map((a) => (
            <MenuItem key={a.id} asChild>
              <Link href={href("/alerts")}>{a.text}</Link>
            </MenuItem>
          ))
        ) : (
          <p className="px-2 py-2 text-sm text-text-3">No alerts were triggered.</p>
        )}
      </MenuContent>
    </Menu>
  );
}

type Theme = "light" | "dark" | "system";

export function AccountMenu() {
  const { href } = useDashboard();
  // The server renders only the closed trigger, so reading the document here cannot mismatch.
  const [theme, setTheme] = useState<Theme>(() =>
    typeof document === "undefined" ? "system" : ((document.documentElement.dataset.theme as Theme | undefined) ?? "system"),
  );

  const email = useData(LIVE ? "me" : null, async () => (await supabase().auth.getUser()).data.user?.email ?? "");

  const apply = (next: string) => {
    const value = next as Theme;
    setTheme(value);
    if (value === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = value;
    document.cookie = `paddie-theme=${value}; path=/; max-age=31536000; samesite=lax`;
  };

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Account menu">
          <Icon icon={CircleUser} />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>{LIVE ? (email ? `Signed in as ${email}` : "Signed in") : "Signed in as owner@example.com (demo)"}</MenuLabel>
        <MenuSeparator />
        <MenuLabel>Theme</MenuLabel>
        <MenuRadioGroup value={theme} onValueChange={apply}>
          <MenuRadioItem value="light">
            <span className="flex items-center gap-2">
              <Icon icon={Sun} />
              Light
            </span>
          </MenuRadioItem>
          <MenuRadioItem value="dark">
            <span className="flex items-center gap-2">
              <Icon icon={Moon} />
              Dark
            </span>
          </MenuRadioItem>
          <MenuRadioItem value="system">
            <span className="flex items-center gap-2">
              <Icon icon={Monitor} />
              System
            </span>
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem asChild>
          <Link href={href("/settings")}>
            <Icon icon={Settings} />
            Project settings
          </Link>
        </MenuItem>
        {LIVE && (
          <MenuItem
            onSelect={async () => {
              // "local" leaves sessions in other apps on the same Supabase project signed in.
              await supabase().auth.signOut({ scope: "local" });
              window.location.replace("/login");
            }}
          >
            <Icon icon={LogOut} />
            Sign out
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}
