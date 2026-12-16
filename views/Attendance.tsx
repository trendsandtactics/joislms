import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { db } from '../services/persistence';
import { schoolService } from '../services/schoolService';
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
  Filter,
  CheckCircle2,
  AlertCircle,
  FileBarChart,
  Lock,
  X
} from 'lucide-react';
import { getMyChild } from '../data/mockData';
import { ToastType } from '../components/Toast';

interface AttendanceProps {
  role?: UserRole;
  currentUser?: any;
  showToast?: (title: string, type: ToastType, description?: string) => void;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];

const PROGRAM_COLORS: Record<string, { dot: string; light: string; text: string; border: string }> = {
  'Little Seeds': { dot: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE' },
  'Curiosity Cubs': { dot: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080' },
  'Odyssey Owls': { dot: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2' },
  'Future Makers': { dot: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' },
};

const CALENDAR_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function toLocalDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function buildMonthGrid(year: number, monthIndex: number): Array<{ dateStr: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(year, monthIndex, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const cells: Array<{ dateStr: string; day: number; inMonth: boolean }> = [];

  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(year, monthIndex, 1 - startOffset + i);
    cells.push({
      dateStr: toLocalDateStr(dt),
      day: dt.getDate(),
      inMonth: dt.getMonth() === monthIndex
    });
  }
  return cells;
}

const SummaryStat = ({ icon: Icon, label, value, accentColor, lightColor }: any) => (
  <div
    className="bg-white p-3.5 md:p-4 rounded-xl md:rounded-2xl flex items-center gap-3 md:gap-4 shrink-0 flex-1 min-w-[125px] md:min-w-[150px] relative overflow-hidden"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 2px 10px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-0.5 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="w-9 h-9 md:w-10 md:h-10 rounded-lg md:rounded-xl flex items-center justify-center shrink-0" style={{ background: lightColor }}>
      <Icon className="w-4 h-4 md:w-5 md:h-5" style={{ color: accentColor }} />
    </div>
    <div className="min-w-0">
      <p className="text-[8px] md:text-[10px] font-bold uppercase tracking-wider mb-0.5 leading-none truncate" style={{ color: '#9AA5B4' }}>{label}</p>
      <p className="text-base md:text-xl font-black leading-none truncate" style={{ color: '#1A2340' }}>{value}</p>
    </div>
  </div>
);

export const Attendance: React.FC<AttendanceProps> = ({ role, currentUser, showToast }) => {
  const todayStr = useMemo(() => toLocalDateStr(new Date()), []);
  const [activeTab, setActiveTab] = useState<'register' | 'calendar' | 'history'>('register');
  const [parentViewMode, setParentViewMode] = useState<'calendar' | 'ledger'>('calendar');
  const [date, setDate] = useState(todayStr);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(todayStr);
  const [students, setStudents] = useState<Student[]>([]);
  const [attendanceState, setAttendanceState] = useState<Record<string, 'Present' | 'Absent' | 'Late' | undefined>>({});
  const [allLogs, setAllLogs] = useState<AttendanceLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeProgram, setActiveProgram] = useState<'All' | ProgramType>('All');
  const [showReportModal, setShowReportModal] = useState(false);
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());

  const isParent = role === UserRole.PARENT;
  const isTeacher = role === UserRole.TEACHER;
  const isAdmin = role === UserRole.ADMIN;
  const isFounder = role === UserRole.FOUNDER;
  const canManage = isAdmin || isFounder || isTeacher;
  const teacherClass = (isTeacher && currentUser?.classAssigned) ? (currentUser.classAssigned as ProgramType) : undefined;

  const loadData = useCallback(async (selectedDate: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [allStudents, allLogsData, allLeaves] = await Promise.all([
        db.getAll('students'),
        db.getAll('attendanceLogs'),
        db.getAll('leaveRequests')
      ]);

      if (isTeacher && currentUser?.classAssigned) {
        setActiveProgram(currentUser.classAssigned as ProgramType);
      }

      setStudents(allStudents);
      setAllLogs(allLogsData);

      const initial: Record<string, 'Present' | 'Absent' | 'Late' | undefined> = {};
      const existingLogsForDate = allLogsData.filter((l: AttendanceLog) => l.date === selectedDate);

      allStudents.forEach((s: Student) => {
        const log = existingLogsForDate.find((l: AttendanceLog) => l.studentId === s.id);
        if (log) {
          initial[s.id] = log.status as any;
        } else {
          const approvedLeave = allLeaves.find((lv: any) =>
            lv.studentId === s.id &&
            lv.status === 'Approved' &&
            selectedDate >= lv.startDate &&
            selectedDate <= lv.endDate
          );
          if (approvedLeave) initial[s.id] = 'Absent';
        }
      });

      setAttendanceState(initial);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isTeacher, currentUser?.classAssigned]);

  useEffect(() => {
    loadData(date);
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'attendanceLogs' || col === 'attendanceRecords' || col === 'leaveRequests' || col === 'students') {
        loadData(date, true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [date, loadData]);

  const handleSaveRegister = async () => {
    setSaving(true);
    try {
      const recordsToSave: Record<string, 'Present' | 'Absent' | 'Late'> = {};
      for (const studentId in attendanceState) {
        const status = attendanceState[studentId];
        if (status) {
          const student = students.find(s => s.id === studentId);
          if (student && (activeProgram === 'All' || student.program === activeProgram)) {
            recordsToSave[studentId] = status;
          }
        }
      }
      if (Object.keys(recordsToSave).length === 0) {
        showToast?.('Nothing to Save', 'info', 'Mark at least one student first.');
        setSaving(false);
        return;
      }
      await schoolService.markAttendance(date, recordsToSave);
      showToast?.('Attendance Saved', 'success', `Records for ${date} have been updated.`);
      loadData(date);
    } catch {
      showToast?.('Error Saving', 'error');
    } finally {
      setSaving(false);
    }
  };

  const filteredStudents = useMemo(() =>
    students.filter(s => {
      const matchesSearch = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || s.id.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesProgram = activeProgram === 'All' || s.program === activeProgram;
      return matchesSearch && matchesProgram;
    }),
  [students, searchTerm, activeProgram]);

  const stats = useMemo(() => {
    const relevantIds = new Set(filteredStudents.map(s => s.id));
    const statuses = Object.entries(attendanceState)
      .filter(([id]) => relevantIds.has(id))
      .map(([, status]) => status);
    return {
      present: statuses.filter(s => s === 'Present' || s === 'Late').length,
      absent: statuses.filter(s => s === 'Absent').length,
      late: statuses.filter(s => s === 'Late').length,
      total: filteredStudents.length,
    };
  }, [filteredStudents, attendanceState]);

  const historyList = useMemo(() => {
    const dayMap: Record<string, { present: number; absent: number }> = {};
    allLogs.forEach(log => {
      if (!dayMap[log.date]) dayMap[log.date] = { present: 0, absent: 0 };
      if (log.status === 'Present' || log.status === 'Late') dayMap[log.date].present++;
      else dayMap[log.date].absent++;
    });
    return Object.entries(dayMap).map(([dateKey, counts]) => ({
      date: dateKey,
      ...counts,
      label: new Date(`${dateKey}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
    })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
  }, [allLogs]);

  const downloadCSV = (rows: string[][], filename: string) => {
    const csvContent = 'data:text/csv;charset=utf-8,' + rows.map(e => e.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadDailyClassReport = (customDate?: string, customProgram?: string) => {
    const targetDate = customDate || date;
    const targetProgram = customProgram || activeProgram;
    const headers = ['Student ID', 'Student Name', 'Class', 'Date', 'Status'];
    const dayLogs = allLogs.filter(l => l.date === targetDate);
    const targetStudents = targetProgram === 'All' ? students : students.filter(s => s.program === targetProgram);
    const rows = targetStudents.map(s => {
      const log = dayLogs.find(l => l.studentId === s.id);
      return [s.id, s.name, s.program, targetDate, log ? log.status : 'No Record'];
    });
    downloadCSV([headers, ...rows], `Attendance_Daily_${targetProgram}_${targetDate}.csv`);
    showToast?.('Report Downloaded', 'success', `Daily report for ${targetProgram} generated.`);
  };

  const downloadMonthlyClassReport = (customMonth?: string, customProgram?: string) => {
    const yearMonth = customMonth || date.substring(0, 7);
    const targetProgram = customProgram || activeProgram;
    const headers = ['Student ID', 'Student Name', 'Class', 'Date', 'Status'];
    const monthlyLogs = allLogs.filter(l =>
      l.date.startsWith(yearMonth) &&
      (targetProgram === 'All' || students.find(s => s.id === l.studentId)?.program === targetProgram)
    );
    const rows = monthlyLogs.map(l => {
      const s = students.find(st => st.id === l.studentId);
      return [l.studentId, s?.name || 'Unknown', s?.program || 'Unknown', l.date, l.status];
    });
    downloadCSV([headers, ...rows], `Attendance_Monthly_${targetProgram}_${yearMonth}.csv`);
    showToast?.('Report Downloaded', 'success', `Monthly report for ${yearMonth} generated.`);
  };

  const downloadIndividualReport = (student: Student) => {
    const headers = ['Date', 'Status'];
    const childLogs = allLogs.filter(l => l.studentId === student.id).sort((a, b) => b.date.localeCompare(a.date));
    const rows = childLogs.map(l => [l.date, l.status]);
    downloadCSV([headers, ...rows], `Attendance_History_${student.name.replace(/\s+/g, '_')}.csv`);
    showToast?.('Report Downloaded', 'success', `History for ${student.name} generated.`);
  };

  const toggleSelection = (id: string) => {
    const newSet = new Set(selectedStudents);
    if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
    setSelectedStudents(newSet);
  };

  const setSingleStatus = (id: string, status: 'Present' | 'Absent' | 'Late') => {
    setAttendanceState(prev => ({ ...prev, [id]: status }));
  };

  const handleSelectAll = () => {
    if (selectedStudents.size === filteredStudents.length) setSelectedStudents(new Set());
    else setSelectedStudents(new Set(filteredStudents.map(s => s.id)));
  };

  const handleBulkStatusUpdate = (status: 'Present' | 'Absent' | 'Late') => {
    setAttendanceState(prev => {
      const next = { ...prev };
      selectedStudents.forEach(id => (next[id] = status));
      return next;
    });
    setSelectedStudents(new Set());
  };

  const shiftCalendarMonth = (delta: number) => {
    setCalendarMonth(prev => {
      const nextDate = new Date(prev.year, prev.month + delta, 1);
      return { year: nextDate.getFullYear(), month: nextDate.getMonth() };
    });
  };

  const monthCells = useMemo(() => buildMonthGrid(calendarMonth.year, calendarMonth.month), [calendarMonth]);
  const monthLabel = useMemo(
    () => new Date(calendarMonth.year, calendarMonth.month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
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
    for (const log of allLogs) {
      if (activeProgram !== 'All' && !allowedIds.has(log.studentId)) continue;
      if (!map[log.date]) {
        map[log.date] = { present: 0, absent: 0, late: 0, logs: {} };
      }
      map[log.date].logs[log.studentId] = log.status;
      if (log.status === 'Present') map[log.date].present++;
      else if (log.status === 'Late') map[log.date].late++;
      else if (log.status === 'Absent') map[log.date].absent++;
    }
    return map;
  }, [allLogs, programStudents, activeProgram]);

  const monthTotals = useMemo(() => {
    let daysMarked = 0;
    let present = 0;
    let late = 0;
    let absent = 0;
    for (const dKey of Object.keys(calendarDayMap)) {
      if (!dKey.startsWith(activeMonthPrefix)) continue;
      const summary = calendarDayMap[dKey];
      daysMarked++;
      present += summary.present;
      late += summary.late;
      absent += summary.absent;
    }
    return { daysMarked, present, late, absent };
  }, [calendarDayMap, activeMonthPrefix]);

  const selectedDayInfo = calendarDayMap[selectedCalendarDate];

  const statusColors = {
    Present: { dot: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2', badge: '#4BC83A' },
    Absent: { dot: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE', badge: '#FF4B8B' },
    Late: { dot: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080', badge: '#FFB800' },
  };

  const getStatusStyle = (status: string | undefined) =>
    status === 'Present' ? statusColors.Present
      : status === 'Absent' ? statusColors.Absent
        : status === 'Late' ? statusColors.Late
          : { dot: '#CBD5E1', light: '#F8FAFC', text: '#64748B', border: '#E2E8F0', badge: '#94A3B8' };

  if (isParent) {
    const myChild = getMyChild(currentUser, students);
    const childLogs = allLogs.filter(l => l.studentId === myChild?.id).sort((a, b) => b.date.localeCompare(a.date));
    const childLogByDate: Record<string, AttendanceLog> = {};
    for (const l of childLogs) childLogByDate[l.date] = l;
    const monthChildLogs = childLogs.filter(l => l.date.startsWith(activeMonthPrefix));
    const monthPresent = monthChildLogs.filter(l => l.status === 'Present').length;
    const monthLate = monthChildLogs.filter(l => l.status === 'Late').length;
    const monthAbsent = monthChildLogs.filter(l => l.status === 'Absent').length;
    const monthRate = monthChildLogs.length > 0
      ? Math.round(((monthPresent + monthLate) / monthChildLogs.length) * 100)
      : 100;
    const selectedChildLog = childLogByDate[selectedCalendarDate];

    return (
      <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-6 h-full overflow-y-auto no-scrollbar pb-24">
        <div className="bg-white p-5 md:p-8 rounded-2xl flex flex-wrap items-center gap-4" style={{ border: '1.5px solid #F0F4F8', boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
          <img
            src={myChild?.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${myChild?.id || 'Child'}`}
            className="w-16 h-16 md:w-20 md:h-20 rounded-2xl object-cover"
            style={{ border: '2px solid #F0F4F8' }}
            alt={myChild?.name || 'Student'}
          />
          <div className="flex-1 min-w-0">
            <h2 className="text-xl md:text-2xl font-black tracking-tight leading-tight truncate" style={{ color: '#1A2340' }}>{myChild?.name || 'Student'}</h2>
            <p className="text-[10px] md:text-xs font-bold uppercase tracking-widest mt-1" style={{ color: '#9AA5B4' }}>
              {myChild?.program || 'Program'} • Overall {myChild?.attendance ?? 100}%
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => setParentViewMode('calendar')}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  parentViewMode === 'calendar' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                }`}
              >
                Calendar
              </button>
              <button
                type="button"
                onClick={() => setParentViewMode('ledger')}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  parentViewMode === 'ledger' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                }`}
              >
                Ledger
              </button>
            </div>
            {myChild && (
              <button
                onClick={() => downloadIndividualReport(myChild)}
                className="p-3 rounded-xl transition-all active:scale-95"
                style={{ background: '#EEF8FE', color: '#3BB5F0', border: '1.5px solid #99D8F8' }}
                title="Download History"
                aria-label="Download attendance history"
              >
                <Download className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {parentViewMode === 'calendar' ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <SummaryStat icon={CheckCircle2} label="Present (Month)" value={monthPresent} accentColor="#4BC83A" lightColor="#F0FBF0" />
              <SummaryStat icon={Clock} label="Late (Month)" value={monthLate} accentColor="#FFB800" lightColor="#FFFBEA" />
              <SummaryStat icon={AlertCircle} label="Absent (Month)" value={monthAbsent} accentColor="#FF4B8B" lightColor="#FFF0F5" />
              <SummaryStat icon={CalendarDays} label="Monthly Rate" value={`${monthRate}%`} accentColor="#3BB5F0" lightColor="#EEF8FE" />
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                    <CalendarDays className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900">{monthLabel}</h3>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Monthly Attendance Calendar</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => shiftCalendarMonth(-1)} aria-label="Previous month" className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => shiftCalendarMonth(1)} aria-label="Next month" className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mb-2">
                {CALENDAR_WEEKDAYS.map(wd => (
                  <div key={wd} className="text-center text-[10px] font-black uppercase tracking-widest text-slate-400 py-1">{wd}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {monthCells.map(cell => {
                  const log = cell.inMonth ? childLogByDate[cell.dateStr] : undefined;
                  const sc = log ? getStatusStyle(log.status) : null;
                  const isSelected = cell.dateStr === selectedCalendarDate;
                  const isToday = cell.dateStr === todayStr;

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      disabled={!cell.inMonth}
                      onClick={() => cell.inMonth && setSelectedCalendarDate(cell.dateStr)}
                      className={`min-h-[60px] sm:min-h-[76px] p-1.5 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-all ${
                        !cell.inMonth
                          ? 'opacity-25 bg-slate-50 border-transparent cursor-default'
                          : isSelected
                            ? 'ring-2 ring-blue-500 border-blue-400 bg-blue-50/30'
                            : isToday
                              ? 'border-blue-300 bg-blue-50/20'
                              : 'hover:border-slate-300 bg-white border-slate-100'
                      }`}
                      style={cell.inMonth && sc ? { background: sc.light, borderColor: isSelected ? '#3B82F6' : sc.border } : undefined}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`text-xs font-black ${isToday ? 'px-1.5 py-0.5 rounded-md bg-slate-900 text-white' : 'text-slate-700'}`}>
                            {cell.day}
                          </span>
                          {isToday && cell.inMonth && (
                            <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-600 text-white">
                              Today
                            </span>
                          )}
                        </div>
                        {log && sc && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: sc.dot }} />}
                      </div>
                      {log && sc && (
                        <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider truncate" style={{ color: sc.text }}>
                          {log.status}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected Date</p>
                  <p className="text-sm font-black text-slate-900">
                    {new Date(`${selectedCalendarDate}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
                {selectedChildLog ? (
                  <span
                    className="px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider text-white"
                    style={{ background: getStatusStyle(selectedChildLog.status).badge }}
                  >
                    {selectedChildLog.status}
                  </span>
                ) : (
                  <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-100 text-slate-500">
                    No Record
                  </span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl overflow-hidden" style={{ border: '1.5px solid #F0F4F8' }}>
            <div className="p-4 flex items-center gap-2" style={{ borderBottom: '1px solid #F0F4F8', background: '#F8FAFC' }}>
              <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: '#EEF8FE' }}>
                <ClipboardList className="w-4 h-4" style={{ color: '#3BB5F0' }} />
              </div>
              <h3 className="text-xs font-black uppercase tracking-widest" style={{ color: '#1A2340' }}>Attendance Ledger</h3>
            </div>

            <div className="divide-y" style={{ borderColor: '#F0F4F8' }}>
              {childLogs.length === 0 ? (
                <div className="p-12 text-center">
                  <Activity className="w-12 h-12 mx-auto mb-3" style={{ color: '#E2E8F0' }} />
                  <p className="font-bold uppercase tracking-widest text-[10px]" style={{ color: '#9AA5B4' }}>No attendance logs recorded yet</p>
                </div>
              ) : childLogs.slice(0, 30).map(log => {
                const sc = getStatusStyle(log.status);
                return (
                  <div key={log.id} className="p-4 md:p-5 flex items-center justify-between hover:bg-slate-50 transition-all">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: sc.light, border: `1.5px solid ${sc.border}` }}>
                        {log.status === 'Present'
                          ? <CheckCircle2 className="w-5 h-5" style={{ color: sc.dot }} />
                          : <AlertCircle className="w-5 h-5" style={{ color: sc.dot }} />}
                      </div>
                      <div>
                        <p className="text-sm font-bold leading-none" style={{ color: '#1A2340' }}>
                          {new Date(`${log.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </p>
                        <p className="text-[9px] font-bold uppercase mt-1 tracking-wider" style={{ color: '#9AA5B4' }}>Recorded Session</p>
                      </div>
                    </div>
                    <span className="px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-wider text-white" style={{ background: sc.badge }}>
                      {log.status}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col min-h-full pb-8" style={{ background: '#F8FAFC' }}>
      <div className="bg-white px-4 md:px-6 py-4" style={{ borderBottom: '1.5px solid #F0F4F8' }}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 max-w-7xl mx-auto w-full">
          <div className="flex p-1 rounded-xl w-full md:w-auto" style={{ background: '#F0F4F8' }}>
            <button
              onClick={() => setActiveTab('register')}
              className="flex-1 md:px-5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap"
              style={activeTab === 'register' ? { background: '#fff', color: '#FF4B8B', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' } : { background: 'transparent', color: '#9AA5B4' }}
            >
              Mark Register
            </button>
            <button
              onClick={() => setActiveTab('calendar')}
              className="flex-1 md:px-5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap"
              style={activeTab === 'calendar' ? { background: '#fff', color: '#3BB5F0', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' } : { background: 'transparent', color: '#9AA5B4' }}
            >
              Calendar View
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className="flex-1 md:px-5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all whitespace-nowrap"
              style={activeTab === 'history' ? { background: '#fff', color: '#FFB800', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' } : { background: 'transparent', color: '#9AA5B4' }}
            >
              History
            </button>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto overflow-x-auto no-scrollbar">
            {(activeTab === 'register' || activeTab === 'calendar') && (
              teacherClass ? (
                <div className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-black uppercase tracking-wider shrink-0">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{teacherClass}</span>
                </div>
              ) : (
                <>
                  <div className="hidden md:flex items-center gap-1 p-1 rounded-xl" style={{ background: '#fff', border: '1.5px solid #F0F4F8' }}>
                    <button
                      onClick={() => setActiveProgram('All')}
                      className="px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all"
                      style={activeProgram === 'All' ? { background: '#1A2340', color: '#fff' } : { background: 'transparent', color: '#9AA5B4' }}
                    >
                      All
                    </button>
                    {PROGRAMS.map(prog => {
                      const pc = PROGRAM_COLORS[prog];
                      return (
                        <button
                          key={prog}
                          onClick={() => setActiveProgram(prog)}
                          className="px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider whitespace-nowrap transition-all"
                          style={activeProgram === prog ? { background: pc.dot, color: '#fff' } : { background: 'transparent', color: '#9AA5B4' }}
                        >
                          {prog}
                        </button>
                      );
                    })}
                  </div>
                  <div className="md:hidden flex-1 relative min-w-[120px]">
                    <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none" style={{ color: '#9AA5B4' }} />
                    <select
                      value={activeProgram}
                      onChange={e => setActiveProgram(e.target.value as any)}
                      className="w-full pl-9 pr-4 py-2 rounded-xl text-[10px] font-bold uppercase tracking-widest outline-none appearance-none"
                      style={{ background: '#fff', border: '1.5px solid #F0F4F8', color: '#1A2340' }}
                    >
                      <option value="All">All Classes</option>
                      {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                </>
              )
            )}

            {canManage && (
              <button
                onClick={() => setShowReportModal(true)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 shrink-0 text-white"
                style={{ background: '#3BB5F0', boxShadow: '0 2px 8px #3BB5F030' }}
              >
                <FileBarChart className="w-4 h-4" />
                <span className="hidden sm:inline">Reports</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto w-full px-4 md:px-6 pt-6 space-y-5">
        {activeTab === 'register' ? (
          <>
            <div className="flex flex-col md:flex-row gap-3.5 md:gap-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5 flex-1">
                <SummaryStat icon={Users} label="Enrolled" value={stats.total} accentColor="#3BB5F0" lightColor="#EEF8FE" />
                <SummaryStat icon={CheckCircle2} label="Present" value={stats.present} accentColor="#4BC83A" lightColor="#F0FBF0" />
                <SummaryStat icon={AlertCircle} label="Absent" value={stats.absent} accentColor="#FF4B8B" lightColor="#FFF0F5" />
                <SummaryStat icon={Clock} label="Late" value={stats.late} accentColor="#FFB800" lightColor="#FFFBEA" />
              </div>
              <div className="relative md:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9AA5B4' }} />
                <input
                  type="text"
                  placeholder="Search roster..."
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl text-xs font-bold outline-none transition-all"
                  style={{ background: '#fff', border: '1.5px solid #F0F4F8', color: '#1A2340' }}
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
            </div>

            <div className="bg-white p-4 md:p-5 rounded-2xl flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3.5" style={{ border: '1.5px solid #F0F4F8', boxShadow: '0 2px 10px rgba(0,0,0,0.04)' }}>
              <div className="flex items-center gap-3 md:gap-4">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-xl md:rounded-2xl flex items-center justify-center shrink-0" style={{ background: '#FFF0F5', border: '1.5px solid #FFB3CE' }}>
                  <CalendarIcon className="w-5 h-5 md:w-6 md:h-6" style={{ color: '#FF4B8B' }} />
                </div>
                <div>
                  <h2 className="text-sm md:text-lg font-black leading-none" style={{ color: '#1A2340' }}>
                    {new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                  </h2>
                  <p className="text-[9px] md:text-[10px] font-bold uppercase tracking-[0.2em] mt-1" style={{ color: '#9AA5B4' }}>Roll Call Session</p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-2.5 w-full sm:w-auto">
                <input
                  type="date"
                  aria-label="Attendance session date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="px-3 py-2.5 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50 text-slate-800 outline-none w-full sm:w-auto"
                />
                <button
                  onClick={handleSaveRegister}
                  disabled={saving}
                  className="px-4 md:px-8 py-2.5 md:py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 text-white"
                  style={{ background: '#4BC83A', boxShadow: '0 4px 14px #4BC83A30' }}
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Roll</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-xl" style={{ border: '1.5px solid #F0F4F8' }}>
              <button
                onClick={handleSelectAll}
                className="px-3.5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all"
                style={{ background: '#F0F4F8', color: '#4A5568' }}
              >
                {selectedStudents.size === filteredStudents.length && filteredStudents.length > 0 ? 'Deselect All' : 'Select All'}
              </button>
              <div className="h-6 w-px mx-1 hidden sm:block" style={{ background: '#E2E8F0' }} />
              <button
                onClick={() => handleBulkStatusUpdate('Present')}
                disabled={selectedStudents.size === 0}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all disabled:opacity-40"
                style={{ background: '#F0FBF0', color: '#217A15' }}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Present
              </button>
              <button
                onClick={() => handleBulkStatusUpdate('Absent')}
                disabled={selectedStudents.size === 0}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all disabled:opacity-40"
                style={{ background: '#FFF0F5', color: '#CC1A5A' }}
              >
                <AlertCircle className="w-3.5 h-3.5" /> Absent
              </button>
              <button
                onClick={() => handleBulkStatusUpdate('Late')}
                disabled={selectedStudents.size === 0}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all disabled:opacity-40"
                style={{ background: '#FFFBEA', color: '#A07000' }}
              >
                <Clock className="w-3.5 h-3.5" /> Late
              </button>
              <span className="ml-auto text-[10px] font-bold uppercase tracking-wider px-2" style={{ color: '#9AA5B4' }}>
                {selectedStudents.size} Selected
              </span>
            </div>

            <div className="bg-white rounded-2xl p-3 md:p-6 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-5" style={{ border: '1.5px solid #F0F4F8' }}>
              {loading ? (
                <div className="col-span-full py-20 flex flex-col items-center justify-center gap-3">
                  <Loader2 className="w-8 h-8 animate-spin" style={{ color: '#FF4B8B' }} />
                  <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#9AA5B4' }}>Compiling Roster...</p>
                </div>
              ) : filteredStudents.length === 0 ? (
                <div className="col-span-full py-16 text-center">
                  <Activity className="w-10 h-10 mx-auto mb-3" style={{ color: '#E2E8F0' }} />
                  <p className="font-bold uppercase tracking-widest text-[10px]" style={{ color: '#9AA5B4' }}>No students match the filter</p>
                </div>
              ) : filteredStudents.map(s => {
                const isSelected = selectedStudents.has(s.id);
                const status = attendanceState[s.id];
                const sc = getStatusStyle(status);

                return (
                  <div
                    key={s.id}
                    onClick={() => toggleSelection(s.id)}
                    className="group cursor-pointer flex flex-col items-center p-3 md:p-4 rounded-2xl transition-all duration-200 relative overflow-hidden"
                    style={{
                      border: isSelected ? `2px solid #3BB5F0` : `2px solid ${sc.border}`,
                      background: isSelected ? '#EEF8FE' : sc.light,
                    }}
                  >
                    <div
                      className="absolute top-2 right-2 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors"
                      style={isSelected ? { background: '#3BB5F0', borderColor: '#3BB5F0' } : { background: '#fff', borderColor: '#E2E8F0' }}
                    >
                      {isSelected && <Check className="w-3 h-3 text-white" />}
                    </div>

                    <div className="absolute top-2 left-2 w-2.5 h-2.5 rounded-full" style={{ background: sc.dot }} />

                    <div className="relative mb-2 mt-2">
                      <img
                        src={s.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.id}`}
                        className="w-14 h-14 md:w-18 md:h-18 rounded-full object-cover shadow-sm"
                        style={{ border: `4px solid ${sc.border}` }}
                        alt={s.name}
                      />
                    </div>

                    <h3 className="text-xs md:text-sm font-bold text-center leading-tight line-clamp-2 min-h-[2.4em]" style={{ color: '#1A2340' }}>
                      {s.name}
                    </h3>
                    <p className="text-[9px] font-mono uppercase mt-0.5" style={{ color: '#9AA5B4' }}>{s.id}</p>

                    {/* Quick 1-tap P / A / L buttons */}
                    <div className="flex items-center gap-1 mt-2.5 w-full" onClick={(e) => e.stopPropagation()}>
                      {(['Present', 'Absent', 'Late'] as const).map(opt => {
                        const activeOpt = status === opt;
                        const labelChar = opt === 'Present' ? 'P' : opt === 'Absent' ? 'A' : 'L';
                        const activeBg = opt === 'Present' ? '#4BC83A' : opt === 'Absent' ? '#FF4B8B' : '#FFB800';
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setSingleStatus(s.id, opt)}
                            className="flex-1 py-1 rounded-lg text-[10px] font-black transition-all"
                            style={activeOpt ? { background: activeBg, color: '#fff' } : { background: '#fff', color: '#64748B', border: '1px solid #E2E8F0' }}
                          >
                            {labelChar}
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
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <SummaryStat icon={CalendarDays} label="Days Marked" value={monthTotals.daysMarked} accentColor="#3BB5F0" lightColor="#EEF8FE" />
              <SummaryStat icon={CheckCircle2} label="Present Marks" value={monthTotals.present} accentColor="#4BC83A" lightColor="#F0FBF0" />
              <SummaryStat icon={Clock} label="Late Marks" value={monthTotals.late} accentColor="#FFB800" lightColor="#FFFBEA" />
              <SummaryStat icon={AlertCircle} label="Absent Marks" value={monthTotals.absent} accentColor="#FF4B8B" lightColor="#FFF0F5" />
            </div>

            <div className="bg-white rounded-2xl p-4 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                    <CalendarDays className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base md:text-lg font-black text-slate-900">{monthLabel}</h3>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                      {activeProgram === 'All' ? 'All Classes' : activeProgram} • Click any date to inspect or mark
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => shiftCalendarMonth(-1)} aria-label="Previous month" className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => shiftCalendarMonth(1)} aria-label="Next month" className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mb-2">
                {CALENDAR_WEEKDAYS.map(wd => (
                  <div key={wd} className="text-center text-[10px] font-black uppercase tracking-widest text-slate-400 py-1">{wd}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {monthCells.map(cell => {
                  const summary = cell.inMonth ? calendarDayMap[cell.dateStr] : undefined;
                  const totalMarked = summary ? summary.present + summary.late + summary.absent : 0;
                  const pct = totalMarked > 0 ? Math.round(((summary!.present + summary!.late) / totalMarked) * 100) : 0;
                  const isSelected = cell.dateStr === selectedCalendarDate;
                  const isToday = cell.dateStr === todayStr;

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      disabled={!cell.inMonth}
                      onClick={() => cell.inMonth && setSelectedCalendarDate(cell.dateStr)}
                      className={`min-h-[70px] sm:min-h-[88px] p-1.5 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-all ${
                        !cell.inMonth
                          ? 'opacity-25 bg-slate-50 border-transparent cursor-default'
                          : isSelected
                            ? 'ring-2 ring-blue-500 border-blue-400 bg-blue-50/40'
                            : isToday
                              ? 'border-blue-300 bg-blue-50/20'
                              : totalMarked > 0
                                ? 'bg-white border-slate-200 hover:border-blue-300'
                                : 'bg-slate-50/50 border-slate-100 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`text-xs font-black ${isToday ? 'px-1.5 py-0.5 rounded-md bg-slate-900 text-white' : 'text-slate-700'}`}>
                            {cell.day}
                          </span>
                          {isToday && cell.inMonth && (
                            <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-600 text-white">
                              Today
                            </span>
                          )}
                        </div>
                        {totalMarked > 0 && (
                          <span className="hidden sm:inline text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                            {pct}%
                          </span>
                        )}
                      </div>

                      {totalMarked > 0 ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">P:{summary!.present}</span>
                          {summary!.late > 0 && (
                            <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">L:{summary!.late}</span>
                          )}
                          {summary!.absent > 0 && (
                            <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">A:{summary!.absent}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[9px] font-medium text-slate-300 hidden sm:block">—</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Date Detail Panel */}
            <div className="bg-white rounded-2xl p-4 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected Date Roster</p>
                  <h4 className="text-base font-black text-slate-900">
                    {new Date(`${selectedCalendarDate}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                  </h4>
                  <p className="text-xs font-semibold text-slate-500 mt-0.5">
                    {selectedDayInfo
                      ? `${selectedDayInfo.present} Present • ${selectedDayInfo.late} Late • ${selectedDayInfo.absent} Absent`
                      : 'No attendance marked for this date yet.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadDailyClassReport(selectedCalendarDate)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Day
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDate(selectedCalendarDate); setActiveTab('register'); }}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" /> Mark / Edit Register
                  </button>
                </div>
              </div>

              <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {programStudents.length === 0 ? (
                  <p className="col-span-full text-center py-6 text-xs font-bold text-slate-400 uppercase tracking-widest">No students in selected class</p>
                ) : (
                  programStudents.map(s => {
                    const stStatus = selectedDayInfo?.logs[s.id];
                    const sc = getStatusStyle(stStatus);
                    return (
                      <div key={s.id} className="p-3 rounded-xl border flex items-center justify-between gap-2" style={{ borderColor: sc.border, background: sc.light }}>
                        <div className="min-w-0">
                          <p className="text-xs font-black text-slate-900 truncate">{s.name}</p>
                          <p className="text-[10px] font-semibold text-slate-500 truncate">{s.program} • {s.id}</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider text-white shrink-0" style={{ background: sc.badge }}>
                          {stStatus || 'Unmarked'}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl overflow-hidden" style={{ border: '1.5px solid #F0F4F8' }}>
            <div className="p-5 md:p-6 flex items-center gap-2" style={{ borderBottom: '1px solid #F0F4F8', background: '#F8FAFC' }}>
              <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: '#FFFBEA' }}>
                <History className="w-4 h-4" style={{ color: '#FFB800' }} />
              </div>
              <h3 className="font-black text-xs uppercase tracking-widest" style={{ color: '#1A2340' }}>Attendance Archive</h3>
            </div>

            <div className="hidden md:block">
              <table className="w-full text-left">
                <thead style={{ background: '#F8FAFC', borderBottom: '1px solid #F0F4F8' }}>
                  <tr>
                    <th className="px-8 py-4 text-[9px] font-bold uppercase tracking-[0.2em]" style={{ color: '#9AA5B4' }}>Session Date</th>
                    <th className="px-8 py-4 text-[9px] font-bold uppercase tracking-[0.2em] text-center" style={{ color: '#9AA5B4' }}>Present</th>
                    <th className="px-8 py-4 text-[9px] font-bold uppercase tracking-[0.2em] text-center" style={{ color: '#9AA5B4' }}>Absent</th>
                    <th className="px-8 py-4 text-[9px] font-bold uppercase tracking-[0.2em] text-right" style={{ color: '#9AA5B4' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {historyList.map(rec => (
                    <tr key={rec.date} className="group hover:bg-slate-50 transition-all" style={{ borderBottom: '1px solid #F0F4F8' }}>
                      <td className="px-8 py-5">
                        <p className="font-bold text-sm leading-none mb-1" style={{ color: '#1A2340' }}>{rec.label}</p>
                        <p className="text-[9px] font-mono tracking-wider uppercase" style={{ color: '#9AA5B4' }}>{rec.date}</p>
                      </td>
                      <td className="px-8 py-5 text-center">
                        <span className="font-black text-sm px-3 py-1 rounded-full" style={{ background: '#F0FBF0', color: '#217A15' }}>{rec.present}</span>
                      </td>
                      <td className="px-8 py-5 text-center">
                        <span className="font-black text-sm px-3 py-1 rounded-full" style={{ background: '#FFF0F5', color: '#CC1A5A' }}>{rec.absent}</span>
                      </td>
                      <td className="px-8 py-5 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => downloadDailyClassReport(rec.date)}
                            aria-label="Download daily report"
                            className="p-2.5 rounded-xl transition-all text-slate-500 hover:text-blue-600 hover:bg-blue-50 border border-slate-100"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => { setDate(rec.date); setActiveTab('register'); }}
                            aria-label="Edit session attendance"
                            className="p-2.5 rounded-xl transition-all text-slate-500 hover:text-blue-600 hover:bg-blue-50 border border-slate-100"
                          >
                            <ChevronRight className="w-5 h-5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden">
              {historyList.map(rec => (
                <div key={rec.date} className="p-4 flex items-center justify-between border-b border-slate-100" onClick={() => { setDate(rec.date); setActiveTab('register'); }}>
                  <div>
                    <p className="font-black text-sm leading-none mb-2" style={{ color: '#1A2340' }}>{rec.label}</p>
                    <div className="flex gap-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-emerald-700">{rec.present} Present</span>
                      <span className="text-[10px] font-black uppercase tracking-widest text-rose-700">{rec.absent} Absent</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button onClick={e => { e.stopPropagation(); downloadDailyClassReport(rec.date); }} className="p-2 rounded-lg bg-blue-50 text-blue-600">
                      <Download className="w-4 h-4" />
                    </button>
                    <ChevronRight className="w-5 h-5 text-slate-300" />
                  </div>
                </div>
              ))}
            </div>

            {historyList.length === 0 && (
              <div className="py-20 text-center">
                <History className="w-12 h-12 mx-auto mb-4 text-slate-200" />
                <p className="font-black uppercase tracking-widest text-[10px] text-slate-400">No historical data found</p>
              </div>
            )}
          </div>
        )}
      </div>

      {showReportModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[150] flex items-center justify-center p-4" style={{ background: 'rgba(15,30,60,0.5)', backdropFilter: 'blur(8px)' }}>
          <div className="bg-white rounded-3xl p-5 md:p-8 max-w-lg w-full shadow-2xl relative max-h-[90vh] overflow-y-auto no-scrollbar">
            <div className="flex justify-between items-start mb-6 sticky top-0 bg-white z-10 pb-2">
              <div>
                <h3 className="text-xl md:text-2xl font-black leading-tight" style={{ color: '#1A2340' }}>Generate Reports</h3>
                <p className="text-[10px] font-bold uppercase tracking-widest mt-1" style={{ color: '#9AA5B4' }}>Export attendance spreadsheets</p>
              </div>
              <button onClick={() => setShowReportModal(false)} aria-label="Close report dialog" className="w-9 h-9 rounded-full flex items-center justify-center bg-rose-50 text-rose-500 border border-rose-200">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-5 pb-4">
              <div className="p-4 rounded-2xl space-y-4 bg-sky-50 border border-sky-200">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white bg-sky-500"><CalendarIcon className="w-4 h-4" /></div>
                  <div><h4 className="font-black text-sm text-slate-900">Daily Class Report</h4><p className="text-[9px] font-bold uppercase text-slate-400">Attendance for a specific day</p></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input type="date" defaultValue={date} id="report-daily-date" className="w-full px-4 py-2.5 rounded-xl text-xs font-bold bg-white border border-sky-200" />
                  <select id="report-daily-program" className="w-full px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase bg-white border border-sky-200">
                    <option value="All">All Classes</option>
                    {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <button
                  onClick={() => {
                    const d = (document.getElementById('report-daily-date') as HTMLInputElement).value;
                    const p = (document.getElementById('report-daily-program') as HTMLSelectElement).value;
                    downloadDailyClassReport(d, p);
                  }}
                  className="w-full py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 text-white bg-sky-500"
                >
                  <Download className="w-4 h-4" /> Download Daily
                </button>
              </div>

              <div className="p-4 rounded-2xl space-y-4 bg-amber-50 border border-amber-200">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white bg-amber-500"><FileBarChart className="w-4 h-4" /></div>
                  <div><h4 className="font-black text-sm text-slate-900">Monthly Summary</h4><p className="text-[9px] font-bold uppercase text-slate-400">Consolidated monthly report</p></div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input type="month" defaultValue={date.substring(0, 7)} id="report-monthly-date" className="w-full px-4 py-2.5 rounded-xl text-xs font-bold bg-white border border-amber-200" />
                  <select id="report-monthly-program" className="w-full px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase bg-white border border-amber-200">
                    <option value="All">All Classes</option>
                    {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
                <button
                  onClick={() => {
                    const m = (document.getElementById('report-monthly-date') as HTMLInputElement).value;
                    const p = (document.getElementById('report-monthly-program') as HTMLSelectElement).value;
                    downloadMonthlyClassReport(m, p);
                  }}
                  className="w-full py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 text-white bg-amber-500"
                >
                  <Download className="w-4 h-4" /> Download Monthly
                </button>
              </div>

              <div className="p-4 rounded-2xl space-y-4 bg-emerald-50 border border-emerald-200">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white bg-emerald-500"><User className="w-4 h-4" /></div>
                  <div><h4 className="font-black text-sm text-slate-900">Individual Student</h4><p className="text-[9px] font-bold uppercase text-slate-400">Export single student history</p></div>
                </div>
                <select id="report-individual-id" className="w-full px-4 py-3 rounded-xl text-xs font-bold bg-white border border-emerald-200">
                  <option value="">Select Student...</option>
                  {students.map(s => <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
                </select>
                <button
                  onClick={() => {
                    const sid = (document.getElementById('report-individual-id') as HTMLSelectElement).value;
                    const student = students.find(s => s.id === sid);
                    if (student) downloadIndividualReport(student);
                    else showToast?.('Error', 'error', 'Please select a student.');
                  }}
                  className="w-full py-3 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 text-white bg-emerald-500"
                >
                  <Download className="w-4 h-4" /> Export History
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
