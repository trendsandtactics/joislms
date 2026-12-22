/**
 * Authoritative Attendance Calculation & Deduplication Service.
 *
 * ATTENDANCE POLICY (Documented & Consistent Across All Modules):
 * - Categories are strictly mutually exclusive: Present | Late | Absent.
 * - Breakdown percentages use the Largest Remainder Method (Hamilton's method)
 *   so Present% + Late% + Absent% ALWAYS equals 100% whenever totalSessions > 0.
 * - Attendance Rate counts Late as attended (`countLateAsAttended = true`),
 *   meaning Attendance Rate = ((Present + Late) / Total Recorded Sessions) * 100.
 *   (School admins may inspect exact Present vs Late counts separately.)
 * - Weekends (Sunday) and configured school holidays are excluded from working-day counts.
 * - Unmarked days are NEVER treated as Absent and NEVER default to 100%.
 * - When there are 0 recorded sessions, rate is `null` and display label is
 *   "No attendance recorded".
 * - All dates use Asia/Kolkata (IST) calendar days.
 */

import type { AttendanceLog, Student } from '../types';
import { getSchoolDateString } from './formatters.ts';

export const ATTENDANCE_POLICY = {
  countLateAsAttended: true,
  defaultSession: 'Full Day',
  timezone: 'Asia/Kolkata',
  nonWorkingWeekdays: [0] // Sunday = 0
} as const;

export interface AttendanceBreakdown {
  totalSessions: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  // Mutually exclusive integer percentages summing to 100 when totalSessions > 0
  presentPct: number;
  latePct: number;
  absentPct: number;
  // Attendance rate per policy (null when totalSessions === 0; NEVER defaults to 100!)
  attendanceRate: number | null;
  attendanceRateRounded: number | null;
  hasData: boolean;
  displayLabel: string;
  duplicateCount: number;
}

export interface DuplicateAttendanceEntry {
  key: string;
  studentId: string;
  date: string;
  session: string;
  logIds: string[];
  statuses: string[];
  keptLogId: string;
}

/** Round percentages using Largest Remainder Method so non-empty arrays ALWAYS sum to 100. */
export function roundPercentagesTo100(counts: [number, number, number]): [number, number, number] {
  const total = counts[0] + counts[1] + counts[2];
  if (total <= 0) return [0, 0, 0];

  const exact = counts.map(c => (c / total) * 100);
  const floored = exact.map(v => Math.floor(v));
  const remainders = exact.map((v, i) => ({ idx: i, rem: v - floored[i] }));
  let deficit = 100 - (floored[0] + floored[1] + floored[2]);

  remainders.sort((a, b) => b.rem - a.rem || a.idx - b.idx);
  for (let i = 0; i < deficit; i++) {
    floored[remainders[i % 3].idx] += 1;
  }
  return [floored[0], floored[1], floored[2]];
}

export function normalizeAttendanceDate(dateValue?: string | Date | null): string {
  return getSchoolDateString(dateValue || '');
}

export function normalizeSession(session?: string | null): string {
  const s = String(session || '').trim();
  return s || ATTENDANCE_POLICY.defaultSession;
}

/**
 * Deduplicate logs by (studentId, date, session), preserving the latest record
 * while returning a full report of detected duplicates (never mutating DB rows).
 */
export function deduplicateAttendanceLogs(logs: AttendanceLog[]): {
  uniqueLogs: AttendanceLog[];
  duplicates: DuplicateAttendanceEntry[];
} {
  const groups = new Map<string, AttendanceLog[]>();
  for (const log of logs || []) {
    if (!log || !log.studentId || !log.date) continue;
    const d = normalizeAttendanceDate(log.date);
    if (!d) continue;
    const session = normalizeSession(log.session);
    const key = `${log.studentId}|${d}|${session}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ ...log, date: d, session });
  }

  const uniqueLogs: AttendanceLog[] = [];
  const duplicates: DuplicateAttendanceEntry[] = [];

  for (const [key, list] of groups.entries()) {
    // Keep the latest record (by updatedAt/createdAt/id timestamp)
    const sorted = [...list].sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
      if (ta !== tb) return ta - tb;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
    const winner = sorted[sorted.length - 1];
    uniqueLogs.push(winner);

    if (sorted.length > 1) {
      duplicates.push({
        key,
        studentId: winner.studentId,
        date: winner.date,
        session: winner.session || ATTENDANCE_POLICY.defaultSession,
        logIds: sorted.map(l => l.id),
        statuses: sorted.map(l => l.status),
        keptLogId: winner.id
      });
    }
  }

  uniqueLogs.sort((a, b) => b.date.localeCompare(a.date) || String(a.studentId).localeCompare(String(b.studentId)));
  return { uniqueLogs, duplicates };
}

/**
 * Compute authoritative, mutually exclusive attendance breakdown from raw logs.
 */
export function computeAttendanceBreakdown(
  logs: AttendanceLog[],
  options?: {
    studentId?: string;
    monthPrefix?: string; // e.g. '2026-12'
    startDate?: string;
    endDate?: string;
    holidays?: Set<string>;
    excludeNonWorkingDays?: boolean;
    countLateAsAttended?: boolean;
  }
): AttendanceBreakdown {
  const countLateAsAttended = options?.countLateAsAttended ?? ATTENDANCE_POLICY.countLateAsAttended;
  const excludeNonWorking = options?.excludeNonWorkingDays ?? false;
  const holidays = options?.holidays;

  const { uniqueLogs, duplicates } = deduplicateAttendanceLogs(logs);

  const filtered = uniqueLogs.filter(log => {
    if (options?.studentId && log.studentId !== options.studentId) return false;
    if (options?.monthPrefix && !log.date.startsWith(options.monthPrefix)) return false;
    if (options?.startDate && log.date < options.startDate) return false;
    if (options?.endDate && log.date > options.endDate) return false;
    if (holidays?.has(log.date)) return false;
    if (excludeNonWorking && isNonWorkingDay(log.date, holidays)) return false;
    return true;
  });

  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;

  for (const log of filtered) {
    const s = String(log.status || '').trim().toLowerCase();
    if (s === 'present') presentCount++;
    else if (s === 'late') lateCount++;
    else if (s === 'absent') absentCount++;
  }

  const totalSessions = presentCount + lateCount + absentCount;
  const filteredDupCount = duplicates.filter(d => {
    if (options?.studentId && d.studentId !== options.studentId) return false;
    if (options?.monthPrefix && !d.date.startsWith(options.monthPrefix)) return false;
    return true;
  }).length;

  if (totalSessions === 0) {
    return {
      totalSessions: 0,
      presentCount: 0,
      lateCount: 0,
      absentCount: 0,
      presentPct: 0,
      latePct: 0,
      absentPct: 0,
      attendanceRate: null,
      attendanceRateRounded: null,
      hasData: false,
      displayLabel: 'No attendance recorded',
      duplicateCount: filteredDupCount
    };
  }

  const [presentPct, latePct, absentPct] = roundPercentagesTo100([presentCount, lateCount, absentCount]);
  const attendedCount = presentCount + (countLateAsAttended ? lateCount : 0);
  const attendanceRate = Math.round((attendedCount / totalSessions) * 1000) / 10;

  return {
    totalSessions,
    presentCount,
    lateCount,
    absentCount,
    presentPct,
    latePct,
    absentPct,
    attendanceRate,
    attendanceRateRounded: Math.round(attendanceRate),
    hasData: true,
    displayLabel: `${Math.round(attendanceRate)}%`,
    duplicateCount: filteredDupCount
  };
}

/** Check whether a YYYY-MM-DD date falls on a non-working weekday (Sunday) or configured holiday. */
export function isNonWorkingDay(dateStr: string, holidays?: Set<string>): boolean {
  const ds = normalizeAttendanceDate(dateStr);
  if (!ds) return false;
  if (holidays?.has(ds)) return true;
  const [y, m, d] = ds.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (ATTENDANCE_POLICY.nonWorkingWeekdays as readonly number[]).includes(dow);
}

/** Compute today's school/class attendance & unmarked count distinctly. */
export function computeDailyAttendanceSummary(
  students: Student[],
  logs: AttendanceLog[],
  dateStr: string = getSchoolDateString(new Date()),
  session?: string
) {
  const { uniqueLogs } = deduplicateAttendanceLogs(logs);
  const studentIds = new Set((students || []).map(s => s.id));
  const targetSession = session ? normalizeSession(session) : null;

  const dayLogs = uniqueLogs.filter(
    l => l.date === dateStr && studentIds.has(l.studentId) && (!targetSession || normalizeSession(l.session) === targetSession)
  );

  // If no session filter, pick latest per student for that date
  const latestByStudent = new Map<string, AttendanceLog>();
  for (const l of dayLogs) {
    latestByStudent.set(l.studentId, l);
  }

  let present = 0;
  let late = 0;
  let absent = 0;
  for (const l of latestByStudent.values()) {
    if (l.status === 'Present') present++;
    else if (l.status === 'Late') late++;
    else if (l.status === 'Absent') absent++;
  }

  const marked = present + late + absent;
  const totalStudents = studentIds.size;
  const unmarked = Math.max(0, totalStudents - marked);
  const rate = marked > 0 ? Math.round(((present + late) / marked) * 1000) / 10 : null;

  return {
    date: dateStr,
    totalStudents,
    marked,
    unmarked,
    present,
    late,
    absent,
    rate,
    hasData: marked > 0
  };
}

/** Deterministic unique log ID for (date, studentId, session) preventing accidental duplicate rows. */
export function buildAttendanceLogId(date: string, studentId: string, session: string = ATTENDANCE_POLICY.defaultSession): string {
  const cleanDate = normalizeAttendanceDate(date);
  const cleanSession = normalizeSession(session).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  if (!cleanSession || cleanSession === 'full-day') {
    return `AL-${cleanDate}-${studentId}`;
  }
  return `AL-${cleanDate}-${cleanSession}-${studentId}`;
}

/** Build period report rows for weekly / monthly / academic-year export. */
export function buildAttendancePeriodReport(
  students: Student[],
  logs: AttendanceLog[],
  options: { startDate?: string; endDate?: string; monthPrefix?: string; holidays?: Set<string> }
) {
  return (students || []).map(stu => {
    const breakdown = computeAttendanceBreakdown(logs, {
      studentId: stu.id,
      ...options
    });
    return {
      studentId: stu.id,
      studentName: stu.name,
      program: stu.program,
      totalSessions: breakdown.totalSessions,
      present: breakdown.presentCount,
      late: breakdown.lateCount,
      absent: breakdown.absentCount,
      presentPct: breakdown.presentPct,
      latePct: breakdown.latePct,
      absentPct: breakdown.absentPct,
      attendanceRate: breakdown.attendanceRate,
      statusText: breakdown.hasData ? `${breakdown.attendanceRate}%` : 'No attendance recorded'
    };
  });
}
