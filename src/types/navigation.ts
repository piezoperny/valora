export type InsightsSubTab = 'recap' | 'trends' | 'cashflow' | 'pivot';

export interface LedgerDrilldownTriggerInput {
  /** Primary category name to filter by, or null/undefined for all categories */
  category?: string | null;
  /** 'YYYY' or 'ALL' */
  year?: string;
  /** 'YYYY-MM' (takes precedence over year when present) */
  yearMonth?: string;
  /** Optional custom date range fallback (e.g. from Pivot custom range) */
  dateFrom?: string;
  dateTo?: string;
  /** Human-readable context label shown in the Ledger return banner */
  sourceLabel: string;
  /** Which Insights sub-tab to restore when clicking "Back to Insights" */
  returnInsightsTab: InsightsSubTab;
}

export interface LedgerDrilldownRequest extends LedgerDrilldownTriggerInput {
  nonce: number;
}
