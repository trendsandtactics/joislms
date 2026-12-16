import React, { useState, useEffect, useCallback } from 'react';
import { UserRole, View, Student, Staff, ProgramType, LeaveRequest, Homework } from '../types';
import { db } from '../services/persistence';
import { schoolService } from '../services/schoolService';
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
  X
} from 'lucide-react';

interface DashboardProps {
  role: UserRole;
  onNavigate: (view: View) => void;
  onFilterNavigate?: (program: ProgramType) => void;
  currentUser?: any;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];

const PROGRAM_META: Record<string, { bar: string; light: string; text: string; border: string }> = {
  'Little Seeds': { bar: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE' },
  'Curiosity Cubs': { bar: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080' },
  'Odyssey Owls': { bar: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2' },
  'Future Makers': { bar: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' },
};

const LoadingState = () => (
  <div className="flex items-center justify-center py-24">
    <Loader2 className="animate-spin w-8 h-8" style={{ color: '#FF4B8B' }} />
  </div>
);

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
    onClick={onClick}
    className="relative bg-white rounded-2xl p-4 sm:p-5 text-left w-full group overflow-hidden
               hover:-translate-y-1 active:scale-[0.98] transition-all duration-200 focus:outline-none"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 4px 16px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-1 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="flex items-center justify-between mb-3">
      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center" style={{ background: lightColor }}>
        <Icon className="w-4.5 h-4.5 sm:w-5 sm:h-5" style={{ color: accentColor }} />
      </div>
      {onClick && <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 transition-opacity" style={{ color: accentColor }} />}
    </div>
    <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest mb-1 leading-none truncate" style={{ color: '#9AA5B4' }}>
      {label}
    </p>
    <h3 className="text-xl sm:text-[26px] font-black leading-none tracking-tight truncate" style={{ color: '#1A2340' }}>
      {value}
    </h3>
    {subValue && (
      <p className="text-[10px] sm:text-[11px] font-medium mt-1.5 truncate" style={{ color: '#9AA5B4' }}>{subValue}</p>
    )}
  </button>
);

const AdminDashboard = ({
  onNavigate,
  onFilterNavigate,
}: {
  onNavigate: (view: View) => void;
  onFilterNavigate?: (program: ProgramType) => void;
}) => {
  const [students, setStudents] = useState<Student[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [pendingFeesCount, setPendingFeesCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [s, st, lv, invs] = await Promise.all([
        db.getAll('students'),
        db.getAll('staff'),
        db.getAll('leaveRequests'),
        db.getAll('invoices')
      ]);
      setStudents(s || []);
      setStaff(st || []);
      setLeaves(lv || []);
      setPendingFeesCount((invs || []).filter((i: any) => i.status !== 'Paid').length);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['students', 'staff', 'leaveRequests', 'invoices'].includes(col)) {
        loadData(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  if (loading) return <LoadingState />;

  const pendingLeaves = leaves.filter(l => l.status === 'Pending');
  const recentLeaves = leaves.slice(0, 4);

  const leaveStatusStyle = (status: string) => {
    if (status === 'Pending') return { bg: '#FFFBEA', color: '#A07000' };
    if (status === 'Approved') return { bg: '#F0FBF0', color: '#217A15' };
    return { bg: '#F5F5F5', color: '#6B7280' };
  };

  const avatarColors = ['#FF4B8B', '#FFB800', '#4BC83A', '#3BB5F0'];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-5 md:space-y-7 animate-fade-up pb-8">
      {/* Vibrant Hero Banner */}
      <div
        className="rounded-3xl p-5 sm:p-6 relative overflow-hidden text-white shadow-lg"
        style={{ background: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 55%, #3b82f6 100%)' }}
      >
        <div className="absolute -right-8 -top-8 w-36 h-36 rounded-full bg-white/10 blur-xl pointer-events-none" />
        <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/20 flex items-center justify-center shrink-0">
              <School className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-100">JOIS Control Center</p>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">School Overview</h1>
              <p className="text-xs text-blue-100/90 mt-0.5">Live campus operations & academic activity</p>
            </div>
          </div>

          <button
            onClick={() => loadData()}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-white/15 hover:bg-white/25 border border-white/20 text-white transition-all active:scale-95"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Quick Mobile Action Strip */}
        <div className="relative z-10 flex items-center gap-2 overflow-x-auto no-scrollbar mt-4 pt-4 border-t border-white/15">
          {[
            { label: 'Attendance', view: View.ATTENDANCE, icon: CalendarCheck },
            { label: 'Students', view: View.STUDENTS, icon: Users },
            { label: 'Finance', view: View.FEES, icon: CreditCard },
            { label: 'Messages', view: View.COMMUNICATION, icon: MessageSquare },
            { label: 'Buses', view: View.TRANSPORT, icon: Bus }
          ].map(q => (
            <button
              key={q.view}
              onClick={() => onNavigate(q.view)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/15 text-[11px] font-bold whitespace-nowrap transition-all active:scale-95"
            >
              <q.icon className="w-3.5 h-3.5" /> {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* 2x2 Stat Cards on Mobile, 4 cols on Desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          icon={Users}
          label="Students"
          value={students.length}
          subValue="Enrolled"
          accentColor="#3BB5F0"
          lightColor="#EEF8FE"
          onClick={() => onNavigate(View.STUDENTS)}
        />
        <StatCard
          icon={Briefcase}
          label="Staff"
          value={staff.length}
          subValue="Educators"
          accentColor="#4BC83A"
          lightColor="#F0FBF0"
          onClick={() => onNavigate(View.STAFF)}
        />
        <StatCard
          icon={CalendarDays}
          label="Pending Leaves"
          value={pendingLeaves.length}
          subValue="Needs review"
          accentColor="#FFB800"
          lightColor="#FFFBEA"
          onClick={() => onNavigate(View.LEAVE)}
        />
        <StatCard
          icon={CreditCard}
          label="Open Invoices"
          value={pendingFeesCount}
          subValue="Fee dues"
          accentColor="#FF4B8B"
          lightColor="#FFF0F5"
          onClick={() => onNavigate(View.FEES)}
        />
      </div>

      {/* Enrollment + Leave */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 sm:gap-5">
        <div className="lg:col-span-3 bg-white rounded-2xl p-5 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#EEF8FE' }}>
                <GraduationCap className="w-4 h-4" style={{ color: '#3BB5F0' }} />
              </div>
              <h2 className="text-sm font-bold" style={{ color: '#1A2340' }}>Enrollment by Program</h2>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#9AA5B4' }}>Cap: 40</span>
          </div>

          <div className="space-y-4">
            {PROGRAMS.map(p => {
              const count = students.filter(s => s.program === p).length;
              const capacity = 40;
              const pct = Math.min(100, Math.round((count / capacity) * 100));
              const meta = PROGRAM_META[p] ?? PROGRAM_META['Little Seeds'];
              return (
                <button key={p} onClick={() => onFilterNavigate?.(p)} className="w-full text-left group">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold group-hover:opacity-75 transition-opacity" style={{ color: '#1A2340' }}>{p}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg" style={{ background: meta.light, color: meta.text, border: `1px solid ${meta.border}` }}>
                        {count}/{capacity}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5" style={{ color: meta.bar }} />
                    </div>
                  </div>
                  <div className="h-2.5 rounded-full overflow-hidden" style={{ background: '#F0F4F8' }}>
                    <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(4, pct)}%`, background: meta.bar }} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-2 bg-white rounded-2xl p-5 sm:p-6 flex flex-col" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#FFFBEA' }}>
                <CalendarDays className="w-4 h-4" style={{ color: '#FFB800' }} />
              </div>
              <h2 className="text-sm font-bold" style={{ color: '#1A2340' }}>Leave Requests</h2>
            </div>
            <button onClick={() => onNavigate(View.LEAVE)} className="text-[11px] font-bold hover:underline" style={{ color: '#3BB5F0' }}>
              View all →
            </button>
          </div>

          <div className="flex-1 space-y-2.5">
            {recentLeaves.length === 0 && (
              <p className="text-sm text-center py-6" style={{ color: '#9AA5B4' }}>No leave requests.</p>
            )}
            {recentLeaves.map((l: any, i: number) => {
              const c = avatarColors[i % avatarColors.length];
              const ss = leaveStatusStyle(l.status);
              return (
                <div key={l.id ?? i} className="flex items-center gap-3 p-3 rounded-xl bg-slate-50">
                  <div className="w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 text-white" style={{ background: c }}>
                    {(l.name ?? l.staffName ?? l.studentName ?? '?').split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold truncate" style={{ color: '#1A2340' }}>{l.name ?? l.staffName ?? l.studentName ?? 'Staff'}</p>
                    <p className="text-[10px] font-medium truncate" style={{ color: '#9AA5B4' }}>{l.reason ?? l.type ?? 'Leave'}</p>
                  </div>
                  {l.status === 'Pending' ? (
                    <div className="flex gap-1 shrink-0">
                      <button onClick={async () => { await db.update('leaveRequests', l.id, { status: 'Approved' }); loadData(); }} className="bg-emerald-100 text-emerald-700 px-2 py-1 rounded-lg text-[10px] font-bold">Approve</button>
                      <button onClick={async () => { await db.update('leaveRequests', l.id, { status: 'Rejected' }); loadData(); }} className="bg-rose-100 text-rose-700 px-2 py-1 rounded-lg text-[10px] font-bold">Reject</button>
                    </div>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-wide px-2.5 py-1 rounded-lg shrink-0" style={{ background: ss.bg, color: ss.color }}>
                      {l.status}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

const TeacherDashboard = ({
  onNavigate,
  currentUser,
}: {
  onNavigate: (view: View) => void;
  currentUser?: any;
}) => {
  const [assignedStudents, setAssignedStudents] = useState<Student[]>([]);
  const [presenceToday, setPresenceToday] = useState(0);
  const [lateToday, setLateToday] = useState(0);
  const [weeklyAtt, setWeeklyAtt] = useState<number[]>([]);
  const [myLeaves, setMyLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [program, setProgram] = useState<ProgramType | 'N/A'>('N/A');

  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveEndDate, setLeaveEndDate] = useState('');
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [allStudents, allLogs, allLeaves] = await Promise.all([
        db.getAll('students'),
        db.getAll('attendanceLogs'),
        db.getAll('leaveRequests'),
      ]);
      const ap = currentUser?.classAssigned as ProgramType || 'N/A';
      setProgram(ap);
      const myStudents = allStudents.filter((s: Student) => s.program === ap);
      setAssignedStudents(myStudents);

      const today = new Date().toISOString().split('T')[0];
      const ids = new Set(myStudents.map((s: Student) => s.id));
      setPresenceToday(allLogs.filter((l: any) => l.date === today && ids.has(l.studentId) && l.status === 'Present').length);
      setLateToday(allLogs.filter((l: any) => l.date === today && ids.has(l.studentId) && l.status === 'Late').length);

      const days: number[] = [];
      for (let d = 4; d >= 0; d--) {
        const dt = new Date(); dt.setDate(dt.getDate() - d);
        const ds = dt.toISOString().split('T')[0];
        const p = allLogs.filter((l: any) => l.date === ds && ids.has(l.studentId) && (l.status === 'Present' || l.status === 'Late')).length;
        days.push(myStudents.length > 0 ? Math.round((p / myStudents.length) * 100) : 0);
      }
      setWeeklyAtt(days);

      if (currentUser?.id) {
        setMyLeaves((allLeaves || []).filter((l: any) => l.staffId === currentUser.id));
      }
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadData();
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['students', 'attendanceLogs', 'attendanceRecords', 'leaveRequests'].includes(col)) {
        loadData();
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  const handleRequestLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingLeave(true);
    try {
      const newLeave: LeaveRequest = {
        id: `LR-${Date.now()}`,
        staffId: currentUser.id,
        staffName: currentUser.name || currentUser.firstName,
        type: 'Staff',
        startDate: leaveStartDate,
        endDate: leaveEndDate,
        reason: leaveReason,
        status: 'Pending',
        requestDate: new Date().toISOString().split('T')[0],
      };
      await db.create('leaveRequests', newLeave);
      setShowLeaveModal(false);
      setLeaveReason('');
      setLeaveStartDate('');
      setLeaveEndDate('');
      loadData();
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  if (loading) return <LoadingState />;

  const total = assignedStudents.length;
  const present = presenceToday + lateToday;
  const todayPct = total > 0 ? Math.round((present / total) * 100) : 0;
  const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const barColors = ['#FF4B8B', '#FFB800', '#4BC83A', '#3BB5F0', '#FF8C1A'];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-5 md:space-y-7 animate-fade-up pb-8">
      <div
        className="rounded-3xl p-5 sm:p-6 text-white shadow-lg relative overflow-hidden"
        style={{ background: 'linear-gradient(135deg, #047857 0%, #10b981 100%)' }}
      >
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-100">Teacher Portal</p>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">{currentUser?.name ?? 'Teacher'}'s Classroom</h1>
              <p className="text-xs text-emerald-100 mt-0.5">Assigned Class: <span className="font-bold text-white">{program}</span></p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 w-full md:w-auto">
            <button onClick={() => onNavigate(View.ATTENDANCE)} className="px-4 py-2 rounded-xl bg-white text-emerald-800 text-xs font-black uppercase tracking-wider">Mark Attendance</button>
            <button onClick={() => onNavigate(View.ACADEMICS)} className="px-4 py-2 rounded-xl bg-white/15 border border-white/25 text-white text-xs font-black uppercase tracking-wider">Homework</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={Users} label="Class Roster" value={total} subValue={program} accentColor="#3BB5F0" lightColor="#EEF8FE" onClick={() => onNavigate(View.STUDENTS)} />
        <StatCard icon={CalendarCheck} label="Present Today" value={`${present}/${total}`} subValue={`${lateToday} late`} accentColor="#4BC83A" lightColor="#F0FBF0" onClick={() => onNavigate(View.ATTENDANCE)} />
        <StatCard icon={TrendingUp} label="Today's Rate" value={`${todayPct}%`} subValue={todayPct >= 80 ? 'Great' : 'Check roll'} accentColor={todayPct >= 80 ? '#4BC83A' : '#FFB800'} lightColor={todayPct >= 80 ? '#F0FBF0' : '#FFFBEA'} />
        <StatCard icon={CalendarDays} label="My Leaves" value={myLeaves.filter(l => l.status === 'Pending').length} subValue="Pending" accentColor="#FF4B8B" lightColor="#FFF0F5" onClick={() => setShowLeaveModal(true)} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4 sm:gap-5">
        <div className="md:col-span-3 bg-white rounded-2xl p-5 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center gap-2 mb-5">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#F0FBF0' }}>
              <CalendarCheck className="w-4 h-4" style={{ color: '#4BC83A' }} />
            </div>
            <h2 className="text-sm font-bold" style={{ color: '#1A2340' }}>Weekly Attendance — {program}</h2>
          </div>
          <div className="flex items-end gap-3" style={{ height: '120px' }}>
            {dayLabels.map((day, i) => {
              const pct = weeklyAtt[i] ?? 0;
              return (
                <div key={day} className="flex-1 flex flex-col items-center gap-1.5">
                  <span className="text-[10px] font-bold text-slate-500">{pct}%</span>
                  <div className="w-full rounded-t-xl relative overflow-hidden" style={{ height: '80px', background: '#F0F4F8' }}>
                    <div className="absolute bottom-0 left-0 right-0 rounded-t-xl transition-all duration-700" style={{ height: `${Math.max(8, pct)}%`, background: barColors[i % barColors.length] }} />
                  </div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">{day}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="md:col-span-2 bg-white rounded-2xl p-5 sm:p-6 flex flex-col" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#FFF0F5' }}>
                <CalendarDays className="w-4 h-4" style={{ color: '#FF4B8B' }} />
              </div>
              <h2 className="text-sm font-bold" style={{ color: '#1A2340' }}>My Leave Requests</h2>
            </div>
            <button onClick={() => setShowLeaveModal(true)} className="text-[11px] font-bold hover:underline" style={{ color: '#FF4B8B' }}>+ New</button>
          </div>

          {myLeaves.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 gap-2">
              <CheckCircle2 className="w-10 h-10" style={{ color: '#4BC83A' }} />
              <p className="text-sm font-medium text-slate-400">No leave requests</p>
            </div>
          ) : (
            <div className="flex-1 space-y-2.5 overflow-y-auto max-h-[200px] no-scrollbar">
              {myLeaves.map((l: any) => (
                <div key={l.id} className="flex items-center gap-3 p-3 rounded-xl bg-slate-50">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold truncate text-slate-900">{l.reason}</p>
                    <p className="text-[10px] text-slate-400">{l.startDate} – {l.endDate}</p>
                  </div>
                  <span className={`text-[9px] font-bold uppercase px-2.5 py-1 rounded-lg ${l.status === 'Approved' ? 'bg-emerald-50 text-emerald-700' : l.status === 'Rejected' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                    {l.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showLeaveModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl relative">
            <button onClick={() => setShowLeaveModal(false)} className="absolute top-5 right-5 p-2 text-slate-400 hover:text-slate-900 rounded-full bg-slate-50"><X className="w-4 h-4" /></button>
            <h3 className="text-xl font-black text-slate-900 mb-5">Request Leave</h3>
            <form onSubmit={handleRequestLeave} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Start Date</label>
                  <input type="date" required value={leaveStartDate} onChange={e => setLeaveStartDate(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">End Date</label>
                  <input type="date" required value={leaveEndDate} onChange={e => setLeaveEndDate(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Reason</label>
                <textarea required value={leaveReason} onChange={e => setLeaveReason(e.target.value)} placeholder="Explain reason..." className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm h-24 resize-none" />
              </div>
              <button type="submit" disabled={isSubmittingLeave} className="w-full bg-slate-900 text-white py-3.5 rounded-xl font-black uppercase tracking-widest">
                {isSubmittingLeave ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Submit Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

const ParentDashboard = ({
  onNavigate,
  currentUser,
}: {
  onNavigate: (view: View) => void;
  currentUser?: any;
}) => {
  const [child, setChild] = useState<Student | null>(null);
  const [homework, setHomework] = useState<Homework[]>([]);
  const [pendingFees, setPendingFees] = useState(0);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const myChild = currentUser;
      setChild(myChild || null);
      if (myChild) {
        const [invoices, homeworkData] = await Promise.all([
          db.getAll('invoices'),
          schoolService.getHomework(UserRole.PARENT, [myChild.program], [myChild.id]),
        ]);
        const dues = (invoices || [])
          .filter((i: any) => i.studentId === myChild.id && i.status !== 'Paid')
          .reduce((sum: number, i: any) => sum + Number(i.amount || 0), 0);
        setPendingFees(dues);
        setHomework((homeworkData || []).sort((a: Homework, b: Homework) =>
          new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime()
        ));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadData();
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (['invoices', 'homework', 'students', 'attendanceLogs'].includes(col)) {
        loadData(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  if (loading) return <LoadingState />;
  if (!child) return (
    <div className="m-4 p-10 text-center text-xs font-bold uppercase tracking-widest rounded-2xl bg-rose-50 text-rose-600 border border-rose-200">
      No linked student found.
    </div>
  );

  const pendingHW = homework.filter(h => h.status !== 'Closed');
  const attNum = parseFloat(String(child.attendance)) || 100;
  const attGood = attNum >= 85;
  const hwColors = ['#FF4B8B', '#3BB5F0', '#FFB800', '#4BC83A', '#FF8C1A'];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto space-y-5 md:space-y-6 animate-fade-up pb-8">
      {/* Vibrant Parent Hero */}
      <div
        className="rounded-3xl p-5 sm:p-7 text-white shadow-lg relative overflow-hidden"
        style={{ background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)' }}
      >
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 sm:gap-6">
          <div className="shrink-0">
            {child.image ? (
              <img src={child.image} alt={child.name} className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-cover shadow-xl border-4 border-white/25" />
            ) : (
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl flex items-center justify-center text-3xl font-black bg-white/15 border-4 border-white/25">
                {child.name?.[0] ?? '?'}
              </div>
            )}
          </div>
          <div className="flex-1 text-center sm:text-left min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-100 mb-1">Student Account</p>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight mb-2.5 truncate">{child.name}</h1>
            <div className="flex flex-wrap justify-center sm:justify-start gap-2">
              <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-white/20">{child.program}</span>
              <span className="px-3 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider bg-white/15">ID: {child.id}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar mt-4 pt-4 border-t border-white/15">
          {[
            { label: 'Pay Fees', view: View.FEES, icon: CreditCard },
            { label: 'Request Leave', view: View.LEAVE, icon: CalendarDays },
            { label: 'Messages', view: View.COMMUNICATION, icon: MessageSquare },
            { label: 'Documents', view: View.DOCUMENTS, icon: BookOpen }
          ].map(q => (
            <button
              key={q.view}
              onClick={() => onNavigate(q.view)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-[11px] font-bold whitespace-nowrap transition-all"
            >
              <q.icon className="w-3.5 h-3.5" /> {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard
          icon={CalendarCheck}
          label="Attendance"
          value={`${attNum}%`}
          subValue={attGood ? 'Good standing' : 'Needs focus'}
          accentColor={attGood ? '#4BC83A' : '#FFB800'}
          lightColor={attGood ? '#F0FBF0' : '#FFFBEA'}
          onClick={() => onNavigate(View.ATTENDANCE)}
        />
        <StatCard
          icon={CreditCard}
          label="Pending Fees"
          value={`₹${pendingFees.toLocaleString('en-IN')}`}
          subValue={pendingFees > 0 ? 'Tap to pay' : 'All paid'}
          accentColor={pendingFees > 0 ? '#FF4B8B' : '#4BC83A'}
          lightColor={pendingFees > 0 ? '#FFF0F5' : '#F0FBF0'}
          onClick={() => onNavigate(View.FEES)}
        />
        <div className="col-span-2 sm:col-span-1">
          <StatCard
            icon={BookOpen}
            label="Homework"
            value={pendingHW.length}
            subValue={pendingHW.length > 0 ? `Next: ${pendingHW[0]?.title}` : 'All caught up!'}
            accentColor="#3BB5F0"
            lightColor="#EEF8FE"
            onClick={() => onNavigate(View.ACADEMICS)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4 sm:gap-5">
        <div className="md:col-span-2 bg-white rounded-2xl p-5 sm:p-6" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center gap-2 mb-5">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#F0FBF0' }}>
              <CalendarCheck className="w-4 h-4" style={{ color: '#4BC83A' }} />
            </div>
            <h2 className="text-sm font-bold text-slate-900">Attendance Breakdown</h2>
          </div>
          <div className="flex flex-col items-center mb-5">
            <div
              className="w-24 h-24 rounded-full flex items-center justify-center mb-2"
              style={{ border: `4px solid ${attGood ? '#4BC83A' : '#FFB800'}`, background: attGood ? '#F0FBF0' : '#FFFBEA' }}
            >
              <span className="text-2xl font-black" style={{ color: attGood ? '#217A15' : '#A07000' }}>{attNum}%</span>
            </div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Overall Rate</p>
          </div>
          {[
            { label: 'Present', pct: attNum, color: '#4BC83A' },
            { label: 'Late', pct: Math.min(8, (100 - attNum) / 2), color: '#FFB800' },
            { label: 'Absent', pct: Math.max(0, 100 - attNum - 4), color: '#FF4B8B' },
          ].map(row => (
            <div key={row.label} className="flex items-center gap-3 mb-2.5 last:mb-0">
              <span className="text-[11px] font-medium w-12 text-slate-500">{row.label}</span>
              <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-slate-100">
                <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(2, row.pct)}%`, background: row.color }} />
              </div>
              <span className="text-[11px] font-bold w-8 text-right text-slate-900">{Math.round(row.pct)}%</span>
            </div>
          ))}
        </div>

        <div className="md:col-span-3 bg-white rounded-2xl p-5 sm:p-6 flex flex-col" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: '#EEF8FE' }}>
                <BookOpen className="w-4 h-4" style={{ color: '#3BB5F0' }} />
              </div>
              <h2 className="text-sm font-bold text-slate-900">Upcoming Assignments</h2>
            </div>
            <button onClick={() => onNavigate(View.ACADEMICS)} className="text-[11px] font-bold hover:underline" style={{ color: '#3BB5F0' }}>
              View all →
            </button>
          </div>

          {pendingHW.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 gap-3">
              <CheckCircle2 className="w-10 h-10" style={{ color: '#4BC83A' }} />
              <p className="text-sm font-medium text-slate-400">No pending homework!</p>
            </div>
          ) : (
            <div className="flex-1 space-y-2.5">
              {pendingHW.slice(0, 4).map((hw, i) => (
                <div key={hw.id} className="flex items-center gap-3 p-3.5 rounded-xl group bg-slate-50">
                  <div className="w-1.5 h-10 rounded-full shrink-0" style={{ background: hwColors[i % hwColors.length] }} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold truncate text-slate-900">{hw.title}</p>
                    <p className="text-[10px] font-medium mt-0.5 text-slate-400">
                      {hw.subject} · Due <span className="font-bold text-slate-600">{new Date(hw.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                    </p>
                  </div>
                  <button
                    onClick={() => onNavigate(View.ACADEMICS)}
                    className="text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                    style={{ background: '#EEF8FE', color: '#3BB5F0' }}
                  >
                    View
                  </button>
                </div>
              ))}
            </div>
          )}

          {pendingHW.length > 0 && (
            <div className="mt-4 pt-3 flex items-center gap-2 border-t border-slate-100">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ color: '#FFB800' }} />
              <p className="text-[11px] font-medium text-slate-400">
                {pendingHW.length} assignment{pendingHW.length > 1 ? 's' : ''} pending
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const Dashboard: React.FC<DashboardProps> = ({ role, onNavigate, onFilterNavigate, currentUser }) => {
  const renderContent = () => {
    switch (role) {
      case UserRole.PARENT: return <ParentDashboard onNavigate={onNavigate} currentUser={currentUser} />;
      case UserRole.TEACHER: return <TeacherDashboard onNavigate={onNavigate} currentUser={currentUser} />;
      case UserRole.TRANSPORT:
        return (
          <div className="p-4 sm:p-6 md:p-8 max-w-4xl mx-auto space-y-5 animate-fade-up">
            <div className="rounded-3xl p-6 text-white shadow-lg" style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e40af 100%)' }}>
              <p className="text-[10px] font-bold uppercase tracking-widest text-blue-200 mb-1">Transport Operations</p>
              <h1 className="text-2xl font-black">Bus Manager Portal</h1>
              <p className="text-xs text-blue-100 mt-1 mb-5">Manage live fleet tracking, route delays, and campus gate cameras.</p>
              <div className="flex flex-wrap gap-3">
                <button onClick={() => onNavigate(View.TRANSPORT)} className="px-5 py-2.5 bg-white text-blue-900 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2"><Bus className="w-4 h-4" /> Bus Tracking</button>
                <button onClick={() => onNavigate(View.SAFETY)} className="px-5 py-2.5 bg-white/15 border border-white/25 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Cameras</button>
              </div>
            </div>
          </div>
        );
      default: return <AdminDashboard onNavigate={onNavigate} onFilterNavigate={onFilterNavigate} />;
    }
  };

  return <div className="w-full min-h-full bg-slate-50">{renderContent()}</div>;
};
