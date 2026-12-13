import { Anchor, Blocks, FlaskConical, ShoppingBag, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { Icon } from "../ui/icon";
import { SiteIcon } from "./site-icon";

/** The demo projects use reserved domains, which can never serve a favicon. */
const DEMO: Record<string, [LucideIcon, number]> = {
  northwind: [ShoppingBag, 2],
  atlas: [Blocks, 4],
  harbor: [Anchor, 3],
  sandbox: [FlaskConical, 5],
};

const RESERVED = /(^localhost|\.(example|test|invalid|localhost|local))(:\d+)?$/;

export function ProjectIcon({ project, className }: { project: { id: string; name: string; domain: string }; className?: string }) {
  const demo = DEMO[project.id];
  if (demo) {
    return (
      <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-sm text-on-solid", className)} style={{ background: `var(--solid-${demo[1]})` }}>
        <Icon icon={demo[0]} className="size-3.5" />
      </span>
    );
  }
  const src = RESERVED.test(project.domain) ? undefined : `https://${project.domain}/favicon.ico`;
  return <SiteIcon src={src} name={project.name} color="var(--solid-1)" className={className} />;
}
