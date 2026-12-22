import React, { useState, useEffect, useCallback } from 'react';
import { db } from '../services/persistence';
import { schoolService } from '../services/schoolService';
import { UserRole, Certificate, Student } from '../types';
import { FileText, Download, Printer, Plus, X, Clock, FileCheck, ChevronRight, Loader2, Eye, ExternalLink, Info } from 'lucide-react';
import { JOIS_LOGO_URL, JOIS_LOCAL_LOGO } from '../data/mockData';
import { getLinkedChildrenForParent } from '../services/financeService';
import { buildCertificatePdfBytes, createPdfBlobUrl, downloadPdfBytes } from '../services/reportPdf';
import { formatTimingRestrictionMessage } from '../services/timingConfig';
import { formatSchoolDate } from '../services/formatters';
import { ToastType } from '../components/Toast';
import { ChildSwitcher } from '../components/ui/StateViews';

interface DocumentsProps {
  role: UserRole;
  currentUser?: any;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
}

export const Documents: React.FC<DocumentsProps> = ({ role, currentUser, showToast, selectedChildId, onSelectChild }) => {
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [studentsList, setStudentsList] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [requestType, setRequestType] = useState<Certificate['type']>('Bonafide');
  const [requestReason, setRequestReason] = useState('');
  const [previewCert, setPreviewCert] = useState<Certificate | null>(null);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [activeChild, setActiveChild] = useState<any>(null);

  const isParent = role === UserRole.PARENT;
  const isTeacher = role === UserRole.TEACHER;
  const isAdmin = role === UserRole.ADMIN || role === UserRole.FOUNDER;

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [data, studentsData] = await Promise.all([
        db.getAll('certificates'),
        db.getAll('students')
      ]);
      setStudentsList(studentsData || []);
      if (isParent) {
        const linked = getLinkedChildrenForParent(currentUser, studentsData || []);
        const child = linked.find(c => c.id === selectedChildId) || linked[0] || null;
        setActiveChild(child);
        setCertificates(child ? (data || []).filter(c => c.studentId === child.id) : []);
      } else {
        setActiveChild(null);
        setCertificates(data || []);
      }
    } catch (err: any) {
      showToast?.('Load Error', 'error', err?.message || 'Could not load documents.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isParent, currentUser, selectedChildId, showToast]);

  useEffect(() => {
    loadData();
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'certificates') {
        loadData(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChild) {
      showToast?.('No Student Found', 'error', 'No student profile linked to this account.');
      return;
    }
    const newDoc: Certificate = {
      id: `DOC-${Date.now()}`,
      type: requestType,
      studentName: activeChild.name,
      studentId: activeChild.id,
      requestDate: new Date().toISOString().split('T')[0],
      status: 'Pending',
      reason: requestReason
    };
    await db.create('certificates', newDoc);
    showToast?.('Request Sent', 'success', `${requestType} certificate requested.`);
    await loadData();
    setShowRequestModal(false);
    setRequestReason('');
  };

  const handleAction = async (id: string, newStatus: Certificate['status']) => {
    try {
      await schoolService.updateDocumentStatus(id, newStatus);
      showToast?.('Status Updated', 'success', `Document marked as ${newStatus}.`);
      await loadData();
    } catch (e) {
      showToast?.('Action Failed', 'error', 'Could not update document status.');
    }
  };

  useEffect(() => {
    return () => {
      if (previewPdfUrl) URL.revokeObjectURL(previewPdfUrl);
    };
  }, [previewPdfUrl]);

  const handlePreviewCertificate = (cert: Certificate) => {
    try {
      const bytes = buildCertificatePdfBytes(cert);
      const { url } = createPdfBlobUrl(bytes);
      if (previewPdfUrl) URL.revokeObjectURL(previewPdfUrl);
      setPreviewPdfUrl(url);
      setPreviewCert(cert);
    } catch (err: any) {
      showToast?.('Preview Failed', 'error', err?.message || 'Unable to generate PDF preview.');
    }
  };

  const handleOpenCertificateInTab = (cert: Certificate) => {
    try {
      const bytes = buildCertificatePdfBytes(cert);
      const { url } = createPdfBlobUrl(bytes);
      const win = window.open(url, '_blank', 'noopener,noreferrer');
      if (!win) {
        handlePreviewCertificate(cert);
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: any) {
      showToast?.('Open Failed', 'error', err?.message || 'Could not open PDF document.');
    }
  };

  const handleDownloadCertificate = (cert: Certificate) => {
    try {
      const bytes = buildCertificatePdfBytes(cert);
      const filename = `JOIS_${cert.type.replace(/\s+/g, '_')}_${cert.studentId}.pdf`;
      downloadPdfBytes(bytes, filename);
      showToast?.('PDF Downloaded', 'success', `${filename} is ready in your downloads.`);
    } catch (err: any) {
      showToast?.('Download Failed', 'error', err?.message || 'Could not generate certificate PDF.');
    }
  };

  const requestedCerts = certificates.filter(c => c.status === 'Pending');
  const teacherApprovedCerts = certificates.filter(c => c.status === 'Verified');
  const releasedCerts = certificates.filter(c => c.status === 'Issued');

  return (
    <div className="p-4 md:p-8 h-full overflow-y-auto flex flex-col pb-20 max-w-7xl mx-auto w-full">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">Documents & Records</h2>
          <p className="text-slate-500 text-sm font-medium">{isParent ? `School papers for ${activeChild?.name || 'your child'}` : 'Manage school document requests and verify records.'}</p>
        </div>
        {isParent && (
          <button onClick={() => setShowRequestModal(true)} className="bg-blue-600 text-white px-6 py-3.5 rounded-2xl font-black uppercase tracking-widest text-xs hover:bg-blue-700 shadow-lg flex items-center gap-2 transition-all">
            <Plus className="w-4 h-4" /> Request Document
          </button>
        )}
      </div>

      <div className="mb-4 rounded-xl px-4 py-2.5 bg-blue-50/70 border border-blue-200 text-blue-900 text-xs flex items-start gap-2">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{formatTimingRestrictionMessage('documents', role)}</span>
      </div>

      {isParent && (
        <div className="mb-5">
          <ChildSwitcher
            childrenList={getLinkedChildrenForParent(currentUser, studentsList)}
            selectedChildId={activeChild?.id || null}
            onSelect={(id) => onSelectChild?.(id)}
          />
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-6">
        <div className="xl:col-span-1">
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
            <h3 className="font-black text-slate-900 mb-5 uppercase tracking-widest text-xs">Request Status</h3>
            <div className="grid grid-cols-3 xl:grid-cols-1 gap-3">
              {[
                { label: 'Pending', count: requestedCerts.length, color: 'text-amber-600', bg: 'bg-amber-50' },
                { label: 'Verified', count: teacherApprovedCerts.length, color: 'text-blue-600', bg: 'bg-blue-50' },
                { label: 'Issued', count: releasedCerts.length, color: 'text-emerald-600', bg: 'bg-emerald-50' }
              ].map((stat, i) => (
                <div key={i} className={`flex items-center justify-between p-3.5 rounded-2xl ${stat.bg}`}>
                  <span className={`text-[10px] font-black uppercase tracking-wider ${stat.color}`}>{stat.label}</span>
                  <span className={`text-lg font-black ${stat.color}`}>{stat.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="xl:col-span-3 space-y-6">
          {(isTeacher || isAdmin) && (
            <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/40">
                <h3 className="font-black text-slate-900 text-lg flex items-center gap-2"><Clock className="w-5 h-5 text-amber-500" /> Pending Requests</h3>
                <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-3 py-1 rounded-full uppercase tracking-widest">{(isTeacher ? requestedCerts : [...requestedCerts, ...teacherApprovedCerts]).length} Items</span>
              </div>
              <div className="divide-y divide-slate-100">
                {loading ? (
                  <div className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-300" /></div>
                ) : (isTeacher ? requestedCerts : [...requestedCerts, ...teacherApprovedCerts]).length === 0 ? (
                  <div className="p-10 text-center text-slate-400"><FileCheck className="w-12 h-12 mx-auto mb-3 opacity-30" /><p className="font-bold text-sm">All requests handled!</p></div>
                ) : (
                  (isTeacher ? requestedCerts : [...requestedCerts, ...teacherApprovedCerts]).map((cert) => (
                    <div key={cert.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors">
                      <div className="flex items-start gap-4">
                        <div className="w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-500 font-black text-sm border border-slate-200">{cert.studentName.charAt(0)}</div>
                        <div>
                          <span className="text-sm font-black text-slate-900">{cert.studentName}</span>
                          <h4 className="text-base font-black text-blue-600">{cert.type}</h4>
                          <p className="text-xs text-slate-500 italic">Reason: "{cert.reason}"</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {isTeacher && cert.status === 'Pending' && <button onClick={() => handleAction(cert.id, 'Verified')} className="bg-blue-600 text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider">Verify</button>}
                        {isAdmin && <button onClick={() => handleAction(cert.id, 'Issued')} className="bg-emerald-500 text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider">Issue</button>}
                        <button onClick={() => handleAction(cert.id, 'Declined')} className="bg-slate-100 text-slate-500 hover:text-rose-600 hover:bg-rose-50 px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider">Decline</button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-slate-100"><h3 className="font-black text-slate-900 text-lg">Past Records</h3></div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-slate-50/50 text-slate-400 text-[10px] font-black uppercase tracking-widest">
                  <tr>
                    <th className="px-6 py-4">Document</th>
                    <th className="px-6 py-4">Status</th>
                    <th className="px-6 py-4">Date</th>
                    <th className="px-6 py-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {certificates.length === 0 ? (
                    <tr><td colSpan={4} className="px-6 py-10 text-center text-sm text-slate-400">No document records yet.</td></tr>
                  ) : certificates.map((cert) => (
                    <tr key={cert.id} className="hover:bg-slate-50/30 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 bg-slate-100 text-slate-500 rounded-xl"><FileText className="w-5 h-5" /></div>
                          <div><p className="text-sm font-black text-slate-800">{cert.type}</p><p className="text-[11px] font-mono text-slate-400">{cert.studentName}</p></div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${cert.status === 'Issued' ? 'bg-emerald-50 text-emerald-600' : cert.status === 'Declined' ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'}`}>
                          {cert.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm font-bold text-slate-600">{formatSchoolDate(cert.issueDate || cert.requestDate)}</td>
                      <td className="px-6 py-4 text-right">
                        {cert.status === 'Issued' ? (
                          <div className="flex justify-end gap-1.5">
                            <button type="button" onClick={() => handlePreviewCertificate(cert)} aria-label="Preview certificate" className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase inline-flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> Preview</button>
                            <button type="button" onClick={() => handleOpenCertificateInTab(cert)} aria-label="Open certificate" className="px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 rounded-lg text-[10px] font-black uppercase inline-flex items-center gap-1"><ExternalLink className="w-3.5 h-3.5" /> Open</button>
                            <button type="button" onClick={() => handleDownloadCertificate(cert)} aria-label="Download certificate" className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black uppercase inline-flex items-center gap-1"><Download className="w-3.5 h-3.5" /> PDF</button>
                          </div>
                        ) : (
                          <span className="text-[10px] font-black text-slate-300 uppercase">In Progress</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {certificates.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">No document records yet.</div>
              ) : certificates.map(cert => (
                <div key={cert.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2.5 bg-slate-100 text-slate-500 rounded-xl shrink-0"><FileText className="w-5 h-5" /></div>
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-800 truncate">{cert.type}</p>
                      <p className="text-[11px] text-slate-500 truncate">{cert.studentName} • {cert.issueDate || cert.requestDate}</p>
                    </div>
                  </div>
                  {cert.status === 'Issued' ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button type="button" onClick={() => handlePreviewCertificate(cert)} aria-label="Preview certificate" className="p-2 bg-slate-100 text-slate-700 rounded-xl"><Eye className="w-4 h-4" /></button>
                      <button type="button" onClick={() => handleOpenCertificateInTab(cert)} aria-label="Open certificate" className="p-2 bg-sky-50 text-sky-600 rounded-xl"><ExternalLink className="w-4 h-4" /></button>
                      <button type="button" onClick={() => handleDownloadCertificate(cert)} aria-label="Download certificate" className="p-2 bg-emerald-600 text-white rounded-xl"><Download className="w-4 h-4" /></button>
                    </div>
                  ) : (
                    <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase shrink-0 ${cert.status === 'Declined' ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'}`}>
                      {cert.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {showRequestModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl relative">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-2xl font-black text-slate-900">Request Document</h3>
              <button onClick={() => setShowRequestModal(false)} aria-label="Close modal" className="w-10 h-10 bg-slate-50 text-slate-400 rounded-full flex items-center justify-center"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleRequest} className="space-y-5">
              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest">Document Type</label>
                <div className="grid grid-cols-2 gap-3">
                  {(['Bonafide', 'Transfer', 'Character', 'Fee Receipt'] as const).map((type) => (
                    <button key={type} type="button" onClick={() => setRequestType(type)} className={`px-4 py-3.5 rounded-2xl text-xs font-black uppercase border-2 transition-all ${requestType === type ? 'bg-blue-600 text-white border-blue-600 shadow-lg' : 'bg-white text-slate-500 border-slate-100 hover:border-blue-200'}`}>
                      {type}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest">Purpose</label>
                <textarea required value={requestReason} onChange={e => setRequestReason(e.target.value)} className="w-full px-5 py-4 border-2 border-slate-100 rounded-2xl text-sm h-28 resize-none" placeholder="Explain why you need this document..." />
              </div>
              <button type="submit" className="w-full bg-slate-900 text-white py-4 rounded-2xl font-black uppercase tracking-widest hover:bg-black transition-all flex items-center justify-center gap-2">
                Send Request <ChevronRight className="w-5 h-5" />
              </button>
            </form>
          </div>
        </div>
      )}

      {previewCert && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/75 backdrop-blur-sm p-3 sm:p-6">
          <div className="bg-white rounded-3xl p-4 sm:p-6 max-w-4xl w-full h-[88vh] shadow-2xl flex flex-col gap-3">
            <div className="flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div>
                <h3 className="font-black text-slate-900">{previewCert.type} Certificate</h3>
                <p className="text-[11px] font-semibold text-slate-500">{previewCert.studentName} • {previewCert.id}</p>
              </div>
              <div className="flex items-center gap-2">
                {previewPdfUrl && (
                  <a href={previewPdfUrl} target="_blank" rel="noopener noreferrer" className="px-3.5 py-2 bg-sky-50 text-sky-700 border border-sky-200 rounded-xl text-xs font-black uppercase flex items-center gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5" /> Open
                  </a>
                )}
                <button type="button" onClick={() => handleDownloadCertificate(previewCert)} className="px-3.5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-black uppercase flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" /> Download PDF
                </button>
                <button type="button" onClick={() => { setPreviewCert(null); if (previewPdfUrl) { URL.revokeObjectURL(previewPdfUrl); setPreviewPdfUrl(null); } }} className="p-2 bg-slate-100 rounded-xl"><X className="w-4 h-4" /></button>
              </div>
            </div>
            {previewPdfUrl ? (
              <iframe src={previewPdfUrl} title={`${previewCert.type} PDF Preview`} className="w-full flex-1 rounded-2xl border border-slate-200 bg-slate-100" />
            ) : (
              <div className="border-4 border-double border-blue-900 p-6 rounded-2xl text-center">
                <img src={JOIS_LOGO_URL} onError={(e) => { (e.currentTarget as HTMLImageElement).src = JOIS_LOCAL_LOGO; }} alt="JOIS Logo" className="w-20 mx-auto" />
                <p className="text-sm text-slate-700 pt-4">Generating PDF preview…</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
