export const REFRESH_INTERVAL_OPTIONS_MINUTES = [5, 10, 30] as const;
export const DEFAULT_REFRESH_INTERVAL_MINUTES = 10;

export type RefreshIntervalMinutes = (typeof REFRESH_INTERVAL_OPTIONS_MINUTES)[number];

export function parseRefreshIntervalMinutes(value: string): RefreshIntervalMinutes | null {
  const minutes = Number(value);
  return (REFRESH_INTERVAL_OPTIONS_MINUTES as readonly number[]).includes(minutes)
    ? (minutes as RefreshIntervalMinutes)
    : null;
}
