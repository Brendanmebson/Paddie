"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";

export default function SectionError({ reset }: { reset: () => void }) {
  return (
    <Panel title="Something went wrong">
      <EmptyState icon={TriangleAlert} title="This section could not load" action={<Button onClick={reset}>Try again</Button>}>
        Your data is safe. Try again, or pick another section.
      </EmptyState>
    </Panel>
  );
}
