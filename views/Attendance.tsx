import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { authFetch, db } from '../services/persistence';
import { fetchCollectionStrict, invalidateCollections } from '../services/dataStore';
import { schoolService } from '../services/schoolService';
import {
  ATTENDANCE_POLICY,
  buildAttendancePeriodReport,
  computeAttendanceBreakdown,
  computeDailyAttendanceSummary,
  deduplicateAttendanceLogs,
  isNonWorkingDay,
  normalizeAttendanceDate,
  normalizeSession
} from '../services/attendanceService';
import { getLinkedChildrenForParent } from '../services/financeService';
import { buildAttendanceReportPdfBytes, downloadPdfBytes } from '../services/reportPdf';
import { formatTimingRestrictionMessage, isWithinTimingWindow } from '../services/timingConfig';
import { csvCell, formatSchoolDate, getAcademicYearForDate, getSchoolDateString } from '../services/formatters';
import { UserRole, Student, AttendanceLog, ProgramType } from '../types';
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  Clock,
  Save,
  Loader2,
  Search,
  History,
  User,
  ChevronLeft,
  ChevronRight,
  Users,
  Download,
  ClipboardList,
  Activity,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FileBarChart,
  Lock,
  Info,
  X
} from 'lucide-react';
import { ToastType } from '../components/Toast';
import { ChildSwitcher, DataStateBanner, TableSkeleton } from '../components/ui/StateViews';

interface AttendanceProps {
  role?: UserRole;
  currentUser?: any;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
  isOnline?: boolean;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];
const SESSIONS = ['Full Day', 'Morning', 'Afternoon'] as const;
const CALENDAR_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const PROGRAM_COLORS: Record<string, { dot: string; light: string; text: string; border: string }> = {
  'Little Seeds': { dot: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE' },
  'Curiosity Cubs': { dot: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080' },
  'Odyssey Owls': { dot: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2' },
  'Future Makers': { dot: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' }
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function buildMonthGrid(year: number, monthIndex: number): Array<{ dateStr: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1));
  const startOffset = firstDay.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const cells: Array<{ dateStr: string; day: number; inMonth: boolean }> = [];

  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(Date.UTC(year, monthIndex, 1 - startOffset + i));
    cells.push({
      dateStr: `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`,
      day: dt.getUTCDate(),
      inMonth: dt.getUTCMonth() === monthIndex
    });
  }
  return cells;
}

const SummaryStat = ({ icon: Icon, label, value, sub, accentColor, lightColor }: any) => (
  <div
    className="bg-white p-3.5 md:p-4 rounded-xl md:rounded-2xl flex items-center gap-3 min-w-0 relative overflow-hidden"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 2px 10px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-0.5 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="w-9 h-9 md:w-10 md:h-10 rounded-lg md:rounded-xl flex items-center justify-center shrink-0" style={{ background: lightColor }}>
      <Icon className="w-4 h-4 md:w-5 md:h-5" style={{ color: accentColor }} />
    </div>
    <div className="min-w-0">
      <p className="text-[9px] font-bold uppercase tracking-wider mb-0.5 leading-none truncate text-slate-400">{label}</p>
      <p className="text-base md:text-xl font-black leading-none truncate text-slate-900">{value}</p>
      {sub && <p className="text-[9px] font-semibold text-slate-400 mt-0.5 truncate">{sub}</p>}
    </div>
  </div>
);

const statusColors = {
  Present: { dot: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2', badge: '#4BC83A' },
  Absent: { dot: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE', badge: '#FF4B8B' },
  Late: { dot: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080', badge: '#FFB800' }
};

const getStatusStyle = (status: string | undefined) =>
  status === 'Present' ? statusColors.Present
    : status === 'Absent' ? statusColors.Absent
      : status === 'Late' ? statusColors.Late
        : { dot: '#CBD5E1', light: '#F8FAFC', text: '#64748B', border: '#E2E8F0', badge: '#94A3B8' };

export const Attendance: React.FC<AttendanceProps> = ({
  role,
  currentUser,
  showToast,
  selectedChildId,
  onSelectChild,
  isOnline = true
}) => {
  const todayStr = useMemo(() => getSchoolDateString(new Date()), []);
  const [activeTab, setActiveTab] = useState<'register' | 'calendar' | 'history'>('register');
  const [parentViewMode, setParentViewMode] = useState<'calendar' | 'ledger'>('calendar');
  const [date, setDate] = useState(todayStr);
  const [session, setSession] = useState<string>(ATTENDANCE_POLICY.defaultSession);
  const [correctionReason, setCorrectionReason] = useState('');
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return { year: y, month: m - 1 };
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(todayStr);
  const [students, setStudents] = useState<Student[]>([]);
  const [allLogs, setAllLogs] = useState<AttendanceLog[]>([]);
  const [allLeaves, setAllLeaves] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [attendanceState, setAttendanceState] = useState<Record<string, 'Present' | 'Absent' | 'Late' | undefined>>({});
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeProgram, setActiveProgram] = useState<'All' | ProgramType>('All');
  const [showReportModal, setShowReportModal] = useState(false);
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());
  const loadSeqRef = useRef(0);

  const isParent = role === UserRole.PARENT;
  const isTeacher = role === UserRole.TEACHER;
  const isAdmin = role === UserRole.ADMIN || role === UserRole.FOUNDER;
  const canManage = isAdmin || isTeacher;
  const teacherClass = (isTeacher && currentUser?.classAssigned) ? (currentUser.classAssigned as ProgramType) : undefined;

  const { uniqueLogs, duplicates } = useMemo(() => deduplicateAttendanceLogs(allLogs), [allLogs]);

  const hydrateRegisterState = useCallback((
    selectedDate: string,
    selectedSession: string,
    stds: Student[],
    uLogs: AttendanceLog[],
    leaves: any[]
  ) => {
    const normDate = normalizeAttendanceDate(selectedDate);
    const normSess = normalizeSession(selectedSession);
    const initial: Record<string, 'Present' | 'Absent' | 'Late' | undefined> = {};
    const existingForSlot = uLogs.filter(l => l.date === normDate && normalizeSession(l.session) === normSess);

    for (const s of stds) {
      const log = existingForSlot.find(l => l.studentId === s.id);
      if (log) {
        initial[s.id] = log.status;
      } else {
        const approvedLeave = leaves.find((lv: any) =>
          lv.studentId === s.id &&
          lv.status === 'Approved' &&
          normDate >= normalizeAttendanceDate(lv.startDate) &&
          normDate <= normalizeAttendanceDate(lv.endDate)
        );
        if (approvedLeave) initial[s.id] = 'Absent';
      }
    }
    setAttendanceState(initial);
  }, []);

  const loadData = useCallback(async (options?: { force?: boolean; silent?: boolean }) => {
    const seq = ++loadSeqRef.current;
    if (options?.silent) setIsRefreshing(true);
    setLoadError(null);
    try {
      const [stdsRes, logsRes, leavesRes] = await Promise.all([
        fetchCollectionStrict('students', { force: options?.force }),
        fetchCollectionStrict('attendanceLogs', { force: options?.force }),
        fetchCollectionStrict('leaveRequests', { force: options?.force })
      ]);
      if (seq !== loadSeqRef.current) return;

      if (teacherClass) setActiveProgram(teacherClass);
      const stds = stdsRes.data || [];
      const rawLogs = logsRes.data || [];
      const leaves = leavesRes.data || [];
      const { uniqueLogs: deduped } = deduplicateAttendanceLogs(rawLogs);

      setStudents(stds);
      setAllLogs(rawLogs);
      setAllLeaves(leaves);
      hydrateRegisterState(date, session, stds, deduped, leaves);
      setLastUpdated(logsRes.timestamp);
      setHasLoaded(true);

      // Load holidays non-blockingly via authenticated fetch
      authFetch('/api/holidays')
        .then(r => (r.ok ? r.json() : []))
        .then(rows => {
          if (Array.isArray(rows) && seq === loadSeqRef.current) {
            setHolidays(new Set(rows.map((h: any) => normalizeAttendanceDate(h.date)).filter(Boolean)));
          }
        }).catch(() => {});
    } catch (err: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err?.message || 'Could not load attendance data. Please retry.');
    } finally {
      if (seq === loadSeqRef.current) setIsRefreshing(false);
    }
  }, [date, session, teacherClass, hydrateRegisterState]);

  useEffect(() => {
    loadData({ force: false });
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['attendanceLogs', 'attendanceRecords', 'leaveRequests', 'students'].includes(col)) {
        invalidateCollections(['attendanceLogs', 'attendanceRecords', 'leaveRequests', 'students']);
        loadData({ force: true, silent: true });
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  useEffect(() => {
    if (hasLoaded) {
      hydrateRegisterState(date, session, students, uniqueLogs, allLeaves);
    }
  }, [date, session, hasLoaded, students, uniqueLogs, allLeaves, hydrateRegisterState]);

  const slotAlreadyRecorded = useMemo(() => {
    const normDate = normalizeAttendanceDate(date);
    const normSess = normalizeSession(session);
    return uniqueLogs.some(l => l.date === normDate && normalizeSession(l.session) === normSess);
  }, [uniqueLogs, date, session]);

  const handleSaveRegister = async () => {
    if (saving) return;
    const recordsToSave: Record<string, 'Present' | 'Absent' | 'Late'> = {};
    for (const studentId in attendanceState) {
      const status = attendanceState[studentId];
      if (!status) continue;
      const student = students.find(s => s.id === studentId);
      if (student && (activeProgram === 'All' || student.program === activeProgram)) {
        recordsToSave[studentId] = status;
      }
    }
    if (Object.keys(recordsToSave).length === 0) {
      showToast?.('Nothing to Save', 'info', 'Mark at least one student first.');
      return;
    }

    setSaving(true);
    try {
      await schoolService.markAttendance(date, recordsToSave, {
        session,
        reason: correctionReason.trim() || undefined,
        updatedBy: currentUser?.id
      });
      invalidateCollections(['attendanceLogs', 'attendanceRecords', 'students']);
      setCorrectionReason('');
      showToast?.('Attendance Saved', 'success', `${session} roll for ${formatSchoolDate(date)} saved.`);
      await loadData({ force: true, silent: true });
    } catch (err: any) {
      showToast?.('Error Saving', 'error', err?.message || 'Could not save attendance.');
    } finally {
      setSaving(false);
    }
  };

  const filteredStudents = useMemo(() =>
    students.filter(s => {
      const q = searchTerm.toLowerCase();
      const matchesSearch = !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q);
      const matchesProgram = activeProgram === 'All' || s.program === activeProgram;
      return matchesSearch && matchesProgram;
    }),
  [students, searchTerm, activeProgram]);

  const dailyRegisterStats = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    for (const s of filteredStudents) {
      const st = attendanceState[s.id];
      if (st === 'Present') present++;
      else if (st === 'Late') late++;
      else if (st === 'Absent') absent++;
    }
    const marked = present + late + absent;
    const unmarked = Math.max(0, filteredStudents.length - marked);
    return { total: filteredStudents.length, present, late, absent, marked, unmarked };
  }, [filteredStudents, attendanceState]);

  const historyList = useMemo(() => {
    const map = new Map<string, { date: string; session: string; present: number; late: number; absent: number }>();
    for (const log of uniqueLogs) {
      const sess = normalizeSession(log.session);
      const key = `${log.date}|${sess}`;
      if (!map.has(key)) map.set(key, { date: log.date, session: sess, present: 0, late: 0, absent: 0 });
      const entry = map.get(key)!;
      if (log.status === 'Present') entry.present++;
      else if (log.status === 'Late') entry.late++;
      else if (log.status === 'Absent') entry.absent++;
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60);
  }, [uniqueLogs]);

  const exportCsv = (rows: Array<Array<string | number | null>>, filename: string) => {
    const content = rows.map(r => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadDailyClassReport = (customDate?: string, customProgram?: string) => {
    const targetDate = normalizeAttendanceDate(customDate || date);
    const targetProgram = customProgram || activeProgram;
    const targetStudents = targetProgram === 'All' ? students : students.filter(s => s.program === targetProgram);
    const dayLogs = uniqueLogs.filter(l => l.date === targetDate);
    const headers = ['Student ID', 'Student Name', 'Class', 'Date', 'Session', 'Status'];
    const rows = targetStudents.map(s => {
      const log = dayLogs.find(l => l.studentId === s.id);
      return [s.id, s.name, s.program, formatSchoolDate(targetDate), log?.session || session, log ? log.status : 'Unmarked'];
    });
    exportCsv([headers, ...rows], `JOIS_Attendance_Daily_${targetProgram}_${targetDate}.csv`);
    showToast?.('Report Downloaded', 'success', `Daily report for ${formatSchoolDate(targetDate)} generated.`);
  };

  const downloadPeriodReport = (periodLabel: string, opts: { startDate?: string; endDate?: string; monthPrefix?: string }, targetProgram: string) => {
    const targetStudents = targetProgram === 'All' ? students : students.filter(s => s.program === targetProgram);
    const summaryRows = buildAttendancePeriodReport(targetStudents, uniqueLogs, { ...opts, holidays });
    const headers = ['Student ID', 'Student Name', 'Class', 'Sessions', 'Present', 'Late', 'Absent', 'Present %', 'Late %', 'Absent %', 'Rate (Late=Attended)'];
    const rows = summaryRows.map(r => [
      r.studentId, r.studentName, r.program, r.totalSessions,
      r.present, r.late, r.absent, `${r.presentPct}%`, `${r.latePct}%`, `${r.absentPct}%`, r.statusText
    ]);
    exportCsv([headers, ...rows], `JOIS_Attendance_${periodLabel}_${targetProgram}.csv`);
    showToast?.('Report Downloaded', 'success', `${periodLabel} report generated.`);
  };

  const downloadIndividualReport = (student: Student) => {
    const headers = ['Date', 'Session', 'Status'];
    const childLogs = uniqueLogs.filter(l => l.studentId === student.id);
    const rows = childLogs.map(l => [formatSchoolDate(l.date), normalizeSession(l.session), l.status]);
    exportCsv([headers, ...rows], `JOIS_Attendance_${student.id}.csv`);
    showToast?.('Report Downloaded', 'success', `History for ${student.name} generated.`);
  };

  const shiftCalendarMonth = (delta: number) => {
    setCalendarMonth(prev => {
      const nextDate = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: nextDate.getUTCFullYear(), month: nextDate.getUTCMonth() };
    });
  };

  const monthCells = useMemo(() => buildMonthGrid(calendarMonth.year, calendarMonth.month), [calendarMonth]);
  const monthLabel = useMemo(
    () => new Date(Date.UTC(calendarMonth.year, calendarMonth.month, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    [calendarMonth]
  );
  const activeMonthPrefix = `${calendarMonth.year}-${pad2(calendarMonth.month + 1)}`;

  const programStudents = useMemo(
    () => (activeProgram === 'All' ? students : students.filter(s => s.program === activeProgram)),
    [students, activeProgram]
  );

  const calendarDayMap = useMemo(() => {
    const allowedIds = new Set(programStudents.map(s => s.id));
    const map: Record<string, { present: number; absent: number; late: number; logs: Record<string, AttendanceLog['status']> }> = {};
    for (const log of uniqueLogs) {
      if (activeProgram !== 'All' && !allowedIds.has(log.studentId)) continue;
      if (!map[log.date]) map[log.date] = { present: 0, absent: 0, late: 0, logs: {} };
      map[log.date].logs[log.studentId] = log.status;
      if (log.status === 'Present') map[log.date].present++;
      else if (log.status === 'Late') map[log.date].late++;
      else if (log.status === 'Absent') map[log.date].absent++;
    }
    return map;
  }, [uniqueLogs, programStudents, activeProgram]);

  const monthBreakdown = useMemo(
    () => computeAttendanceBreakdown(uniqueLogs.filter(l => activeProgram === 'All' || programStudents.some(s => s.id === l.studentId)), {
      monthPrefix: activeMonthPrefix,
      holidays
    }),
    [uniqueLogs, activeProgram, programStudents, activeMonthPrefix, holidays]
  );

  if (!hasLoaded && !loadError) {
    return (
      <div className="p-4 md:p-8 max-w-6xl mx-auto">
        <TableSkeleton rows={6} />
      </div>
    );
  }

  /* ─── PARENT VIEW ───────────────────────────────────────────────────────── */
  if (isParent) {
    const linkedChildren = getLinkedChildrenForParent(currentUser, students);
    const myChild = linkedChildren.find(c => c.id === selectedChildId) || linkedChildren[0] || null;
    const childLogs = myChild ? uniqueLogs.filter(l => l.studentId === myChild.id) : [];
    const childLogByDate: Record<string, AttendanceLog> = {};
    for (const l of childLogs) childLogByDate[l.date] = l;

    const overallBreakdown = computeAttendanceBreakdown(childLogs, { holidays });
    const monthChildBreakdown = computeAttendanceBreakdown(childLogs, { monthPrefix: activeMonthPrefix, holidays });
    const selectedChildLog = childLogByDate[selectedCalendarDate];
    const selectedDateIsHoliday = isNonWorkingDay(selectedCalendarDate, holidays);

    return (
      <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-5 h-full overflow-y-auto no-scrollbar pb-24">
        <DataStateBanner
          isOffline={!isOnline}
          isRefreshing={isRefreshing}
          error={loadError}
          lastUpdated={lastUpdated}
          onRetry={() => loadData({ force: true })}
        />

        <div className={`rounded-xl px-4 py-2.5 border flex items-start gap-2 text-xs ${isWithinTimingWindow('attendance') ? 'bg-blue-50/70 border-blue-200 text-blue-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{formatTimingRestrictionMessage('attendance', role, { isActionBlocked: !isWithinTimingWindow('attendance') && !isAdmin })}</span>
        </div>

        <ChildSwitcher
          childrenList={linkedChildren}
          selectedChildId={myChild?.id || null}
          onSelect={(id) => onSelectChild?.(id)}
        />

        {!myChild ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-slate-200">
            <AlertTriangle className="w-10 h-10 mx-auto mb-2 text-amber-500" />
            <p className="text-sm font-black text-slate-900">No linked student profile found.</p>
          </div>
        ) : (
          <>
            <div className="bg-white p-5 md:p-7 rounded-2xl flex flex-wrap items-center gap-4 border border-slate-200">
              <img
                src={myChild.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${myChild.id}`}
                className="w-14 h-14 md:w-18 md:h-18 rounded-2xl object-cover border border-slate-200 shrink-0"
                alt={myChild.name}
              />
              <div className="flex-1 min-w-0">
                <h2 className="text-lg md:text-2xl font-black tracking-tight text-slate-900 truncate">{myChild.name}</h2>
                <p className="text-[11px] font-bold text-slate-400 mt-0.5">
                  {myChild.program} • Overall:{' '}
                  <span className="text-slate-700 font-black">
                    {overallBreakdown.hasData ? `${overallBreakdown.attendanceRate}% (${overallBreakdown.totalSessions} sessions)` : 'No attendance recorded'}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex p-1 rounded-xl bg-slate-100">
                  <button type="button" onClick={() => setParentViewMode('calendar')} className={`min-h-[38px] px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${parentViewMode === 'calendar' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>Calendar</button>
                  <button type="button" onClick={() => setParentViewMode('ledger')} className={`min-h-[38px] px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider ${parentViewMode === 'ledger' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>Ledger</button>
                </div>
                <button
                  type="button"
                  onClick={() => downloadIndividualReport(myChild)}
                  className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center bg-sky-50 text-sky-600 border border-sky-200"
                  aria-label="Download attendance history"
                >
                  <Download className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-2.5 flex items-center gap-2 text-[11px] font-semibold text-blue-800">
              <Info className="w-4 h-4 shrink-0" />
              <span>Attendance policy: Categories (Present / Late / Absent) are mutually exclusive and total 100%. Late arrivals count toward overall attendance rate. Sundays and holidays are excluded.</span>
            </div>

            {parentViewMode === 'calendar' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <SummaryStat icon={CheckCircle2} label="Present (Month)" value={monthChildBreakdown.hasData ? `${monthChildBreakdown.presentCount} (${monthChildBreakdown.presentPct}%)` : '—'} accentColor="#4BC83A" lightColor="#F0FBF0" />
                  <SummaryStat icon={Clock} label="Late (Month)" value={monthChildBreakdown.hasData ? `${monthChildBreakdown.lateCount} (${monthChildBreakdown.latePct}%)` : '—'} accentColor="#FFB800" lightColor="#FFFBEA" />
                  <SummaryStat icon={AlertCircle} label="Absent (Month)" value={monthChildBreakdown.hasData ? `${monthChildBreakdown.absentCount} (${monthChildBreakdown.absentPct}%)` : '—'} accentColor="#FF4B8B" lightColor="#FFF0F5" />
                  <SummaryStat icon={CalendarDays} label="Monthly Rate" value={monthChildBreakdown.hasData ? `${monthChildBreakdown.attendanceRate}%` : 'No data'} sub={monthChildBreakdown.hasData ? `${monthChildBreakdown.presentPct + monthChildBreakdown.latePct + monthChildBreakdown.absentPct}% total` : 'No attendance recorded'} accentColor="#3BB5F0" lightColor="#EEF8FE" />
                </div>

                <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <h3 className="text-base font-black text-slate-900">{monthLabel}</h3>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        {monthChildBreakdown.hasData ? `${monthChildBreakdown.totalSessions} recorded session(s)` : 'No attendance recorded for this month'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => shiftCalendarMonth(-1)} aria-label="Previous month" className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50"><ChevronLeft className="w-4 h-4" /></button>
                      <button type="button" onClick={() => shiftCalendarMonth(1)} aria-label="Next month" className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                  </div>

                  {!monthChildBreakdown.hasData && (
                    <div className="mb-4 p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-xs font-bold text-slate-500">
                      No attendance recorded for {monthLabel}.
                    </div>
                  )}

                  <div className="grid grid-cols-7 gap-1 sm:gap-2 mb-1.5">
                    {CALENDAR_WEEKDAYS.map(wd => (
                      <div key={wd} className="text-center text-[10px] font-black uppercase tracking-widest text-slate-400 py-1">{wd}</div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {monthCells.map(cell => {
                      const log = cell.inMonth ? childLogByDate[cell.dateStr] : undefined;
                      const sc = log ? getStatusStyle(log.status) : null;
                      const isSelected = cell.dateStr === selectedCalendarDate;
                      const isToday = cell.dateStr === todayStr;
                      const nonWorking = cell.inMonth && isNonWorkingDay(cell.dateStr, holidays);

                      return (
                        <button
                          key={cell.dateStr}
                          type="button"
                          disabled={!cell.inMonth}
                          onClick={() => cell.inMonth && setSelectedCalendarDate(cell.dateStr)}
                          className={`min-h-[54px] sm:min-h-[70px] p-1 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-all ${
                            !cell.inMonth ? 'opacity-20 bg-slate-50 border-transparent cursor-default'
                              : isSelected ? 'ring-2 ring-blue-500 border-blue-400'
                                : nonWorking && !log ? 'bg-slate-100/70 border-slate-100'
                                  : 'bg-white border-slate-100 hover:border-slate-300'
                          }`}
                          style={cell.inMonth && sc ? { background: sc.light, borderColor: isSelected ? '#3B82F6' : sc.border } : undefined}
                        >
                          <div className="flex items-center justify-between w-full gap-0.5">
                            <span className={`text-[11px] font-black ${isToday ? 'px-1 py-0.5 rounded bg-slate-900 text-white' : 'text-slate-700'}`}>{cell.day}</span>
                            {log && sc && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: sc.dot }} />}
                          </div>
                          {log && sc ? (
                            <span className="text-[8px] sm:text-[10px] font-black uppercase truncate" style={{ color: sc.text }}>{log.status}</span>
                          ) : nonWorking ? (
                            <span className="text-[8px] font-bold text-slate-400 hidden sm:block">Off</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected Date</p>
                      <p className="text-sm font-black text-slate-900">{formatSchoolDate(selectedCalendarDate)}</p>
                    </div>
                    {selectedChildLog ? (
                      <span className="px-3.5 py-1.5 rounded-full text-xs font-black uppercase text-white" style={{ background: getStatusStyle(selectedChildLog.status).badge }}>
                        {selectedChildLog.status} • {normalizeSession(selectedChildLog.session)}
                      </span>
                    ) : (
                      <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-500">
                        {selectedDateIsHoliday ? 'Holiday / Weekend' : 'No attendance recorded'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-sky-500" />
                    <h3 className="text-xs font-black uppercase tracking-widest text-slate-800">Attendance Ledger ({childLogs.length} unique sessions)</h3>
                  </div>
                </div>
                <div className="divide-y divide-slate-100">
                  {childLogs.length === 0 ? (
                    <div className="p-12 text-center">
                      <Activity className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                      <p className="font-bold text-xs text-slate-500">No attendance recorded</p>
                    </div>
                  ) : childLogs.map(log => {
                    const sc = getStatusStyle(log.status);
                    return (
                      <div key={log.id} className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: sc.light, border: `1.5px solid ${sc.border}` }}>
                            {log.status === 'Present' ? <CheckCircle2 className="w-4 h-4" style={{ color: sc.dot }} /> : <AlertCircle className="w-4 h-4" style={{ color: sc.dot }} />}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-slate-900">{formatSchoolDate(log.date)}</p>
                            <p className="text-[10px] font-bold uppercase text-slate-400">{normalizeSession(log.session)}</p>
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase text-white" style={{ background: sc.badge }}>{log.status}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  /* ─── ADMIN / TEACHER VIEW ──────────────────────────────────────────────── */
  const selectedDayInfo = calendarDayMap[selectedCalendarDate];
  const todayDailySummary = computeDailyAttendanceSummary(programStudents, uniqueLogs, date, session);

  return (
    <div className="w-full flex flex-col min-h-full pb-12 bg-slate-50">
      <div className="bg-white px-4 md:px-6 py-4 border-b border-slate-200">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 max-w-7xl mx-auto">
          <div className="flex p-1 rounded-xl bg-slate-100 w-full md:w-auto">
            {(['register', 'calendar', 'history'] as const).map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex-1 min-h-[40px] md:px-5 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
                  activeTab === tab ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                }`}
              >
                {tab === 'register' ? 'Mark Register' : tab === 'calendar' ? 'Calendar' : 'History'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            {teacherClass ? (
              <div className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-black uppercase shrink-0">
                <Lock className="w-3.5 h-3.5" /> {teacherClass}
              </div>
            ) : (
              <select
                aria-label="Filter by class"
                value={activeProgram}
                onChange={e => setActiveProgram(e.target.value as any)}
                className="min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
              >
                <option value="All">All Classes</option>
                {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => setShowReportModal(true)}
                className="min-h-[40px] flex items-center gap-1.5 px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest text-white bg-sky-500 hover:bg-sky-600 shrink-0"
              >
                <FileBarChart className="w-4 h-4" /> Reports
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto w-full px-4 md:px-6 pt-5 space-y-4">
        <DataStateBanner
          isOffline={!isOnline}
          isRefreshing={isRefreshing}
          error={loadError}
          lastUpdated={lastUpdated}
          onRetry={() => loadData({ force: true })}
        />

        <div className={`rounded-xl px-4 py-2.5 border flex items-start gap-2 text-xs ${isWithinTimingWindow('attendance') ? 'bg-blue-50/70 border-blue-200 text-blue-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{formatTimingRestrictionMessage('attendance', role, { isActionBlocked: !isWithinTimingWindow('attendance') && !isAdmin })}</span>
        </div>

        {isAdmin && duplicates.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-black">Detected {duplicates.length} legacy duplicate attendance slot(s) in the database.</p>
              <p className="text-[11px] font-medium text-amber-800 mt-0.5">
                Calculations automatically deduplicate by (student, date, session) keeping the latest record. No database rows were deleted automatically — review via migration script before adding the UNIQUE constraint.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'register' ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <SummaryStat icon={Users} label="Enrolled" value={dailyRegisterStats.total} accentColor="#3BB5F0" lightColor="#EEF8FE" />
              <SummaryStat icon={CheckCircle2} label="Present" value={dailyRegisterStats.present} accentColor="#4BC83A" lightColor="#F0FBF0" />
              <SummaryStat icon={Clock} label="Late" value={dailyRegisterStats.late} accentColor="#FFB800" lightColor="#FFFBEA" />
              <SummaryStat icon={AlertCircle} label="Absent" value={dailyRegisterStats.absent} accentColor="#FF4B8B" lightColor="#FFF0F5" />
              <SummaryStat icon={Info} label="Unmarked" value={dailyRegisterStats.unmarked} sub={todayDailySummary.hasData ? 'Not saved yet' : 'No attendance recorded'} accentColor="#64748B" lightColor="#F1F5F9" />
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="date"
                  aria-label="Attendance date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50"
                />
                <select
                  aria-label="Attendance session"
                  value={session}
                  onChange={e => setSession(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50"
                >
                  {SESSIONS.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                {slotAlreadyRecorded && (
                  <input
                    type="text"
                    placeholder="Reason for correction (audit log)..."
                    value={correctionReason}
                    onChange={e => setCorrectionReason(e.target.value)}
                    className="min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border border-amber-300 bg-amber-50/60 w-full sm:w-64"
                  />
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-48">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search student..."
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveRegister}
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-2 text-white bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 shrink-0"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {slotAlreadyRecorded ? 'Update' : 'Save Roll'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  if (selectedStudents.size === filteredStudents.length) setSelectedStudents(new Set());
                  else setSelectedStudents(new Set(filteredStudents.map(s => s.id)));
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg text-[10px] font-black uppercase bg-slate-100 text-slate-700"
              >
                {selectedStudents.size === filteredStudents.length && filteredStudents.length > 0 ? 'Deselect All' : 'Select All'}
              </button>
              {(['Present', 'Absent', 'Late'] as const).map(opt => (
                <button
                  key={opt}
                  type="button"
                  disabled={selectedStudents.size === 0}
                  onClick={() => {
                    setAttendanceState(prev => {
                      const next = { ...prev };
                      selectedStudents.forEach(id => (next[id] = opt));
                      return next;
                    });
                    setSelectedStudents(new Set());
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg text-[10px] font-black uppercase disabled:opacity-40"
                  style={{ background: statusColors[opt].light, color: statusColors[opt].text }}
                >
                  Mark {opt}
                </button>
              ))}
              <span className="ml-auto text-[10px] font-bold text-slate-400 px-2">{selectedStudents.size} selected</span>
            </div>

            <div className="bg-white rounded-2xl p-3 md:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 border border-slate-200">
              {filteredStudents.length === 0 ? (
                <div className="col-span-full py-12 text-center text-xs font-bold text-slate-400">No students match the filter</div>
              ) : filteredStudents.map(s => {
                const isSelected = selectedStudents.has(s.id);
                const status = attendanceState[s.id];
                const sc = getStatusStyle(status);
                const pc = PROGRAM_COLORS[s.program] ?? PROGRAM_COLORS['Little Seeds'];
                return (
                  <div
                    key={s.id}
                    onClick={() => {
                      const next = new Set(selectedStudents);
                      if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                      setSelectedStudents(next);
                    }}
                    className="p-3.5 rounded-2xl cursor-pointer transition-all space-y-3"
                    style={{ border: `2px solid ${isSelected ? '#3BB5F0' : sc.border}`, background: isSelected ? '#EEF8FE' : sc.light }}
                  >
                    <div className="flex items-center gap-3">
                      <img src={s.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.id}`} alt={s.name} className="w-11 h-11 rounded-full object-cover border-2 border-white shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-slate-900 truncate">{s.name}</p>
                        <p className="text-[10px] font-bold truncate" style={{ color: pc.text }}>{s.program} • {s.id}</p>
                      </div>
                      <span className="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0" style={isSelected ? { background: '#3BB5F0', borderColor: '#3BB5F0' } : { background: '#fff', borderColor: '#CBD5E1' }}>
                        {isSelected && <Check className="w-3 h-3 text-white" />}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5" onClick={e => e.stopPropagation()}>
                      {(['Present', 'Late', 'Absent'] as const).map(opt => {
                        const activeOpt = status === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setAttendanceState(prev => ({ ...prev, [s.id]: opt }))}
                            className="min-h-[40px] rounded-xl text-[11px] font-black transition-all"
                            style={activeOpt ? { background: statusColors[opt].badge, color: '#fff' } : { background: '#fff', color: '#64748B', border: '1px solid #E2E8F0' }}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : activeTab === 'calendar' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <SummaryStat icon={CheckCircle2} label="Present" value={monthBreakdown.hasData ? `${monthBreakdown.presentCount} (${monthBreakdown.presentPct}%)` : '—'} accentColor="#4BC83A" lightColor="#F0FBF0" />
              <SummaryStat icon={Clock} label="Late" value={monthBreakdown.hasData ? `${monthBreakdown.lateCount} (${monthBreakdown.latePct}%)` : '—'} accentColor="#FFB800" lightColor="#FFFBEA" />
              <SummaryStat icon={AlertCircle} label="Absent" value={monthBreakdown.hasData ? `${monthBreakdown.absentCount} (${monthBreakdown.absentPct}%)` : '—'} accentColor="#FF4B8B" lightColor="#FFF0F5" />
              <SummaryStat icon={CalendarDays} label="Month Rate" value={monthBreakdown.hasData ? `${monthBreakdown.attendanceRate}%` : 'No data'} sub={monthBreakdown.hasData ? `${monthBreakdown.totalSessions} entries (100% split)` : 'No attendance recorded'} accentColor="#3BB5F0" lightColor="#EEF8FE" />
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-base font-black text-slate-900">{monthLabel}</h3>
                  <p className="text-[10px] font-bold uppercase text-slate-400">{activeProgram === 'All' ? 'All Classes' : activeProgram}</p>
                </div>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => shiftCalendarMonth(-1)} className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 flex items-center justify-center"><ChevronLeft className="w-4 h-4" /></button>
                  <button type="button" onClick={() => shiftCalendarMonth(1)} className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 flex items-center justify-center"><ChevronRight className="w-4 h-4" /></button>
                </div>
              </div>

              {!monthBreakdown.hasData && (
                <div className="mb-4 p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-xs font-bold text-slate-500">
                  No attendance recorded for {monthLabel}.
                </div>
              )}

              <div className="grid grid-cols-7 gap-1 sm:gap-2 mb-1.5">
                {CALENDAR_WEEKDAYS.map(wd => <div key={wd} className="text-center text-[10px] font-black uppercase text-slate-400 py-1">{wd}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1 sm:gap-2">
                {monthCells.map(cell => {
                  const summary = cell.inMonth ? calendarDayMap[cell.dateStr] : undefined;
                  const marked = summary ? summary.present + summary.late + summary.absent : 0;
                  const isSelected = cell.dateStr === selectedCalendarDate;
                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      disabled={!cell.inMonth}
                      onClick={() => cell.inMonth && setSelectedCalendarDate(cell.dateStr)}
                      className={`min-h-[60px] sm:min-h-[76px] p-1 sm:p-2 rounded-xl border text-left flex flex-col justify-between ${
                        !cell.inMonth ? 'opacity-20 border-transparent'
                          : isSelected ? 'ring-2 ring-blue-500 border-blue-400 bg-blue-50/40'
                            : marked > 0 ? 'bg-white border-slate-200' : 'bg-slate-50/60 border-slate-100'
                      }`}
                    >
                      <span className="text-[11px] font-black text-slate-700">{cell.day}</span>
                      {marked > 0 ? (
                        <div className="flex flex-wrap gap-0.5">
                          <span className="text-[8px] font-black px-1 rounded bg-emerald-50 text-emerald-700">P:{summary!.present}</span>
                          {summary!.late > 0 && <span className="text-[8px] font-black px-1 rounded bg-amber-50 text-amber-700">L:{summary!.late}</span>}
                          {summary!.absent > 0 && <span className="text-[8px] font-black px-1 rounded bg-rose-50 text-rose-700">A:{summary!.absent}</span>}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase text-slate-400">Selected Date</p>
                  <p className="text-sm font-black text-slate-900">{formatSchoolDate(selectedCalendarDate)}</p>
                  <p className="text-xs text-slate-500">
                    {selectedDayInfo
                      ? `${selectedDayInfo.present} Present • ${selectedDayInfo.late} Late • ${selectedDayInfo.absent} Absent`
                      : 'No attendance recorded'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => downloadDailyClassReport(selectedCalendarDate)} className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5"><Download className="w-3.5 h-3.5" /> Export Day</button>
                  <button type="button" onClick={() => { setDate(selectedCalendarDate); setActiveTab('register'); }} className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black uppercase">Edit Register</button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-500" />
              <h3 className="font-black text-xs uppercase tracking-widest text-slate-800">Attendance Archive (Deduplicated)</h3>
            </div>
            {historyList.length === 0 ? (
              <div className="py-16 text-center text-xs font-bold text-slate-400">No attendance recorded yet</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b border-slate-100">
                    <tr>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400">Date</th>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400">Session</th>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400 text-center">Present</th>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400 text-center">Late</th>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400 text-center">Absent</th>
                      <th className="px-5 py-3 text-[10px] font-black uppercase text-slate-400 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {historyList.map(rec => (
                      <tr key={`${rec.date}|${rec.session}`} className="hover:bg-slate-50">
                        <td className="px-5 py-3.5 text-sm font-bold text-slate-900">{formatSchoolDate(rec.date)}</td>
                        <td className="px-5 py-3.5 text-xs font-bold text-slate-500">{rec.session}</td>
                        <td className="px-5 py-3.5 text-center"><span className="px-2.5 py-1 rounded-full text-xs font-black bg-emerald-50 text-emerald-700">{rec.present}</span></td>
                        <td className="px-5 py-3.5 text-center"><span className="px-2.5 py-1 rounded-full text-xs font-black bg-amber-50 text-amber-700">{rec.late}</span></td>
                        <td className="px-5 py-3.5 text-center"><span className="px-2.5 py-1 rounded-full text-xs font-black bg-rose-50 text-rose-700">{rec.absent}</span></td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <button type="button" onClick={() => downloadDailyClassReport(rec.date)} className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-black uppercase mr-1.5">CSV</button>
                          <button type="button" onClick={() => { setDate(rec.date); setSession(rec.session); setActiveTab('register'); }} className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[10px] font-black uppercase">Edit</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {showReportModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-xl font-black text-slate-900">Attendance Reports</h3>
                <p className="text-[10px] font-bold uppercase text-slate-400">Daily, Weekly, Monthly & Academic Year CSV</p>
              </div>
              <button onClick={() => setShowReportModal(false)} className="min-w-[40px] min-h-[40px] rounded-xl bg-rose-50 text-rose-500 flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>

            <button
              type="button"
              onClick={() => downloadDailyClassReport(date, activeProgram)}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-black uppercase tracking-wider flex items-center justify-between"
            >
              <span className="flex items-center gap-2"><CalendarIcon className="w-4 h-4" /> Daily Report ({formatSchoolDate(date)})</span>
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                const end = todayStr;
                const d = new Date(`${todayStr}T00:00:00Z`);
                d.setUTCDate(d.getUTCDate() - 6);
                const start = d.toISOString().slice(0, 10);
                downloadPeriodReport(`Weekly_${start}_to_${end}`, { startDate: start, endDate: end }, activeProgram);
              }}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-black uppercase tracking-wider flex items-center justify-between"
            >
              <span className="flex items-center gap-2"><CalendarDays className="w-4 h-4" /> Weekly Report (Last 7 Days)</span>
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => downloadPeriodReport(`Monthly_${activeMonthPrefix}`, { monthPrefix: activeMonthPrefix }, activeProgram)}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-black uppercase tracking-wider flex items-center justify-between"
            >
              <span className="flex items-center gap-2"><FileBarChart className="w-4 h-4" /> Monthly Report ({monthLabel})</span>
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                try {
                  const targetStudents = activeProgram === 'All' ? students : students.filter(s => s.program === activeProgram);
                  const bytes = buildAttendanceReportPdfBytes(
                    targetStudents,
                    uniqueLogs,
                    `Monthly Attendance — ${monthLabel}`,
                    `Class: ${activeProgram} | Deduplicated sessions`,
                    activeMonthPrefix
                  );
                  downloadPdfBytes(bytes, `JOIS_Attendance_${activeProgram}_${activeMonthPrefix}.pdf`);
                  showToast?.('PDF Report Downloaded', 'success', `Attendance PDF for ${monthLabel} saved.`);
                } catch (err: any) {
                  showToast?.('PDF Failed', 'error', err?.message || 'Could not generate attendance PDF.');
                }
              }}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-black uppercase tracking-wider flex items-center justify-between"
            >
              <span className="flex items-center gap-2"><FileBarChart className="w-4 h-4" /> Monthly PDF Summary ({monthLabel})</span>
              <Download className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                const ay = getAcademicYearForDate(todayStr);
                const startYr = parseInt(ay.split('-')[0], 10);
                downloadPeriodReport(`AY_${ay}`, { startDate: `${startYr}-04-01`, endDate: `${startYr + 1}-03-31` }, activeProgram);
              }}
              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-violet-50 border border-violet-200 text-violet-800 text-xs font-black uppercase tracking-wider flex items-center justify-between"
            >
              <span className="flex items-center gap-2"><User className="w-4 h-4" /> Academic Year Report ({getAcademicYearForDate(todayStr)})</span>
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
