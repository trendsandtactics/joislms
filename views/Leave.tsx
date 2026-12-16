import React, { useState, useEffect, useCallback } from 'react';
import { UserRole, LeaveRequest } from '../types';
import { db } from '../services/persistence';
import { CalendarDays, Plus, Check, X, Clock, Calendar, AlertCircle, Loader2 } from 'lucide-react';
import { getMyChild } from '../data/mockData';
import { ToastType } from '../components/Toast';

interface LeaveProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  currentUser?: any;
}

export const Leave: React.FC<LeaveProps> = ({ role, showToast, currentUser }) => {
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'student-waiting' | 'student-all' | 'staff-waiting' | 'staff-all' | 'my'>('student-waiting');
  const [showModal, setShowModal] = useState(false);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [leaveType, setLeaveType] = useState('Casual Leave');
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isParent = role === UserRole.PARENT;

  const loadLeaveRequests = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, staffData, studentsData] = await Promise.all([
        db.getAll('leaveRequests'),
        db.getAll('staff'),
        db.getAll('students')
      ]);
      setStaffList(staffData || []);
      const child = isParent ? getMyChild(currentUser, studentsData) : null;

      if (isParent && child) {
        setRequests(
          (data || [])
            .filter((r: LeaveRequest) => r.studentId === child.id)
            .sort((a: LeaveRequest, b: LeaveRequest) => (b.requestDate || '').localeCompare(a.requestDate || ''))
        );
      } else {
        setRequests((data || []).sort((a: LeaveRequest, b: LeaveRequest) => (b.requestDate || '').localeCompare(a.requestDate || '')));
      }
    } catch (error) {
      console.error('Failed to load leave requests:', error);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isParent, currentUser]);

  useEffect(() => {
    loadLeaveRequests();
    const sub = db.subscribe('leaveRequests', () => { loadLeaveRequests(true); });
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'leaveRequests') {
        loadLeaveRequests(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => {
      sub.unsubscribe();
      window.removeEventListener('jois:realtime', handleRealtime);
    };
  }, [loadLeaveRequests]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    let newRequest: LeaveRequest;

    if (isParent) {
      const studentsData = await db.getAll('students');
      const child = getMyChild(currentUser, studentsData);
      if (!child) {
        showToast?.('No Student', 'error', 'No student found on this account.');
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
        reason,
        status: 'Pending',
        requestDate: new Date().toISOString().split('T')[0]
      };
    } else {
      const targetStaffId = (role === UserRole.ADMIN && selectedStaffId) ? selectedStaffId : currentUser?.id;
      const targetStaff = staffList.find(s => s.id === targetStaffId) || currentUser;

      newRequest = {
        id: `LR-${Date.now()}`,
        staffId: targetStaffId,
        staffName: targetStaff?.name || targetStaff?.firstName || 'Staff',
        type: 'Staff',
        startDate,
        endDate,
        reason: `[${leaveType}] ${reason}`,
        status: (role === UserRole.ADMIN && targetStaffId !== currentUser?.id) ? 'Approved' : 'Pending',
        requestDate: new Date().toISOString().split('T')[0]
      };
    }

    try {
      await db.create('leaveRequests', newRequest);
      setShowModal(false);
      setStartDate('');
      setEndDate('');
      setReason('');
      showToast?.('Sent', 'success', 'Leave request submitted.');
      await loadLeaveRequests();
    } catch (err) {
      showToast?.('Error', 'error', 'Could not send the request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAction = async (id: string, status: 'Approved' | 'Rejected') => {
    try {
      await db.update('leaveRequests', id, { status });
      setRequests(prev => prev.map(r => r.id === id ? { ...r, status } : r));
      showToast?.(`Leave ${status}`, 'info', 'Record has been updated.');
    } catch (e) {
      showToast?.('Error', 'error', 'Could not save the decision.');
    }
  };

  const filteredRequests = requests.filter(r => {
    if (activeTab === 'my') return r.staffId === currentUser?.id;
    if (activeTab === 'student-waiting') return (r.type === 'Student' || !r.type) && r.status === 'Pending';
    if (activeTab === 'student-all') return r.type === 'Student' || !r.type;
    if (activeTab === 'staff-waiting') return r.type === 'Staff' && r.status === 'Pending';
    if (activeTab === 'staff-all') return r.type === 'Staff';
    return true;
  });

  return (
    <div className="p-4 md:p-6 h-full overflow-y-auto">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-blue-500" /> Holiday & Sick Leave
          </h2>
          <p className="text-slate-500 text-sm">{isParent ? 'Request leave for your child.' : 'Manage student and staff leave requests.'}</p>
        </div>
        <button onClick={() => setShowModal(true)} className="bg-blue-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold hover:bg-blue-700 shadow-sm flex items-center gap-2 transition-all">
          <Plus className="w-4 h-4" /> {isParent ? 'Ask for Leave' : 'Request Leave'}
        </button>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center h-64 text-slate-400"><Loader2 className="w-10 h-10 animate-spin mb-4" /><p className="font-black uppercase tracking-widest text-xs">Loading...</p></div>
      ) : isParent ? (
        <div className="space-y-6">
          <div className="grid grid-cols-3 gap-3 md:gap-6">
            <div className="bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm"><p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Total</p><h3 className="text-2xl md:text-3xl font-black text-slate-800">{requests.length}</h3></div>
            <div className="bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm"><p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Pending</p><h3 className="text-2xl md:text-3xl font-black text-amber-500">{requests.filter(r => r.status === 'Pending').length}</h3></div>
            <div className="bg-white p-4 md:p-6 rounded-2xl border border-slate-200 shadow-sm"><p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Approved</p><h3 className="text-2xl md:text-3xl font-black text-emerald-500">{requests.filter(r => r.status === 'Approved').length}</h3></div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">Leave History</div>
            <div className="divide-y divide-slate-100">
              {requests.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400 font-medium">No leave requests submitted yet.</div>
              ) : requests.map((req) => (
                <div key={req.id} className="p-4 md:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                  <div className="flex items-start gap-4">
                    <div className={`mt-1 p-2 rounded-lg ${req.status === 'Approved' ? 'bg-green-100 text-green-600' : req.status === 'Rejected' ? 'bg-red-100 text-red-600' : 'bg-yellow-100 text-yellow-600'}`}>
                      {req.status === 'Approved' ? <Check className="w-5 h-5" /> : req.status === 'Rejected' ? <X className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${req.status === 'Approved' ? 'bg-green-100 text-green-700' : req.status === 'Rejected' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>{req.status}</span>
                        <span className="text-xs text-slate-400">{req.requestDate}</span>
                      </div>
                      <h4 className="font-bold text-slate-800">{req.startDate} to {req.endDate}</h4>
                      <p className="text-sm text-slate-600 mt-1">{req.reason}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col min-h-[420px] overflow-hidden">
          <div className="border-b border-slate-200 flex overflow-x-auto no-scrollbar">
            <button onClick={() => setActiveTab('student-waiting')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'student-waiting' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              Student: Pending {requests.filter(r => (r.type === 'Student' || !r.type) && r.status === 'Pending').length > 0 && <span className="bg-amber-500 text-white text-[10px] px-2 py-0.5 rounded-full ml-1">{requests.filter(r => (r.type === 'Student' || !r.type) && r.status === 'Pending').length}</span>}
            </button>
            <button onClick={() => setActiveTab('student-all')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'student-all' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>Student: All</button>
            <button onClick={() => setActiveTab('staff-waiting')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'staff-waiting' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              Staff: Pending {requests.filter(r => r.type === 'Staff' && r.status === 'Pending').length > 0 && <span className="bg-amber-500 text-white text-[10px] px-2 py-0.5 rounded-full ml-1">{requests.filter(r => r.type === 'Staff' && r.status === 'Pending').length}</span>}
            </button>
            <button onClick={() => setActiveTab('staff-all')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'staff-all' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>Staff: All</button>
            <button onClick={() => setActiveTab('my')} className={`px-5 py-4 text-xs md:text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'my' ? 'border-blue-500 text-blue-600 bg-blue-50/50' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>My Leaves</button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-slate-50/30">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredRequests.length === 0 ? (
                <div className="col-span-full py-20 text-center text-slate-400 font-medium">No requests in this view.</div>
              ) : (
                filteredRequests.map((req) => (
                  <div key={req.id} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-blue-600 rounded-full flex items-center justify-center text-white font-bold">{(req.studentName || req.staffName || '?').charAt(0)}</div>
                        <div>
                          <h4 className="font-bold text-slate-800 text-sm">{req.studentName || req.staffName}</h4>
                          <p className="text-[10px] text-slate-400 font-mono">{req.type === 'Staff' ? `Staff ID: ${req.staffId}` : `Student ID: ${req.studentId}`}</p>
                        </div>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-full uppercase ${req.status === 'Approved' ? 'bg-green-100 text-green-700' : req.status === 'Rejected' ? 'bg-rose-100 text-rose-700' : 'bg-yellow-100 text-yellow-700'}`}>{req.status}</span>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-3 mb-4 border border-slate-100">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 mb-2"><Calendar className="w-4 h-4 text-slate-400" />{req.startDate} to {req.endDate}</div>
                      <p className="text-xs text-slate-600 italic">"{req.reason}"</p>
                    </div>
                    {req.status === 'Pending' && (role === UserRole.ADMIN || role === UserRole.FOUNDER || (role === UserRole.TEACHER && req.type !== 'Staff')) && (
                      <div className="flex gap-2">
                        <button onClick={() => handleAction(req.id, 'Approved')} className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-white py-2 rounded-lg text-xs font-bold transition-all">Approve</button>
                        <button onClick={() => handleAction(req.id, 'Rejected')} className="flex-1 bg-rose-500 hover:bg-rose-600 text-white py-2 rounded-lg text-xs font-bold transition-all">Reject</button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-slate-800">{isParent ? 'Ask for Leave' : 'Staff Leave Request'}</h3>
              <button onClick={() => setShowModal(false)} aria-label="Close leave modal" className="text-slate-400 hover:text-slate-600"><X className="w-6 h-6" /></button>
            </div>
            <form onSubmit={handleCreateRequest} className="space-y-4">
              {!isParent && role === UserRole.ADMIN && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Staff Member</label>
                  <select value={selectedStaffId || currentUser?.id || ''} onChange={e => setSelectedStaffId(e.target.value)} className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white">
                    <option value={currentUser?.id || ''}>Myself ({currentUser?.name || 'Admin'})</option>
                    {staffList.filter(s => s.id !== currentUser?.id).map(s => (
                      <option key={s.id} value={s.id}>{s.name} ({s.role})</option>
                    ))}
                  </select>
                </div>
              )}
              {!isParent && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Leave Type</label>
                  <select value={leaveType} onChange={e => setLeaveType(e.target.value)} className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white">
                    <option value="Casual Leave">Casual Leave</option>
                    <option value="Sick Leave">Sick Leave</option>
                    <option value="Paid Leave">Paid Leave</option>
                    <option value="Maternity/Paternity">Maternity/Paternity</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              )}
              <div><label className="block text-sm font-medium text-slate-700 mb-1">Start Date</label><input type="date" required value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white" /></div>
              <div><label className="block text-sm font-medium text-slate-700 mb-1">End Date</label><input type="date" required value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white" /></div>
              <div><label className="block text-sm font-medium text-slate-700 mb-1">Reason</label><textarea required value={reason} onChange={e => setReason(e.target.value)} placeholder={isParent ? 'Why is the student away?' : 'Reason for leave'} className="w-full px-4 py-2 border border-slate-200 rounded-xl bg-white h-24 resize-none"></textarea></div>
              <div className="bg-yellow-50 p-3 rounded-lg flex gap-2 text-xs text-yellow-800 border border-yellow-100"><AlertCircle className="w-4 h-4 shrink-0" /><p>Submit at least 1 day in advance when possible.</p></div>
              <button type="submit" disabled={isSubmitting} className="w-full bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 shadow-lg disabled:opacity-50 flex items-center justify-center gap-2">
                {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}Send Request
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
