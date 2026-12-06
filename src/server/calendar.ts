/**
 * APT ERP + WMS — Working Days, Weekdays & Holidays Calendar Utility
 * Admin-configurable working weekdays + holiday calendar for accurate order filtering.
 */

import { db } from './db';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface CalendarMeta {
  dateOnly: string;
  weekday: number;
  weekdayName: string;
  isNonWorkingWeekday: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  isHolidayOrNonWorking: boolean;
}

export function getCalendarContext(): {
  nonWorkingWeekdays: Set<number>;
  holidayMap: Map<string, string>;
} {
  const wdRows = db
    .prepare('SELECT weekday, is_working_day FROM working_day_settings')
    .all() as Array<{ weekday: number; is_working_day: number }>;
  const nonWorkingWeekdays = new Set<number>();
  for (const r of wdRows) {
    if (Number(r.is_working_day) === 0) nonWorkingWeekdays.add(Number(r.weekday));
  }

  const holRows = db
    .prepare('SELECT holiday_date, name FROM holidays WHERE is_active = 1')
    .all() as Array<{ holiday_date: string; name: string }>;
  const holidayMap = new Map<string, string>();
  for (const h of holRows) {
    holidayMap.set(String(h.holiday_date), String(h.name));
  }

  return { nonWorkingWeekdays, holidayMap };
}

export function computeDateCalendarMeta(
  dateStr: string | null | undefined,
  ctx?: { nonWorkingWeekdays: Set<number>; holidayMap: Map<string, string> }
): CalendarMeta | null {
  if (!dateStr) return null;
  const dateOnly = String(dateStr).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) return null;

  const [y, m, d] = dateOnly.split('-').map((v) => Number.parseInt(v, 10));
  const utc = new Date(Date.UTC(y, m - 1, d));
  const weekday = utc.getUTCDay();
  const weekdayName = WEEKDAY_NAMES[weekday] || 'Unknown';

  const context = ctx || getCalendarContext();
  const isNonWorkingWeekday = context.nonWorkingWeekdays.has(weekday);
  const holidayName = context.holidayMap.get(dateOnly) || null;
  const isHoliday = holidayName !== null;

  return {
    dateOnly,
    weekday,
    weekdayName,
    isNonWorkingWeekday,
    isHoliday,
    holidayName,
    isHolidayOrNonWorking: isNonWorkingWeekday || isHoliday,
  };
}
