import React, { useState, useEffect, useCallback, useRef } from 'react';
import { UserRole, View, Student, Staff, ProgramType, LeaveRequest, Homework, Invoice, AttendanceLog, AuditLogEntry, Announcement, BusRoute } from '../types';
import { db } from '../services/persistence';
import { fetchCollectionStrict, invalidateCollections } from '../services/dataStore';
import {
  computeFinanceRollup,
  filterInvoicesForStudent,
  getLinkedChildrenForParent
} from '../services/financeService';
import {
  computeAttendanceBreakdown,
  computeDailyAttendanceSummary,
  deduplicateAttendanceLogs
} from '../services/attendanceService';
import { formatINR, formatSchoolDate, formatSchoolDateTime, getSchoolDateString } from '../services/formatters';
import { downloadInvoicePdf } from '../services/invoicePdf';
import {
  Users,
  Loader2,
  CalendarCheck,
  ArrowUpRight,
  CalendarDays,
  BookOpen,
  Briefcase,
  GraduationCap,
  CreditCard,
  RefreshCw,
  School,
  TrendingUp,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Bus,
  ShieldCheck,
  Download,
  FileText,
  Megaphone,
  Activity,
  X
} from 'lucide-react';
import {
  ChildSwitcher,
  ConfirmDialog,
  DashboardSkeleton,
  DataStateBanner,
  InvoiceStatusBadge
} from '../components/ui/StateViews';

interface DashboardProps {
  role: UserRole;
  onNavigate: (view: View) => void;
  onFilterNavigate?: (program: ProgramType) => void;
  currentUser?: any;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
  isOnline?: boolean;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];

const PROGRAM_META: Record<string, { bar: string; light: string; text: string; border: string }> = {
  'Little Seeds': { bar: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE' },
  'Curiosity Cubs': { bar: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080' },
  'Odyssey Owls': { bar: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2' },
  'Future Makers': { bar: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' }
};

interface StatCardProps {
  icon: React.ElementType;
  label: string;
  value: string | number;
  subValue?: string;
  accentColor: string;
  lightColor: string;
  onClick?: () => void;
}

const StatCard = ({ icon: Icon, label, value, subValue, accentColor, lightColor, onClick }: StatCardProps) => (
  <button
    type="button"
    onClick={onClick}
    className="relative bg-white rounded-2xl p-4 sm:p-5 text-left w-full group overflow-hidden hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 focus:outline-none min-h-[112px]"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 4px 16px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-1 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="flex items-center justify-between mb-2.5">
      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: lightColor }}>
        <Icon className="w-5 h-5" style={{ color: accentColor }} />
      </div>
      {onClick && <ArrowUpRight className="w-4 h-4 opacity-40 group-hover:opacity-100 transition-opacity shrink-0" style={{ color: accentColor }} />}
    </div>
    <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest mb-1 leading-none truncate text-slate-400">{label}</p>
    <h3 className="text-lg sm:text-2xl font-black leading-none tracking-tight truncate text-slate-900">{value}</h3>
    {subValue && <p className="text-[10px] sm:text-[11px] font-medium mt-1.5 truncate text-slate-500">{subValue}</p>}
  </button>
);

/* ─── ADMIN DASHBOARD ─────────────────────────────────────────────────────── */

const AdminDashboard = ({
  onNavigate,
  onFilterNavigate,
  isOnline = true
}: {
  onNavigate: (view: View) => void;
  onFilterNavigate?: (program: ProgramType) => void;
  isOnline?: boolean;
}) => {
  const [students, setStudents] = useState<Student[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [programFilter, setProgramFilter] = useState<'All' | ProgramType>('All');
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState<{ leave: LeaveRequest; status: 'Approved' | 'Rejected' } | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const loadSeqRef = useRef(0);

  const loadData = useCallback(async (options?: { force?: boolean; silent?: boolean }) => {
    const seq = ++loadSeqRef.current;
    if (options?.silent) setIsRefreshing(true);
    setLoadError(null);
    try {
      const [sRes, stRes, lvRes, invRes, attRes, ancRes] = await Promise.all([
        fetchCollectionStrict('students', { force: options?.force }),
        fetchCollectionStrict('staff', { force: options?.force }),
        fetchCollectionStrict('leaveRequests', { force: options?.force }),
        fetchCollectionStrict('invoices', { force: options?.force }),
        fetchCollectionStrict('attendanceLogs', { force: options?.force }),
        fetchCollectionStrict('announcements', { force: options?.force })
      ]);
      if (seq !== loadSeqRef.current) return;
      setStudents(sRes.data || []);
      setStaff(stRes.data || []);
      setLeaves(lvRes.data || []);
      setInvoices(invRes.data || []);
      setAttendanceLogs(attRes.data || []);
      setAnnouncements(ancRes.data || []);
      setLastUpdated(invRes.timestamp);
      setHasLoaded(true);

      // Audit logs non-blocking
      db.getAuditLogs(8).then(rows => {
        if (seq === loadSeqRef.current) setAuditLogs(rows || []);
      }).catch(() => {});
    } catch (err: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err?.message || 'Unable to load dashboard overview.');
    } finally {
      if (seq === loadSeqRef.current) setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData({ force: false });
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['students', 'staff', 'leaveRequests', 'invoices', 'attendanceLogs', 'announcements'].includes(col)) {
        invalidateCollections([col]);
        loadData({ force: true, silent: true });
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  const handleLeaveAction = async () => {
    if (!leaveConfirm || leaveBusy) return;
    setLeaveBusy(true);
    try {
      await db.update('leaveRequests', leaveConfirm.leave.id, { status: leaveConfirm.status });
      invalidateCollections(['leaveRequests']);
      setLeaveConfirm(null);
      await loadData({ force: true, silent: true });
    } finally {
      setLeaveBusy(false);
    }
  };

  if (!hasLoaded && !loadError) return <DashboardSkeleton cards={4} />;

  const todayStr = getSchoolDateString(new Date());
  const scopedStudents = programFilter === 'All' ? students : students.filter(s => s.program === programFilter);
  const scopedStudentIds = new Set(scopedStudents.map(s => s.id));
  const scopedInvoices = programFilter === 'All' ? invoices : invoices.filter(i => scopedStudentIds.has(i.studentId));
  const finRollup = computeFinanceRollup(scopedInvoices, todayStr);
  const dailyAtt = computeDailyAttendanceSummary(scopedStudents, attendanceLogs, todayStr);
  const teachersCount = staff.filter(s => s.role === 'Teacher').length;
  const pendingLeaves = leaves.filter(l => l.status === 'Pending');
  const recentLeaves = [...leaves].sort((a, b) => (b.requestDate || '').localeCompare(a.requestDate || '')).slice(0, 4);
  const recentAnnouncements = [...announcements].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()).slice(0, 4);

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-5 animate-fade-up pb-10">
      <DataStateBanner
        isOffline={!isOnline}
        isRefreshing={isRefreshing}
        error={loadError}
        lastUpdated={lastUpdated}
        onRetry={() => loadData({ force: true })}
      />

      <div
        className="rounded-3xl p-5 sm:p-6 relative overflow-hidden text-white shadow-lg"
        style={{ background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 55%, #3b82f6 100%)' }}
      >
        <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <School className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-100">JOIS Control Center</p>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">School Overview</h1>
              <p className="text-xs text-blue-100 mt-0.5">{formatSchoolDate(todayStr)} • Live school operations</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter dashboard by class"
              value={programFilter}
              onChange={e => setProgramFilter(e.target.value as any)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white/15 border border-white/25 text-xs font-bold text-white outline-none"
            >
              <option value="All" className="text-slate-900">All Classes</option>
              {PROGRAMS.map(p => <option key={p} value={p} className="text-slate-900">{p}</option>)}
            </select>
            <button
              type="button"
              onClick={() => loadData({ force: true, silent: true })}
              className="min-h-[40px] flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-white/15 hover:bg-white/25 border border-white/20 text-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 overflow-x-auto no-scrollbar mt-4 pt-4 border-t border-white/15">
          {[
            { label: 'Attendance', view: View.ATTENDANCE, icon: CalendarCheck },
            { label: 'Students', view: View.STUDENTS, icon: Users },
            { label: 'Finance', view: View.FEES, icon: CreditCard },
            { label: 'Leaves', view: View.LEAVE, icon: CalendarDays },
            { label: 'Messages', view: View.COMMUNICATION, icon: MessageSquare },
            { label: 'Buses', view: View.TRANSPORT, icon: Bus }
          ].map(q => (
            <button
              key={q.view}
              type="button"
              onClick={() => onNavigate(q.view)}
              className="min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-[11px] font-bold whitespace-nowrap"
            >
              <q.icon className="w-3.5 h-3.5" /> {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* 8 Actionable Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={Users} label="Active Students" value={scopedStudents.length} subValue={programFilter === 'All' ? 'All programs' : programFilter} accentColor="#3BB5F0" lightColor="#EEF8FE" onClick={() => onNavigate(View.STUDENTS)} />
        <StatCard icon={Briefcase} label="Teachers" value={teachersCount} subValue={`${staff.length} total staff`} accentColor="#4BC83A" lightColor="#F0FBF0" onClick={() => onNavigate(View.STAFF)} />
        <StatCard icon={CalendarCheck} label="Today's Attendance" value={dailyAtt.hasData ? `${dailyAtt.rate}%` : 'No data'} subValue={`${dailyAtt.present}P • ${dailyAtt.late}L • ${dailyAtt.absent}A`} accentColor="#10B981" lightColor="#ECFDF5" onClick={() => onNavigate(View.ATTENDANCE)} />
        <StatCard icon={AlertCircle} label="Unmarked Today" value={dailyAtt.unmarked} subValue={`of ${dailyAtt.totalStudents} students`} accentColor="#64748B" lightColor="#F1F5F9" onClick={() => onNavigate(View.ATTENDANCE)} />
        <StatCard icon={CalendarDays} label="Pending Leaves" value={pendingLeaves.length} subValue="Needs review" accentColor="#FFB800" lightColor="#FFFBEA" onClick={() => onNavigate(View.LEAVE)} />
        <StatCard icon={CheckCircle2} label="Fees Collected" value={formatINR(finRollup.totalPaid)} subValue={`${finRollup.paidCount} paid`} accentColor="#4BC83A" lightColor="#F0FBF0" onClick={() => onNavigate(View.FEES)} />
        <StatCard icon={TrendingUp} label="Outstanding Fees" value={formatINR(finRollup.outstanding)} subValue={`${finRollup.openCount} open invoices`} accentColor="#FF8C1A" lightColor="#FFF4EA" onClick={() => onNavigate(View.FEES)} />
        <StatCard icon={CreditCard} label="Overdue Invoices" value={finRollup.overdueCount} subValue={finRollup.overdueBalance > 0 ? `${formatINR(finRollup.overdueBalance)} overdue` : 'None overdue'} accentColor="#E11D48" lightColor="#FFF1F2" onClick={() => onNavigate(View.FEES)} />
      </div>

      {/* Enrollment + Pending Leaves */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 sm:gap-5">
        <div className="lg:col-span-3 bg-white rounded-2xl p-5 sm:p-6 border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-sky-50 flex items-center justify-center"><GraduationCap className="w-4 h-4 text-sky-500" /></div>
              <h2 className="text-sm font-black text-slate-900">Enrollment by Program</h2>
            </div>
            <span className="text-[10px] font-bold uppercase text-slate-400">Cap: 40</span>
          </div>
          <div className="space-y-4">
            {PROGRAMS.map(p => {
              const count = students.filter(s => s.program === p).length;
              const pct = Math.min(100, Math.round((count / 40) * 100));
              const meta = PROGRAM_META[p];
              return (
                <button key={p} type="button" onClick={() => onFilterNavigate?.(p)} className="w-full text-left group">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-slate-900">{p}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg" style={{ background: meta.light, color: meta.text, border: `1px solid ${meta.border}` }}>{count}/40</span>
                  </div>
                  <div className="h-2.5 rounded-full overflow-hidden bg-slate-100">
                    <div className="h-full rounded-full transition-all duration-700" style={{ width: `${count > 0 ? Math.max(4, pct) : 0}%`, background: meta.bar }} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-2 bg-white rounded-2xl p-5 sm:p-6 flex flex-col border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center"><CalendarDays className="w-4 h-4 text-amber-500" /></div>
              <h2 className="text-sm font-black text-slate-900">Leave Requests</h2>
            </div>
            <button type="button" onClick={() => onNavigate(View.LEAVE)} className="text-[11px] font-bold text-sky-600 hover:underline">View all →</button>
          </div>
          <div className="flex-1 space-y-2.5">
            {recentLeaves.length === 0 && <p className="text-xs font-bold text-slate-400 text-center py-6">No leave requests.</p>}
            {recentLeaves.map(l => (
              <div key={l.id} className="flex items-center gap-3 p-3 rounded-xl bg-slate-50">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold truncate text-slate-900">{l.studentName || l.staffName || 'Member'}</p>
                  <p className="text-[10px] font-medium truncate text-slate-400">{formatSchoolDate(l.startDate)} • {l.reason}</p>
                </div>
                {l.status === 'Pending' ? (
                  <div className="flex gap-1 shrink-0">
                    <button type="button" onClick={() => setLeaveConfirm({ leave: l, status: 'Approved' })} className="min-h-[32px] bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-lg text-[10px] font-black">Approve</button>
                    <button type="button" onClick={() => setLeaveConfirm({ leave: l, status: 'Rejected' })} className="min-h-[32px] bg-rose-100 text-rose-700 px-2.5 py-1 rounded-lg text-[10px] font-black">Reject</button>
                  </div>
                ) : (
                  <span className={`text-[9px] font-black uppercase px-2 py-1 rounded-lg shrink-0 ${l.status === 'Approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{l.status}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Announcements + Admin Activity Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2"><Megaphone className="w-4 h-4 text-pink-500" /><h2 className="text-sm font-black text-slate-900">Recent Announcements</h2></div>
            <button type="button" onClick={() => onNavigate(View.COMMUNICATION)} className="text-[11px] font-bold text-sky-600 hover:underline">Open →</button>
          </div>
          {recentAnnouncements.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No announcements posted yet.</p>
          ) : recentAnnouncements.map(a => (
            <div key={a.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-xs font-black text-slate-900 truncate">{a.title}</p>
              <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{a.message}</p>
              <p className="text-[9px] font-bold text-slate-400 mt-1">{a.classId || 'All Classes'} • {formatSchoolDate(a.createdAt)}</p>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
          <div className="flex items-center gap-2"><Activity className="w-4 h-4 text-indigo-500" /><h2 className="text-sm font-black text-slate-900">Recent Admin Activity</h2></div>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No administrative activity recorded in this session yet.</p>
          ) : auditLogs.map(log => (
            <div key={log.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <p className="text-xs font-bold text-slate-800">{log.summary}</p>
              <p className="text-[9px] font-bold text-slate-400 mt-1">{log.actorName} ({log.actorRole}) • {formatSchoolDateTime(log.createdAt)}</p>
            </div>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(leaveConfirm)}
        title={`${leaveConfirm?.status} Leave Request?`}
        description={`Confirm marking leave for ${leaveConfirm?.leave.studentName || leaveConfirm?.leave.staffName} as ${leaveConfirm?.status}.`}
        confirmLabel={`Confirm ${leaveConfirm?.status}`}
        variant={leaveConfirm?.status === 'Approved' ? 'primary' : 'danger'}
        busy={leaveBusy}
        onConfirm={handleLeaveAction}
        onCancel={() => setLeaveConfirm(null)}
      />
    </div>
  );
};

/* ─── TEACHER DASHBOARD ───────────────────────────────────────────────────── */

const TeacherDashboard = ({
  onNavigate,
  currentUser,
  isOnline = true
}: {
  onNavigate: (view: View) => void;
  currentUser?: any;
  isOnline?: boolean;
}) => {
  const [assignedStudents, setAssignedStudents] = useState<Student[]>([]);
  const [allLogs, setAllLogs] = useState<AttendanceLog[]>([]);
  const [myLeaves, setMyLeaves] = useState<LeaveRequest[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [program, setProgram] = useState<ProgramType | 'N/A'>('N/A');
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveEndDate, setLeaveEndDate] = useState('');
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);

  const loadData = useCallback(async (force = false) => {
    setLoadError(null);
    try {
      const [sRes, lRes, lvRes] = await Promise.all([
        fetchCollectionStrict('students', { force }),
        fetchCollectionStrict('attendanceLogs', { force }),
        fetchCollectionStrict('leaveRequests', { force })
      ]);
      const ap = (currentUser?.classAssigned as ProgramType) || 'N/A';
      setProgram(ap);
      const myStudents = (sRes.data || []).filter((s: Student) => ap === 'N/A' || s.program === ap);
      setAssignedStudents(myStudents);
      setAllLogs(lRes.data || []);
      setMyLeaves((lvRes.data || []).filter((l: LeaveRequest) => currentUser?.id && l.staffId === currentUser.id));
      setLastUpdated(lRes.timestamp);
      setHasLoaded(true);
    } catch (err: any) {
      setLoadError(err?.message || 'Could not load classroom dashboard.');
    }
  }, [currentUser]);

  useEffect(() => {
    loadData(false);
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['students', 'attendanceLogs', 'leaveRequests'].includes(col)) {
        invalidateCollections([col]);
        loadData(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  if (!hasLoaded && !loadError) return <DashboardSkeleton cards={4} />;

  const todayStr = getSchoolDateString(new Date());
  const daily = computeDailyAttendanceSummary(assignedStudents, allLogs, todayStr);
  const { uniqueLogs } = deduplicateAttendanceLogs(allLogs);
  const ids = new Set(assignedStudents.map(s => s.id));

  const recentDays = Array.from({ length: 5 }, (_, idx) => {
    const dt = new Date(`${todayStr}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - (4 - idx));
    const ds = dt.toISOString().slice(0, 10);
    const dayLogs = uniqueLogs.filter(l => l.date === ds && ids.has(l.studentId));
    const bd = computeAttendanceBreakdown(dayLogs);
    const label = dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
    return { ds, label, hasData: bd.hasData, rate: bd.attendanceRateRounded ?? 0 };
  });

  const handleRequestLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingLeave) return;
    setIsSubmittingLeave(true);
    try {
      await db.create('leaveRequests', {
        id: `LR-${Date.now()}`,
        staffId: currentUser.id,
        staffName: currentUser.name || currentUser.firstName,
        type: 'Staff',
        startDate: leaveStartDate,
        endDate: leaveEndDate,
        reason: leaveReason,
        status: 'Pending',
        requestDate: todayStr
      });
      invalidateCollections(['leaveRequests']);
      setShowLeaveModal(false);
      setLeaveReason('');
      setLeaveStartDate('');
      setLeaveEndDate('');
      await loadData(true);
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-5 pb-10">
      <DataStateBanner isOffline={!isOnline} error={loadError} lastUpdated={lastUpdated} onRetry={() => loadData(true)} />
      <div className="rounded-3xl p-5 sm:p-6 text-white shadow-lg" style={{ background: 'linear-gradient(135deg, #047857 0%, #10b981 100%)' }}>
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center"><GraduationCap className="w-6 h-6" /></div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-100">Teacher Portal</p>
              <h1 className="text-xl sm:text-2xl font-black">{currentUser?.name ?? 'Teacher'}'s Classroom</h1>
              <p className="text-xs text-emerald-100 mt-0.5">Assigned Class: <span className="font-bold text-white">{program}</span></p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate(View.ATTENDANCE)} className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-emerald-800 text-xs font-black uppercase">Mark Attendance</button>
            <button type="button" onClick={() => onNavigate(View.ACADEMICS)} className="min-h-[40px] px-4 py-2 rounded-xl bg-white/15 border border-white/25 text-white text-xs font-black uppercase">Homework</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={Users} label="Class Roster" value={assignedStudents.length} subValue={program} accentColor="#3BB5F0" lightColor="#EEF8FE" onClick={() => onNavigate(View.STUDENTS)} />
        <StatCard icon={CalendarCheck} label="Present Today" value={daily.hasData ? `${daily.present + daily.late}/${daily.marked}` : 'No data'} subValue={`${daily.late} late • ${daily.unmarked} unmarked`} accentColor="#4BC83A" lightColor="#F0FBF0" onClick={() => onNavigate(View.ATTENDANCE)} />
        <StatCard icon={TrendingUp} label="Today's Rate" value={daily.hasData ? `${daily.rate}%` : 'No data'} subValue={daily.hasData ? `${daily.absent} absent` : 'Not marked yet'} accentColor="#10B981" lightColor="#ECFDF5" />
        <StatCard icon={CalendarDays} label="My Leaves" value={myLeaves.filter(l => l.status === 'Pending').length} subValue="Pending" accentColor="#FF4B8B" lightColor="#FFF0F5" onClick={() => setShowLeaveModal(true)} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <div className="md:col-span-3 bg-white rounded-2xl p-5 border border-slate-200">
          <h2 className="text-sm font-black text-slate-900 mb-4">Last 5 Days Attendance — {program}</h2>
          <div className="flex items-end gap-3 h-32">
            {recentDays.map((d, i) => (
              <div key={d.ds} className="flex-1 flex flex-col items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-500">{d.hasData ? `${d.rate}%` : '—'}</span>
                <div className="w-full rounded-t-xl relative overflow-hidden bg-slate-100 h-20">
                  {d.hasData && <div className="absolute bottom-0 inset-x-0 rounded-t-xl" style={{ height: `${d.rate}%`, background: ['#FF4B8B', '#FFB800', '#4BC83A', '#3BB5F0', '#10B981'][i % 5] }} />}
                </div>
                <span className="text-[10px] font-bold uppercase text-slate-400">{d.label}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="md:col-span-2 bg-white rounded-2xl p-5 border border-slate-200 flex flex-col">
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-sm font-black text-slate-900">My Leave Requests</h2>
            <button type="button" onClick={() => setShowLeaveModal(true)} className="text-xs font-bold text-pink-600">+ New</button>
          </div>
          {myLeaves.length === 0 ? <p className="text-xs text-slate-400 py-6 text-center">No leave requests</p> : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {myLeaves.map(l => (
                <div key={l.id} className="p-3 rounded-xl bg-slate-50 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{l.reason}</p>
                    <p className="text-[10px] text-slate-400">{formatSchoolDate(l.startDate)} – {formatSchoolDate(l.endDate)}</p>
                  </div>
                  <span className="text-[9px] font-black uppercase px-2 py-1 rounded-lg bg-white border border-slate-200">{l.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showLeaveModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl relative">
            <button onClick={() => setShowLeaveModal(false)} className="absolute top-4 right-4 p-2 rounded-full bg-slate-100"><X className="w-4 h-4" /></button>
            <h3 className="text-lg font-black text-slate-900 mb-4">Request Leave</h3>
            <form onSubmit={handleRequestLeave} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <input type="date" required value={leaveStartDate} onChange={e => setLeaveStartDate(e.target.value)} className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold" />
                <input type="date" required value={leaveEndDate} onChange={e => setLeaveEndDate(e.target.value)} className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold" />
              </div>
              <textarea required value={leaveReason} onChange={e => setLeaveReason(e.target.value)} placeholder="Explain reason..." className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm h-24 resize-none" />
              <button type="submit" disabled={isSubmittingLeave} className="w-full min-h-[44px] bg-slate-900 text-white rounded-xl font-black text-xs uppercase tracking-widest">
                {isSubmittingLeave ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Submit Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

/* ─── PARENT DASHBOARD (Uses Authoritative Finance + Attendance Services!) ─ */

const ParentDashboard = ({
  onNavigate,
  currentUser,
  selectedChildId,
  onSelectChild,
  isOnline = true
}: {
  onNavigate: (view: View) => void;
  currentUser?: any;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
  isOnline?: boolean;
}) => {
  const [students, setStudents] = useState<Student[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([]);
  const [homework, setHomework] = useState<Homework[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [buses, setBuses] = useState<BusRoute[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const loadData = useCallback(async (options?: { force?: boolean; silent?: boolean }) => {
    const seq = ++loadSeqRef.current;
    if (options?.silent) setIsRefreshing(true);
    setLoadError(null);
    try {
      const [sRes, invRes, attRes, hwRes, lvRes, ancRes, busRes] = await Promise.all([
        fetchCollectionStrict('students', { force: options?.force }),
        fetchCollectionStrict('invoices', { force: options?.force }),
        fetchCollectionStrict('attendanceLogs', { force: options?.force }),
        fetchCollectionStrict('homework', { force: options?.force }),
        fetchCollectionStrict('leaveRequests', { force: options?.force }),
        fetchCollectionStrict('announcements', { force: options?.force }),
        db.getAll('buses').catch(() => [])
      ]);
      if (seq !== loadSeqRef.current) return;
      setStudents(sRes.data || []);
      setInvoices(invRes.data || []);
      setAttendanceLogs(attRes.data || []);
      setHomework(hwRes.data || []);
      setLeaves(lvRes.data || []);
      setAnnouncements(ancRes.data || []);
      setBuses(Array.isArray(busRes) ? busRes : []);
      setLastUpdated(invRes.timestamp);
      setHasLoaded(true);
    } catch (err: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err?.message || 'Unable to load dashboard details. Please retry.');
    } finally {
      if (seq === loadSeqRef.current) setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData({ force: false });
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['invoices', 'homework', 'students', 'attendanceLogs', 'leaveRequests', 'announcements', 'buses'].includes(col)) {
        invalidateCollections([col]);
        loadData({ force: true, silent: true });
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  if (!hasLoaded && !loadError) return <DashboardSkeleton cards={3} />;

  const linkedChildren = getLinkedChildrenForParent(currentUser, students);
  const child = linkedChildren.find(c => c.id === selectedChildId) || linkedChildren[0] || null;

  if (!child) {
    return (
      <div className="p-4 sm:p-8 max-w-2xl mx-auto">
        <DataStateBanner isOffline={!isOnline} error={loadError} onRetry={() => loadData({ force: true })} />
        <div className="mt-4 p-10 text-center text-xs font-bold uppercase tracking-widest rounded-2xl bg-rose-50 text-rose-600 border border-rose-200">
          No linked student found for this account.
        </div>
      </div>
    );
  }

  const todayStr = getSchoolDateString(new Date());
  const childInvoices = filterInvoicesForStudent(invoices, child.id);
  const finRollup = computeFinanceRollup(childInvoices, todayStr);
  const childAtt = computeAttendanceBreakdown(attendanceLogs, { studentId: child.id });
  const { uniqueLogs } = deduplicateAttendanceLogs(attendanceLogs);
  const todayLog = uniqueLogs.find(l => l.studentId === child.id && l.date === todayStr);

  const pendingHW = homework
    .filter(h => (h.studentId ? h.studentId === child.id : (!h.program || h.program === 'All' || h.program === child.program)) && h.status !== 'Closed')
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const childLeaves = leaves.filter(l => l.studentId === child.id).sort((a, b) => (b.requestDate || '').localeCompare(a.requestDate || ''));
  const latestAnnouncements = announcements
    .filter(a => !a.classId || a.classId === 'All' || a.classId === child.program)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, 3);
  const childBus = buses.find(b => child.busRoute && child.busRoute !== 'Self Pickup' && b.route === child.busRoute);
  const latestReceipt = childInvoices.find(i => i.status === 'Paid' || Number(i.paidAmount || 0) > 0);

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto space-y-5 animate-fade-up pb-10">
      <DataStateBanner
        isOffline={!isOnline}
        isRefreshing={isRefreshing}
        error={loadError}
        lastUpdated={lastUpdated}
        onRetry={() => loadData({ force: true })}
      />

      <div className="rounded-3xl p-5 sm:p-7 text-white shadow-lg space-y-4" style={{ background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)' }}>
        <ChildSwitcher
          childrenList={linkedChildren}
          selectedChildId={child.id}
          onSelect={(id) => onSelectChild?.(id)}
          compact
        />

        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
          {child.image ? (
            <img src={child.image} alt={child.name} className="w-20 h-20 rounded-2xl object-cover border-4 border-white/25 shrink-0" />
          ) : (
            <div className="w-20 h-20 rounded-2xl flex items-center justify-center text-3xl font-black bg-white/15 border-4 border-white/25 shrink-0">{child.name?.[0] ?? '?'}</div>
          )}
          <div className="flex-1 text-center sm:text-left min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-100">Student Portal</p>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight break-words">{child.name}</h1>
            <div className="flex flex-wrap justify-center sm:justify-start gap-2 mt-2">
              <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase bg-white/20">{child.program}</span>
              <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase bg-white/15">ID: {child.id}</span>
              <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase bg-white/20">
                Today: {todayLog ? todayLog.status : 'Not marked yet'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-3 border-t border-white/15">
          {[
            { label: 'Pay Fees', action: () => onNavigate(View.FEES), icon: CreditCard },
            { label: 'Apply Leave', action: () => onNavigate(View.LEAVE), icon: CalendarDays },
            { label: 'Attendance', action: () => onNavigate(View.ATTENDANCE), icon: CalendarCheck },
            { label: 'Homework', action: () => onNavigate(View.ACADEMICS), icon: BookOpen },
            ...(latestReceipt ? [{ label: 'Receipt PDF', action: () => downloadInvoicePdf(latestReceipt, child.program), icon: Download }] : []),
            { label: 'Contact Teacher', action: () => onNavigate(View.COMMUNICATION), icon: MessageSquare },
            { label: 'Documents', action: () => onNavigate(View.DOCUMENTS), icon: FileText },
            ...(childBus ? [{ label: 'Track Bus', action: () => onNavigate(View.TRANSPORT), icon: Bus }] : [])
          ].map(q => (
            <button key={q.label} type="button" onClick={q.action} className="min-h-[40px] flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-[11px] font-bold whitespace-nowrap shrink-0">
              <q.icon className="w-3.5 h-3.5" /> {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Authoritative Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard
          icon={CalendarCheck}
          label="Attendance"
          value={childAtt.hasData ? `${childAtt.attendanceRate}%` : 'No data'}
          subValue={childAtt.hasData ? `${childAtt.totalSessions} recorded session(s)` : 'No attendance recorded'}
          accentColor={childAtt.hasData ? ((childAtt.attendanceRate ?? 0) >= 85 ? '#4BC83A' : '#FFB800') : '#64748B'}
          lightColor={childAtt.hasData ? ((childAtt.attendanceRate ?? 0) >= 85 ? '#F0FBF0' : '#FFFBEA') : '#F1F5F9'}
          onClick={() => onNavigate(View.ATTENDANCE)}
        />
        <StatCard
          icon={CreditCard}
          label="Outstanding Fees"
          value={formatINR(finRollup.outstanding)}
          subValue={
            finRollup.overdueCount > 0
              ? `${finRollup.overdueCount} overdue • Due ${formatSchoolDate(finRollup.nextDueDate)}`
              : finRollup.outstanding > 0
                ? `Next due ${formatSchoolDate(finRollup.nextDueDate)}`
                : finRollup.invoiceCount > 0
                  ? 'All invoices paid'
                  : 'No invoices issued'
          }
          accentColor={finRollup.overdueCount > 0 ? '#E11D48' : finRollup.outstanding > 0 ? '#FF4B8B' : '#4BC83A'}
          lightColor={finRollup.overdueCount > 0 ? '#FFF1F2' : finRollup.outstanding > 0 ? '#FFF0F5' : '#F0FBF0'}
          onClick={() => onNavigate(View.FEES)}
        />
        <StatCard
          icon={BookOpen}
          label="Pending Homework"
          value={pendingHW.length}
          subValue={pendingHW.length > 0 ? `Next: ${pendingHW[0]?.title}` : 'No pending homework'}
          accentColor="#3BB5F0"
          lightColor="#EEF8FE"
          onClick={() => onNavigate(View.ACADEMICS)}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        {/* REAL Mutually Exclusive Attendance Breakdown (ALWAYS Sums to 100%) */}
        <div className="md:col-span-2 bg-white rounded-2xl p-5 border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <CalendarCheck className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-black text-slate-900">Attendance Breakdown</h2>
            </div>
            {childAtt.duplicateCount > 0 && (
              <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Deduplicated</span>
            )}
          </div>

          {!childAtt.hasData ? (
            <div className="py-10 text-center space-y-2">
              <CalendarCheck className="w-10 h-10 mx-auto text-slate-300" />
              <p className="text-sm font-black text-slate-600">No attendance recorded</p>
              <p className="text-[11px] text-slate-400">Percentages will appear once attendance is marked.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center mb-4">
                <div className="w-24 h-24 rounded-full flex items-center justify-center mb-2" style={{ border: `4px solid ${(childAtt.attendanceRate ?? 0) >= 85 ? '#4BC83A' : '#FFB800'}`, background: (childAtt.attendanceRate ?? 0) >= 85 ? '#F0FBF0' : '#FFFBEA' }}>
                  <span className="text-xl font-black text-slate-900">{childAtt.attendanceRate}%</span>
                </div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                  {childAtt.totalSessions} Session(s) • Late counts as attended
                </p>
              </div>
              {[
                { label: 'Present', count: childAtt.presentCount, pct: childAtt.presentPct, color: '#4BC83A' },
                { label: 'Late', count: childAtt.lateCount, pct: childAtt.latePct, color: '#FFB800' },
                { label: 'Absent', count: childAtt.absentCount, pct: childAtt.absentPct, color: '#FF4B8B' }
              ].map(row => (
                <div key={row.label} className="flex items-center gap-2.5 mb-2.5 last:mb-0">
                  <span className="text-[11px] font-bold w-14 text-slate-600">{row.label}</span>
                  <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-slate-100">
                    <div className="h-full rounded-full transition-all duration-700" style={{ width: `${row.pct}%`, background: row.color }} />
                  </div>
                  <span className="text-[11px] font-black w-16 text-right text-slate-900">{row.pct}% ({row.count})</span>
                </div>
              ))}
              <p className="text-[10px] font-bold text-slate-400 text-right mt-2 pt-2 border-t border-slate-100">
                Total: {childAtt.presentPct + childAtt.latePct + childAtt.absentPct}%
              </p>
            </>
          )}
        </div>

        {/* Homework & Invoices & Leave Summary */}
        <div className="md:col-span-3 space-y-4">
          <div className="bg-white rounded-2xl p-5 border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-black text-slate-900">Upcoming Homework</h2>
              <button type="button" onClick={() => onNavigate(View.ACADEMICS)} className="text-xs font-bold text-sky-600 hover:underline">View all →</button>
            </div>
            {pendingHW.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">No pending homework assigned.</p>
            ) : pendingHW.slice(0, 3).map(hw => (
              <div key={hw.id} className="p-3 rounded-xl bg-slate-50 mb-2 last:mb-0 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{hw.title}</p>
                  <p className="text-[10px] text-slate-500">{hw.subject} • Due {formatSchoolDate(hw.dueDate)}</p>
                </div>
                <button type="button" onClick={() => onNavigate(View.ACADEMICS)} className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 text-[10px] font-black uppercase shrink-0">View</button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">Latest Announcements</h3>
                <button type="button" onClick={() => onNavigate(View.COMMUNICATION)} className="text-[10px] font-bold text-sky-600">All →</button>
              </div>
              {latestAnnouncements.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No announcements yet.</p>
              ) : latestAnnouncements.slice(0, 2).map(a => (
                <div key={a.id} className="py-2 border-b border-slate-100 last:border-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{a.title}</p>
                  <p className="text-[10px] text-slate-400">{formatSchoolDate(a.createdAt)}</p>
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">Leave Requests</h3>
                <button type="button" onClick={() => onNavigate(View.LEAVE)} className="text-[10px] font-bold text-sky-600">All →</button>
              </div>
              {childLeaves.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No leave requests submitted.</p>
              ) : childLeaves.slice(0, 2).map(l => (
                <div key={l.id} className="py-2 border-b border-slate-100 last:border-0 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">{formatSchoolDate(l.startDate)}</p>
                    <p className="text-[10px] text-slate-400 truncate">{l.reason}</p>
                  </div>
                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${l.status === 'Approved' ? 'bg-emerald-50 text-emerald-700' : l.status === 'Rejected' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{l.status}</span>
                </div>
              ))}
            </div>
          </div>

          {childInvoices.some(i => i.status !== 'Paid') && (
            <div className="bg-white rounded-2xl p-4 border border-rose-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <InvoiceStatusBadge status={finRollup.overdueCount > 0 ? 'Overdue' : 'Unpaid'} daysOverdue={0} />
                <span className="text-xs font-black text-slate-900">{formatINR(finRollup.outstanding)} pending across {finRollup.openCount} invoice(s)</span>
              </div>
              <button type="button" onClick={() => onNavigate(View.FEES)} className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black uppercase tracking-wider">Open Fee Wallet</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const Dashboard: React.FC<DashboardProps> = ({
  role,
  onNavigate,
  onFilterNavigate,
  currentUser,
  selectedChildId,
  onSelectChild,
  isOnline = true
}) => {
  const renderContent = () => {
    switch (role) {
      case UserRole.PARENT:
        return (
          <ParentDashboard
            onNavigate={onNavigate}
            currentUser={currentUser}
            selectedChildId={selectedChildId}
            onSelectChild={onSelectChild}
            isOnline={isOnline}
          />
        );
      case UserRole.TEACHER:
        return <TeacherDashboard onNavigate={onNavigate} currentUser={currentUser} isOnline={isOnline} />;
      case UserRole.TRANSPORT:
        return (
          <div className="p-4 sm:p-6 md:p-8 max-w-4xl mx-auto space-y-5 animate-fade-up">
            <div className="rounded-3xl p-6 text-white shadow-lg" style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e40af 100%)' }}>
              <p className="text-[10px] font-bold uppercase tracking-widest text-blue-200 mb-1">Transport Operations</p>
              <h1 className="text-2xl font-black">Bus Manager Portal</h1>
              <p className="text-xs text-blue-100 mt-1 mb-5">Manage live fleet tracking, route delays, and campus gate cameras.</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => onNavigate(View.TRANSPORT)} className="min-h-[44px] px-5 py-2.5 bg-white text-blue-900 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2"><Bus className="w-4 h-4" /> Bus Tracking</button>
                <button type="button" onClick={() => onNavigate(View.SAFETY)} className="min-h-[44px] px-5 py-2.5 bg-white/15 border border-white/25 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Cameras</button>
              </div>
            </div>
          </div>
        );
      default:
        return <AdminDashboard onNavigate={onNavigate} onFilterNavigate={onFilterNavigate} isOnline={isOnline} />;
    }
  };

  return <div className="w-full min-h-full bg-slate-50">{renderContent()}</div>;
};
