export const ADDIS_TIMEZONE = 'Africa/Addis_Ababa';
export const ADDIS_OFFSET_HOURS = 3;
export const ADDIS_OFFSET_MS = ADDIS_OFFSET_HOURS * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const CHALLENGE_NAME = '90 Day Challenge';
export const CHALLENGE_GOAL_ETB = 150_000;
export const CHALLENGE_TOTAL_DAYS = 90;
export const CHALLENGE_DAILY_AVERAGE_ETB = Math.round(CHALLENGE_GOAL_ETB / CHALLENGE_TOTAL_DAYS);

export const CHALLENGE_START_YEAR = 2026;
export const CHALLENGE_START_MONTH = 12; // 1-indexed (December)
export const CHALLENGE_START_DAY = 1;
export const CHALLENGE_START_DISPLAY = 'December 1, 2026 at 8:00 AM Addis Ababa time';
export const CHALLENGE_RANGE_DISPLAY = 'Dec 1, 2026 - Feb 28, 2027';

// Day 1 = 2026-12-01, Day 90 = 2027-02-28 (inclusive)
const START_EPOCH_DAY = Math.floor(
  Date.UTC(CHALLENGE_START_YEAR, CHALLENGE_START_MONTH - 1, CHALLENGE_START_DAY) / MS_PER_DAY,
);

export type ChallengePhase = 'before' | 'active' | 'complete';

export interface AddisDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  epochDay: number;
  isoDate: string; // YYYY-MM-DD in Africa/Addis_Ababa
  timeLabel: string; // HH:MM in Africa/Addis_Ababa
}

export interface ChallengeState {
  phase: ChallengePhase;
  addisDate: string;
  addisTime: string;
  day: number | null; // 1..90 when active
  daysLeft: number | null; // 90 - day when active
  daysUntilStart: number | null; // > 0 when before
  showStartedBanner: boolean; // true only on Dec 1, 2026 (Day 1)
  progressPercent: number; // 0 when before, (day/90)*100 when active, 100 when complete
  goalEtb: number;
  dailyAverageEtb: number;
  totalDays: number;
}

/**
 * Formats 24-hour (hour, minute) as 12-hour standard time, e.g. "3:48 PM".
 */
export function formatTime12h(hour: number, minute: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

/**
 * Converts a UTC timestamp into calendar parts in Africa/Addis_Ababa (UTC+3).
 * Never reads the host or browser local timezone.
 */
export function getAddisDateParts(now: Date | number = Date.now()): AddisDateParts {
  const ms = typeof now === 'number' ? now : now.getTime();
  const shifted = new Date(ms + ADDIS_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  const epochDay = Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    epochDay,
    isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeLabel: formatTime12h(hour, minute),
  };
}

/**
 * Computes the challenge state for the given instant evaluated in Africa/Addis_Ababa (UTC+3).
 */
export function getChallengeState(now: Date | number = Date.now()): ChallengeState {
  const parts = getAddisDateParts(now);
  const diffFromStart = parts.epochDay - START_EPOCH_DAY;

  if (diffFromStart < 0) {
    return {
      phase: 'before',
      addisDate: parts.isoDate,
      addisTime: parts.timeLabel,
      day: null,
      daysLeft: null,
      daysUntilStart: Math.abs(diffFromStart),
      showStartedBanner: false,
      progressPercent: 0,
      goalEtb: CHALLENGE_GOAL_ETB,
      dailyAverageEtb: CHALLENGE_DAILY_AVERAGE_ETB,
      totalDays: CHALLENGE_TOTAL_DAYS,
    };
  }

  if (diffFromStart < CHALLENGE_TOTAL_DAYS) {
    const day = diffFromStart + 1;
    const daysLeft = CHALLENGE_TOTAL_DAYS - day;
    const progressPercent = Number(((day / CHALLENGE_TOTAL_DAYS) * 100).toFixed(1));

    return {
      phase: 'active',
      addisDate: parts.isoDate,
      addisTime: parts.timeLabel,
      day,
      daysLeft,
      daysUntilStart: null,
      showStartedBanner: day === 1,
      progressPercent,
      goalEtb: CHALLENGE_GOAL_ETB,
      dailyAverageEtb: CHALLENGE_DAILY_AVERAGE_ETB,
      totalDays: CHALLENGE_TOTAL_DAYS,
    };
  }

  return {
    phase: 'complete',
    addisDate: parts.isoDate,
    addisTime: parts.timeLabel,
    day: null,
    daysLeft: null,
    daysUntilStart: null,
    showStartedBanner: false,
    progressPercent: 100,
    goalEtb: CHALLENGE_GOAL_ETB,
    dailyAverageEtb: CHALLENGE_DAILY_AVERAGE_ETB,
    totalDays: CHALLENGE_TOTAL_DAYS,
  };
}

/**
 * Convenience helper for testing calendar dates directly (e.g. "2026-12-01").
 * Evaluates noon in Africa/Addis_Ababa on that date.
 */
export function getChallengeStateForAddisDate(isoDate: string): ChallengeState {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`Invalid Addis ISO date "${isoDate}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day, 12, 0, 0) - ADDIS_OFFSET_MS;
  return getChallengeState(utcMs);
}

export interface ParsedOverride {
  kind: 'none' | 'date-pin' | 'instant';
  timestampMs: number;
}

/**
 * Parses DEV_DATE_OVERRIDE in Addis Ababa time:
 * - "YYYY-MM-DD": pins the Addis calendar date while keeping current Addis time-of-day.
 * - Full ISO datetime with offset or Z: uses exact timestamp.
 * - Naive datetime "YYYY-MM-DDTHH:MM(:SS)": interpreted as Africa/Addis_Ababa (+03:00).
 */
export function resolveDevDateOverride(
  override: string | null | undefined,
  realNowMs: number = Date.now(),
): ParsedOverride {
  const raw = override?.trim();
  if (!raw) {
    return { kind: 'none', timestampMs: realNowMs };
  }

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const nowParts = getAddisDateParts(realNowMs);
    const pinnedUtcMs =
      Date.UTC(year, month - 1, day, nowParts.hour, nowParts.minute, nowParts.second) -
      ADDIS_OFFSET_MS;
    if (!isValidCalendarDate(year, month, day)) {
      return { kind: 'none', timestampMs: realNowMs };
    }
    return { kind: 'date-pin', timestampMs: pinnedUtcMs };
  }

  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (hasZone) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      return { kind: 'instant', timestampMs: parsed };
    }
    return { kind: 'none', timestampMs: realNowMs };
  }

  const naiveDateTime =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (naiveDateTime) {
    const year = Number(naiveDateTime[1]);
    const month = Number(naiveDateTime[2]);
    const day = Number(naiveDateTime[3]);
    const hour = Number(naiveDateTime[4]);
    const minute = Number(naiveDateTime[5]);
    const second = Number(naiveDateTime[6] ?? '0');
    if (!isValidCalendarDate(year, month, day)) {
      return { kind: 'none', timestampMs: realNowMs };
    }
    const ms = Date.UTC(year, month - 1, day, hour, minute, second) - ADDIS_OFFSET_MS;
    return { kind: 'instant', timestampMs: ms };
  }

  return { kind: 'none', timestampMs: realNowMs };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

export function getEffectiveNowMs(
  devDateOverride?: string | null,
  realNowMs: number = Date.now(),
): number {
  return resolveDevDateOverride(devDateOverride, realNowMs).timestampMs;
}

export function formatDayCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function renderMessageTemplate(template: string, day: number): string {
  if (!Number.isInteger(day) || day < 1 || day > CHALLENGE_TOTAL_DAYS) {
    throw new Error(`Day must be an integer between 1 and ${CHALLENGE_TOTAL_DAYS}. Received: ${day}`);
  }
  const daysLeft = CHALLENGE_TOTAL_DAYS - day;
  return template
    .replaceAll('{day}', String(day))
    .replaceAll('{daysLeft}', String(daysLeft));
}
