import calendar from './business-ops-calendar.json';

export interface FreezeWindow {
  id: string;
  label: string;
  /** Cron-like or ISO; we use weekday + HH:MM UTC ranges for v1 */
  weekday_utc: number[]; // 0=Sun … 6=Sat
  start_hhmm_utc: string;
  end_hhmm_utc: string;
  /** If true, even critical waits (rare). Default false = critical pierces freeze. */
  blocks_critical?: boolean;
}

export interface BusinessOpsCalendarFile {
  version: number;
  windows: FreezeWindow[];
}

function parseHhmm(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((x) => Number(x));
  return (h || 0) * 60 + (m || 0);
}

export function isChangeFreezeActive(
  now = new Date(),
  cal: BusinessOpsCalendarFile = calendar as BusinessOpsCalendarFile
): { active: boolean; windowId?: string; label?: string } {
  const weekday = now.getUTCDay();
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  for (const w of cal.windows) {
    if (!w.weekday_utc.includes(weekday)) continue;
    const start = parseHhmm(w.start_hhmm_utc);
    const end = parseHhmm(w.end_hhmm_utc);
    if (minutes >= start && minutes < end) {
      return { active: true, windowId: w.id, label: w.label };
    }
  }
  return { active: false };
}

export function freezeBlocksSeverity(
  severity: string,
  freeze: { active: boolean; windowId?: string },
  cal: BusinessOpsCalendarFile = calendar as BusinessOpsCalendarFile
): boolean {
  if (!freeze.active || !freeze.windowId) return false;
  if (severity === 'critical') {
    const w = cal.windows.find((x) => x.id === freeze.windowId);
    return Boolean(w?.blocks_critical);
  }
  return true;
}
