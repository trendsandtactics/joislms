import React, { useState, useEffect, useCallback } from 'react';
import { UserRole, LeaveRequest } from '../types';
import { db } from '../services/persistence';
import { CalendarDays, Plus, Check, X, Clock, Calendar, AlertCircle, Loader2, Info, UserCheck } from 'lucide-react';
import { getLinkedChildrenForParent } from '../services/financeService';
import { formatSchoolDate, getSchoolDateString } from '../services/formatters';
import { formatTimingRestrictionMessage, isWithinTimingWindow } from '../services/timingConfig';
import { ToastType } from '../components/Toast';
import { ChildSwitcher } from '../components/ui/StateViews';

interface LeaveProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  currentUser?: any;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
}

export const Leave: React.FC<LeaveProps> = ({ role, showToast, currentUser, selectedChildId, onSelectChild }) => {
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [studentsList, setStudentsList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const isParent = role === UserRole.PARENT;
  const isAdmin = role === UserRole.ADMIN || role === UserRole.FOUNDER;
  const isTeacher = role === UserRole.TEACHER;

  const [activeTab, setActiveTab] = useState<'student-waiting' | 'student-all' | 'staff-waiting' | 'staff-all' | 'my'>(
    isTeacher ? 'my' : 'student-waiting'
  );
  const [showModal, setShowModal] = useState(false);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [leaveType, setLeaveType] = useState('Casual Leave');
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadLeaveRequests = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, staffData, studentsData] = await Promise.all([
        db.getAll('leaveRequests'),
        db.getAll('staff'),
        db.getAll('students')
      ]);
      setStaffList(staffData || []);
      setStudentsList(studentsData || []);

      const sorted = (data || []).sort((a: LeaveRequest, b: LeaveRequest) =>
        (b.requestDate || '').localeCompare(a.requestDate || '') || b.id.localeCompare(a.id)
      );

      if (isParent) {
        const linked = getLinkedChildrenForParent(currentUser, studentsData || []);
        const child = linked.find(c => c.id === selectedChildId) || linked[0] || null;
        setRequests(child ? sorted.filter((r: LeaveRequest) => r.studentId === child.id) : []);
      } else {
        setRequests(sorted);
      }
    } catch (error) {
      console.error('Failed to load leave requests:', error);
      showToast?.('Load Error', 'error', 'Could not load leave requests.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isParent, currentUser, selectedChildId, showToast]);

  useEffect(() => {
    loadLeaveRequests();
    const sub = db.subscribe('leaveRequests', () => { loadLeaveRequests(true); });
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'leaveRequests') loadLeaveRequests(true);
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => {
      sub.unsubscribe();
      window.removeEventListener('jois:realtime', handleRealtime);
    };
  }, [loadLeaveRequests]);

  const openLeaveModal = (onBehalf = false) => {
    setFormError('');
    setStartDate('');
    setEndDate('');
    setReason('');
    setLeaveType('Casual Leave');
    if (isAdmin && onBehalf) {
      const firstOther = staffList.find(s => s.id !== currentUser?.id);
      setSelectedStaffId(firstOther?.id || currentUser?.id || '');
    } else {
      setSelectedStaffId(currentUser?.id || '');
    }
    setShowModal(true);
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!startDate || !endDate) {
      setFormError('Both start date and end date are required.');
      return;
    }
    if (endDate < startDate) {
      setFormError('End date cannot be earlier than start date.');
      return;
    }
    if (!reason.trim()) {
      setFormError('Please enter a valid reason for the leave request.');
      return;
    }

    setIsSubmitting(true);
    let newRequest: LeaveRequest;

    if (isParent) {
      const linked = getLinkedChildrenForParent(currentUser, studentsList);
      const child = linked.find(c => c.id === selectedChildId) || linked[0] || null;
      if (!child) {
        setFormError('No linked student found on this account.');
        setIsSubmitting(false);
        return;
      }
      newRequest = {
        id: `LR-${Date.now()}`,
        studentId: child.id,
        studentName: child.name,
        parentId: child.parentId,
        type: 'Student',
        startDate,
        endDate,
        reason: reason.trim(),
        status: 'Pending',
        requestDate: getSchoolDateString(),
        submittedBy: currentUser?.id || child.parentId,
        submittedByName: currentUser?.name || currentUser?.fatherName || currentUser?.motherName || 'Parent',
        submittedByRole: 'Parent',
        onBehalfOf: false
      };
    } else {
      const targetStaffId = (isAdmin && selectedStaffId) ? selectedStaffId : currentUser?.id;
      const targetStaff = staffList.find(s => s.id === targetStaffId) || currentUser;
      const onBehalf = Boolean(isAdmin && targetStaffId && targetStaffId !== currentUser?.id);

      newRequest = {
        id: `LR-${Date.now()}`,
        staffId: targetStaffId,
        staffName: targetStaff?.name || targetStaff?.firstName || 'Staff',
        type: 'Staff',
        startDate,
        endDate,
        reason: `[${leaveType}] ${reason.trim()}`,
        status: onBehalf ? 'Approved' : 'Pending',
        requestDate: getSchoolDateString(),
        submittedBy: currentUser?.id,
        submittedByName: currentUser?.name || currentUser?.firstName || role,
        submittedByRole: role,
        onBehalfOf: onBehalf
      };
    }

    try {
      await db.create('leaveRequests', newRequest);
      setShowModal(false);
      setStartDate('');
      setEndDate('');
      setReason('');
      showToast?.(
        newRequest.onBehalfOf ? 'Staff Leave Logged' : 'Leave Request Submitted',
        'success',
        newRequest.onBehalfOf
          ? `Recorded by ${newRequest.submittedByName} on behalf of ${newRequest.staffName}.`
          : 'Your request has been sent for review.'
      );
      await loadLeaveRequests(true);
    } catch (err: any) {
      setFormError(err?.message || 'Could not submit leave request.');
      showToast?.('Error', 'error', err?.message || 'Could not send the request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAction = async (req: LeaveRequest, status: 'Approved' | 'Rejected') => {
    try {
      await db.update('leaveRequests', req.id, { status });
      setRequests(prev => prev.map(r => r.id === req.id ? { ...r, status } : r));
      showToast?.(`Leave ${status}`, 'info', `${req.studentName || req.staffName}'s leave marked ${status}.`);
    } catch (e: any) {
      showToast?.('Error', 'error', e?.message || 'Could not save the decision.');
    }
  };

  const linkedChildren = isParent ? getLinkedChildrenForParent(currentUser, studentsList) : [];
  const activeChild = isParent ? (linkedChildren.find(c => c.id === selectedChildId) || linkedChildren[0] || null) : null;

  const filteredRequests = requests.filter(r => {
    if (activeTab === 'my') return r.staffId === currentUser?.id;
    if (activeTab === 'student-waiting') return (r.type === 'Student' || !r.type) && r.status === 'Pending';
    if (activeTab === 'student-all') return r.type === 'Student' || !r.type;
    if (activeTab === 'staff-waiting') return r.type === 'Staff' && r.status === 'Pending';
    if (activeTab === 'staff-all') return r.type === 'Staff';
    return true;
  });

  const withinLeaveWindow = isWithinTimingWindow('leave');

  return (
    <div className="p-4 md:p-6 h-full overflow-y-auto pb-24 max-w-7xl mx-auto w-full space-y-5">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-blue-500" /> Leave Management
          </h2>
          <p className="text-slate-500 text-sm">
            {isParent ? 'Request and track leave for your child.' : isTeacher ? 'Submit your own leave or review student requests.' : 'Review leave requests or create leave on behalf of staff.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => openLeaveModal(true)}
              className="min-h-[44px] bg-slate-900 text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-black shadow-sm flex items-center gap-2"
            >
              <UserCheck className="w-4 h-4" /> Create for Staff
            </button>
          )}
          <button
            type="button"
            onClick={() => openLeaveModal(false)}
            className="min-h-[44px] bg-blue-600 text-white px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-blue-700 shadow-sm flex items-center gap-2"
          >
            <Plus className="w-4 h-4" /> {isParent ? 'Apply for Child' : 'Apply My Leave'}
          </button>
        </div>
      </div>

      {/* Clear Configured Timing Window Banner */}
      <div className={`rounded-xl px-4 py-2.5 border flex items-start gap-2.5 text-xs ${withinLeaveWindow ? 'bg-blue-50/70 border-blue-200 text-blue-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{formatTimingRestrictionMessage('leave', role, { isActionBlocked: !withinLeaveWindow })}</span>
      </div>

      {isParent && (
        <ChildSwitcher
          childrenList={linkedChildren}
          selectedChildId={activeChild?.id || null}
          onSelect={(id) => onSelectChild?.(id)}
        />
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center h-56 text-slate-400">
          <Loader2 className="w-9 h-9 animate-spin mb-3" />
          <p className="font-black uppercase tracking-widest text-xs">Loading leave records...</p>
        </div>
      ) : isParent ? (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-slate-200"><p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Total</p><h3 className="text-2xl font-black text-slate-800">{requests.length}</h3></div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200"><p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Pending</p><h3 className="text-2xl font-black text-amber-500">{requests.filter(r => r.status === 'Pending').length}</h3></div>
            <div className="bg-white p-4 rounded-2xl border border-slate-200"><p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Approved</p><h3 className="text-2xl font-black text-emerald-500">{requests.filter(r => r.status === 'Approved').length}</h3></div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-slate-200 font-bold text-sm text-slate-700">
              Leave History {activeChild ? `— ${activeChild.name}` : ''}
            </div>
            <div className="divide-y divide-slate-100">
              {requests.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400 font-medium">No leave requests submitted yet.</div>
              ) : requests.map((req) => (
                <div key={req.id} className="p-4 md:p-5 flex items-start gap-4 hover:bg-slate-50">
                  <div className={`mt-1 p-2 rounded-lg ${req.status === 'Approved' ? 'bg-green-100 text-green-600' : req.status === 'Rejected' ? 'bg-red-100 text-red-600' : 'bg-yellow-100 text-yellow-600'}`}>
                    {req.status === 'Approved' ? <Check className="w-5 h-5" /> : req.status === 'Rejected' ? <X className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase ${req.status === 'Approved' ? 'bg-green-100 text-green-700' : req.status === 'Rejected' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>{req.status}</span>
                      <span className="text-xs text-slate-400">Requested {formatSchoolDate(req.requestDate)}</span>
                    </div>
                    <h4 className="font-bold text-slate-800">{formatSchoolDate(req.startDate)} – {formatSchoolDate(req.endDate)}</h4>
                    <p className="text-sm text-slate-600 mt-1">{req.reason}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col min-h-[420px] overflow-hidden">
          <div className="border-b border-slate-200 flex overflow-x-auto no-scrollbar">
            <button type="button" onClick={() => setActiveTab('my')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 whitespace-nowrap ${activeTab === 'my' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500'}`}>My Leaves</button>
            <button type="button" onClick={() => setActiveTab('staff-waiting')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 whitespace-nowrap ${activeTab === 'staff-waiting' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500'}`}>
              Staff Pending ({requests.filter(r => r.type === 'Staff' && r.status === 'Pending').length})
            </button>
            <button type="button" onClick={() => setActiveTab('staff-all')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 whitespace-nowrap ${activeTab === 'staff-all' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500'}`}>Staff All</button>
            <button type="button" onClick={() => setActiveTab('student-waiting')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 whitespace-nowrap ${activeTab === 'student-waiting' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500'}`}>
              Student Pending ({requests.filter(r => (r.type === 'Student' || !r.type) && r.status === 'Pending').length})
            </button>
            <button type="button" onClick={() => setActiveTab('student-all')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 whitespace-nowrap ${activeTab === 'student-all' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500'}`}>Student All</button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-slate-50/30">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredRequests.length === 0 ? (
                <div className="col-span-full py-16 text-center text-slate-400 font-medium text-sm">No requests in this view.</div>
              ) : filteredRequests.map((req) => {
                const canReview = req.status === 'Pending' && (
                  isAdmin || (isTeacher && req.type !== 'Staff')
                );
                const submitterLabel = req.submittedByName
                  ? `${req.submittedByName}${req.submittedByRole ? ` (${req.submittedByRole})` : ''}`
                  : (req.type === 'Staff' ? `${req.staffName || 'Staff'} (Self)` : 'Parent');

                return (
                  <div key={req.id} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-3">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center text-white font-bold shrink-0">
                          {(req.studentName || req.staffName || '?').charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-bold text-slate-800 text-sm truncate">{req.studentName || req.staffName}</h4>
                          <p className="text-[10px] text-slate-400 font-mono truncate">
                            {req.type === 'Staff' ? `Staff ID: ${req.staffId}` : `Student ID: ${req.studentId}`}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase shrink-0 ${req.status === 'Approved' ? 'bg-green-100 text-green-700' : req.status === 'Rejected' ? 'bg-rose-100 text-rose-700' : 'bg-yellow-100 text-yellow-700'}`}>
                        {req.status}
                      </span>
                    </div>

                    {req.onBehalfOf && (
                      <div className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700">
                        Submitted by {submitterLabel} on behalf of {req.staffName}
                      </div>
                    )}

                    <div className="bg-slate-50 rounded-lg p-3 border border-slate-100 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                        <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                        {formatSchoolDate(req.startDate)} – {formatSchoolDate(req.endDate)}
                      </div>
                      <p className="text-xs text-slate-600 italic break-words">"{req.reason}"</p>
                      <p className="text-[10px] font-semibold text-slate-400 pt-1">
                        Submitted by: <span className="text-slate-600">{submitterLabel}</span> • {formatSchoolDate(req.requestDate)}
                      </p>
                    </div>

                    {canReview && (
                      <div className="flex gap-2 mt-auto">
                        <button type="button" onClick={() => handleAction(req, 'Approved')} className="min-h-[40px] flex-1 bg-emerald-500 hover:bg-emerald-600 text-white py-2 rounded-lg text-xs font-bold">Approve</button>
                        <button type="button" onClick={() => handleAction(req, 'Rejected')} className="min-h-[40px] flex-1 bg-rose-500 hover:bg-rose-600 text-white py-2 rounded-lg text-xs font-bold">Reject</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl">
            <div className="flex justify-between items-center mb-5">
              <h3 className="text-xl font-bold text-slate-800">
                {isParent ? 'Apply Student Leave' : (isAdmin && selectedStaffId && selectedStaffId !== currentUser?.id) ? 'Create Leave for Staff' : 'Apply My Leave'}
              </h3>
              <button onClick={() => setShowModal(false)} aria-label="Close leave modal" className="p-2 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleCreateRequest} className="space-y-4">
              {!isParent && isAdmin && (
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Apply For</label>
                  <select value={selectedStaffId || currentUser?.id || ''} onChange={e => setSelectedStaffId(e.target.value)} className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white text-sm font-semibold">
                    <option value={currentUser?.id || ''}>Myself ({currentUser?.name || 'Admin'})</option>
                    {staffList.filter(s => s.id !== currentUser?.id).map(s => (
                      <option key={s.id} value={s.id}>{s.name} ({s.role}) — On behalf of staff</option>
                    ))}
                  </select>
                </div>
              )}
              {!isParent && (
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Leave Type</label>
                  <select value={leaveType} onChange={e => setLeaveType(e.target.value)} className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white text-sm font-semibold">
                    <option value="Casual Leave">Casual Leave</option>
                    <option value="Sick Leave">Sick Leave</option>
                    <option value="Paid Leave">Paid Leave</option>
                    <option value="Maternity/Paternity">Maternity/Paternity</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Start Date *</label>
                  <input type="date" required value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl bg-white text-sm font-semibold" />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">End Date *</label>
                  <input type="date" required value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl bg-white text-sm font-semibold" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Reason *</label>
                <textarea required value={reason} onChange={e => setReason(e.target.value)} placeholder={isParent ? 'Why is the student away?' : 'Reason for leave'} className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white h-24 resize-none text-sm" />
              </div>
              {formError && (
                <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" /> {formError}
                </div>
              )}
              <button type="submit" disabled={isSubmitting} className="w-full min-h-[44px] bg-blue-600 text-white py-3 rounded-xl font-black text-xs uppercase tracking-widest hover:bg-blue-700 shadow-lg disabled:opacity-50 flex items-center justify-center gap-2">
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {isAdmin && selectedStaffId && selectedStaffId !== currentUser?.id ? 'Record Leave on Behalf' : 'Submit Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
