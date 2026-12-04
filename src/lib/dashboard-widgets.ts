/** Today's widgets after the pinned Needs you list: key -> [label, column]. Order here is the default order. */
export const WIDGETS = {
  kpis: ["This week at a glance", "main"],
  timeline: ["Run health", "main"],
  funnel: ["Funnel", "main"],
  regions: ["Queue by region", "main"],
  interviews: ["Interview pipeline", "main"],
  spend: ["AI spend and daily limits", "rail"],
  weekly: ["Pipeline by week", "rail"],
  alerts: ["Alerts", "rail"],
} as const;
export type WidgetKey = keyof typeof WIDGETS;
export const WIDGET_KEYS = Object.keys(WIDGETS) as WidgetKey[];

/** One-tap layouts on Settings: which widgets each one shows. */
export const PRESETS = {
  daily: ["Daily driver", ["kpis", "timeline", "interviews", "spend", "alerts"]],
  review: ["Review mode", ["kpis", "funnel", "interviews"]],
  full: ["Full board", WIDGET_KEYS],
} as const satisfies Record<string, readonly [string, readonly WidgetKey[]]>;

/**
 * Visible widgets in the saved order. app_settings.dashboard_order lists keys first to last;
 * dashboard_hidden lists the ones switched off. Unknown keys are ignored, new ones go last.
 */
export function dashboardOrder(s: Record<string, unknown>): WidgetKey[] {
  const saved = Array.isArray(s.dashboard_order)
    ? (s.dashboard_order as string[])
    : [];
  const hidden = new Set(
    Array.isArray(s.dashboard_hidden) ? (s.dashboard_hidden as string[]) : [],
  );
  const known = saved.filter((k): k is WidgetKey => k in WIDGETS);
  return [...new Set([...known, ...WIDGET_KEYS])].filter((k) => !hidden.has(k));
}
