"use client";

import { dataSource } from "@/data";
import type { CollectionName, Collections } from "@/data/types";
import { useDashboard } from "./state";
import { useData } from "./use-data";

export function useCollection<C extends CollectionName>(collection: C, projectId?: string) {
  const dashboard = useDashboard();
  const id = projectId ?? dashboard.projectId;
  const items = useData(id ? `${collection}|${id}` : null, () => dataSource.list(collection, id), dashboard.version);
  return {
    items,
    save: async (item: Collections[C]) => {
      await dataSource.save(collection, item);
      dashboard.invalidate();
    },
    remove: async (itemId: string) => {
      await dataSource.remove(collection, itemId);
      dashboard.invalidate();
    },
  };
}

export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
