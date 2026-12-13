"use client";

import { X } from "lucide-react";
import { Dialog as DialogPrimitive, DropdownMenu, Popover as PopoverPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Icon } from "./icon";

const panel = "z-50 rounded-lg border border-border bg-surface shadow-pop";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({ className, ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content sideOffset={6} collisionPadding={8} className={cn(panel, className)} {...props} />
    </PopoverPrimitive.Portal>
  );
}

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export const MenuRadioGroup = DropdownMenu.RadioGroup;

export function MenuContent({ className, ...props }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content sideOffset={6} collisionPadding={8} className={cn(panel, "min-w-52 p-1", className)} {...props} />
    </DropdownMenu.Portal>
  );
}

const menuItem = "flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-3";

export function MenuItem({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) {
  return <DropdownMenu.Item className={cn(menuItem, "cursor-pointer", className)} {...props} />;
}

export function MenuRadioItem({ children, ...props }: ComponentProps<typeof DropdownMenu.RadioItem>) {
  return (
    <DropdownMenu.RadioItem className={cn(menuItem, "cursor-pointer justify-between data-[state=checked]:font-semibold")} {...props}>
      {children}
      <DropdownMenu.ItemIndicator>
        <span className="block size-1.5 rounded-full bg-accent" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.RadioItem>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <DropdownMenu.Label className="px-2 py-1 text-xs text-text-3">{children}</DropdownMenu.Label>;
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-border" />;
}

type ModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  variant?: "dialog" | "drawer" | "drawer-left" | "command";
  className?: string;
};

const variants = {
  dialog: "left-1/2 top-[8vh] max-h-[84vh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg",
  command: "left-1/2 top-[10vh] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-lg",
  drawer: "inset-y-0 right-0 w-[min(28rem,100vw)] border-l",
  "drawer-left": "inset-y-0 left-0 w-64 border-r",
};

export function Modal({ open, onOpenChange, title, description, children, variant = "dialog", className }: ModalProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <DialogPrimitive.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn("fixed z-50 flex flex-col border-border bg-surface shadow-pop", variant !== "drawer" && variant !== "drawer-left" && "border", variants[variant], className)}
        >
          {variant === "command" ? (
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          ) : (
            <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <DialogPrimitive.Title className="truncate text-lg font-semibold">{title}</DialogPrimitive.Title>
                {description && <DialogPrimitive.Description className="text-sm text-text-3">{description}</DialogPrimitive.Description>}
              </div>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close">
                  <Icon icon={X} />
                </Button>
              </DialogPrimitive.Close>
            </div>
          )}
          <div className={cn("min-h-0 overflow-y-auto", variant === "command" ? "" : "p-4")}>{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
