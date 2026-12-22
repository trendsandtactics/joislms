/**
 * Configured JOIS LMS Timing Windows & Descriptive Restriction Messages.
 * Always includes start time, end time, applicable days, role, and next permitted window.
 */

export type TimingWindowKey = 'attendance' | 'academics' | 'leave' | 'documents' | 'communication';

export interface TimingWindowSpec {
  key: TimingWindowKey;
  label: string;
  startTime: string; // e.g. '08:30 AM'
  endTime: string;   // e.g. '10:30 AM'
  days: string;      // e.g. 'Monday – Saturday'
  startMinutes: number; // minutes from midnight IST
  endMinutes: number;
  allowedWeekdays: number[]; // 0=Sun..6=Sat
  appliesToRoles: string[];
  adminOverrideAllowed: boolean;
}

export const SCHOOL_TIMING_WINDOWS: Record<TimingWindowKey, TimingWindowSpec> = {
  attendance: {
    key: 'attendance',
    label: 'Daily Attendance Roll Call',
    startTime: '08:30 AM',
    endTime: '10:30 AM',
    days: 'Monday – Saturday',
    startMinutes: 8 * 60 + 30,
    endMinutes: 10 * 60 + 30,
    allowedWeekdays: [1, 2, 3, 4, 5, 6],
    appliesToRoles: ['Teacher'],
    adminOverrideAllowed: true
  },
  academics: {
    key: 'academics',
    label: 'Classroom & Timetable Schedule',
    startTime: '09:00 AM',
    endTime: '03:30 PM',
    days: 'Monday – Saturday',
    startMinutes: 9 * 60,
    endMinutes: 15 * 60 + 30,
    allowedWeekdays: [1, 2, 3, 4, 5, 6],
    appliesToRoles: ['Teacher', 'Parent'],
    adminOverrideAllowed: true
  },
  leave: {
    key: 'leave',
    label: 'Leave Request Review Desk',
    startTime: '08:00 AM',
    endTime: '05:00 PM',
    days: 'Monday – Saturday',
    startMinutes: 8 * 60,
    endMinutes: 17 * 60,
    allowedWeekdays: [1, 2, 3, 4, 5, 6],
    appliesToRoles: ['Teacher', 'Parent', 'Staff'],
    adminOverrideAllowed: true
  },
  documents: {
    key: 'documents',
    label: 'Document Verification & Issuance',
    startTime: '09:30 AM',
    endTime: '03:00 PM',
    days: 'Monday – Friday',
    startMinutes: 9 * 60 + 30,
    endMinutes: 15 * 60,
    allowedWeekdays: [1, 2, 3, 4, 5],
    appliesToRoles: ['Parent', 'Teacher'],
    adminOverrideAllowed: true
  },
  communication: {
    key: 'communication',
    label: 'School Office Messaging Hours',
    startTime: '09:00 AM',
    endTime: '04:00 PM',
    days: 'Monday – Saturday',
    startMinutes: 9 * 60,
    endMinutes: 16 * 60,
    allowedWeekdays: [1, 2, 3, 4, 5, 6],
    appliesToRoles: ['Parent'],
    adminOverrideAllowed: true
  }
};

export function formatTimingWindowSummary(key: TimingWindowKey): string {
  const spec = SCHOOL_TIMING_WINDOWS[key];
  return `${spec.startTime} – ${spec.endTime} (${spec.days}, IST)`;
}

export function isWithinTimingWindow(key: TimingWindowKey, now: Date = new Date()): boolean {
  const spec = SCHOOL_TIMING_WINDOWS[key];
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(now);
    const wd = parts.find(p => p.type === 'weekday')?.value || '';
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const dayNum = map[wd] ?? now.getDay();
    const h = Number(parts.find(p => p.type === 'hour')?.value || 0) % 24;
    const m = Number(parts.find(p => p.type === 'minute')?.value || 0);
    const mins = h * 60 + m;
    return spec.allowedWeekdays.includes(dayNum) && mins >= spec.startMinutes && mins <= spec.endMinutes;
  } catch {
    return true;
  }
}

export function formatTimingRestrictionMessage(
  key: TimingWindowKey,
  role?: string,
  options?: { isActionBlocked?: boolean }
): string {
  const spec = SCHOOL_TIMING_WINDOWS[key];
  const roleLabel = role || 'your role';
  const base = `${spec.label} permitted slot: ${spec.startTime} – ${spec.endTime}, ${spec.days} (IST).`;
  if (options?.isActionBlocked) {
    return `This action is currently outside the scheduled window for ${roleLabel}. ${base} Please retry during ${spec.startTime} – ${spec.endTime} (${spec.days})${spec.adminOverrideAllowed ? ', or contact an Admin for an override' : ''}.`;
  }
  return `${base} Applies to: ${spec.appliesToRoles.join(', ')}.${spec.adminOverrideAllowed ? ' Admins may process outside this window with audit tracking.' : ''}`;
}
