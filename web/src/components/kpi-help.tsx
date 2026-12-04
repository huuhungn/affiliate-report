"use client";

import { InfoPopover } from "@/components/ui-system";
import type { KpiDefinition } from "@/lib/api";

/** The API's "how calculated" text for one KPI label; nothing when the backend has no definition for it. */
export function KpiHelp({ label, definition }: { label: string; definition?: KpiDefinition }) {
  if (!definition) return null;
  return (
    <InfoPopover label={label}>
      <p data-testid="kpi-help-definition">{definition.definition}</p>
      <p><strong>Cách tính</strong><span data-testid="kpi-help-formula">{definition.formula}</span></p>
    </InfoPopover>
  );
}
