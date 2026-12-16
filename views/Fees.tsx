import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { db } from '../services/persistence';
import { UserRole, ProgramType, Invoice, Student, FeeBreakdown } from '../types';
import {
  CheckCircle,
  AlertCircle,
  Loader2,
  Settings,
  X,
  RefreshCw,
  Save,
  Receipt,
  Printer,
  Download,
  History,
  Coins,
  Banknote,
  TrendingUp,
  Target,
  CreditCard,
  Check,
  Plus,
  ShieldCheck,
  Search,
  Wallet,
  FileText,
  Smartphone,
  Landmark
} from 'lucide-react';
import { getMyChild, JOIS_LOGO_URL, JOIS_LOCAL_LOGO } from '../data/mockData';
import { ToastType } from '../components/Toast';
import { downloadInvoicePdf } from '../services/invoicePdf';

interface FeesProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  currentUser?: any;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];
const OFFERS = ['Regular', 'Early Bird Offer', 'Vijayadasami', 'New Year', 'Bridge Course'] as const;
type OfferType = typeof OFFERS[number];
type FeeMatrix = Record<ProgramType, Record<OfferType, FeeBreakdown>>;

const INITIAL_BREAKDOWN: FeeBreakdown = {
  application: 500,
  registration: 5000,
  material: 3000,
  term1: 10000,
  term2: 10000,
  term3: 10000,
};

const DEFAULT_FEE_MATRIX: FeeMatrix = PROGRAMS.reduce((acc, prog) => {
  acc[prog] = OFFERS.reduce((oAcc, offer) => {
    oAcc[offer] = { ...INITIAL_BREAKDOWN };
    return oAcc;
  }, {} as any);
  return acc;
}, {} as any);

const PROGRAM_COLORS: Record<string, { dot: string; light: string; text: string; border: string }> = {
  'Little Seeds': { dot: '#FF4B8B', light: '#FFF0F5', text: '#CC1A5A', border: '#FFB3CE' },
  'Curiosity Cubs': { dot: '#FFB800', light: '#FFFBEA', text: '#A07000', border: '#FFE080' },
  'Odyssey Owls': { dot: '#4BC83A', light: '#F0FBF0', text: '#217A15', border: '#A8E8A2' },
  'Future Makers': { dot: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' },
};

const SummaryStat = ({ icon: Icon, label, value, accentColor, lightColor }: any) => (
  <div
    className="bg-white p-4 md:p-6 rounded-2xl flex items-center gap-3 md:gap-4 flex-1 min-w-[140px] transition-all relative overflow-hidden"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 2px 14px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-1 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="w-10 h-10 md:w-14 md:h-14 rounded-xl md:rounded-2xl flex items-center justify-center shrink-0" style={{ background: lightColor }}>
      <Icon className="w-5 h-5 md:w-7 md:h-7" style={{ color: accentColor }} />
    </div>
    <div className="min-w-0">
      <p className="text-[8px] md:text-[10px] font-black uppercase tracking-wider mb-0.5 md:mb-1.5 leading-none" style={{ color: '#9AA5B4' }}>{label}</p>
      <p className="text-lg md:text-2xl font-black leading-none truncate tracking-tight" style={{ color: '#1A2340' }}>₹{value.toLocaleString()}</p>
    </div>
  </div>
);

function formatPaidDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const Fees: React.FC<FeesProps> = ({ role, showToast, currentUser }) => {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [matrix, setMatrix] = useState<FeeMatrix>(DEFAULT_FEE_MATRIX);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeProgram, setActiveProgram] = useState<'All' | ProgramType>('All');
  const [adminTab, setAdminTab] = useState<'billing' | 'history'>('billing');
  const [parentTab, setParentTab] = useState<'invoices' | 'history'>('invoices');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'All' | 'Paid' | 'Pending' | 'Overdue'>('All');
  const [historyMethodFilter, setHistoryMethodFilter] = useState<'All' | 'Online' | 'Cash' | 'Cheque'>('All');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [configActiveProgram, setConfigActiveProgram] = useState<ProgramType>('Little Seeds');
  const [configActiveOffer, setConfigActiveOffer] = useState<OfferType>('Regular');
  const [showBillModal, setShowBillModal] = useState<Student | null>(null);
  const [billModalMode, setBillModalMode] = useState<'plan' | 'custom'>('plan');
  const [selectedComponents, setSelectedComponents] = useState<Set<keyof FeeBreakdown>>(new Set());
  const [showCustomPaymentModal, setShowCustomPaymentModal] = useState(false);
  const [customForm, setCustomForm] = useState<{
    studentId: string;
    title: string;
    amount: string;
    dueDate: string;
    markAsPaid: boolean;
    paymentMethod: 'Cash' | 'Online' | 'Cheque';
    notes: string;
  }>({
    studentId: '',
    title: '',
    amount: '',
    dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    markAsPaid: false,
    paymentMethod: 'Cash',
    notes: ''
  });
  const [syncing, setSyncing] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [checkoutInvoice, setCheckoutInvoice] = useState<Invoice | null>(null);
  const [checkoutChannel, setCheckoutChannel] = useState<'UPI' | 'Card' | 'NetBanking'>('UPI');
  const receiptRef = useRef<HTMLDivElement>(null);
  const [adminSignature, setAdminSignature] = useState<string | null>(null);

  const isParent = role === UserRole.PARENT;

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setSyncing(true);
    try {
      const [invs, stds, staffList] = await Promise.all([db.getAll('invoices'), db.getAll('students'), db.getAll('staff')]);
      setInvoices(invs || []);
      setStudents(stds || []);
      const adminStaff = (staffList || []).find((s: any) =>
        (s.role === 'Admin' || s.role === 'Founder' || s.role === 'Principal') && s.signature
      );
      if (adminStaff) setAdminSignature(adminStaff.signature);
    } catch (err) {
      console.error('Finance fetch error:', err);
    } finally {
      if (!silent) setSyncing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    try {
      const savedMatrix = localStorage.getItem('JOIS_FEE_MATRIX_V2');
      if (savedMatrix) setMatrix(JSON.parse(savedMatrix));
    } catch {}
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'invoices' || col === 'students') {
        loadData(true);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  const getBreakdownForStudent = useCallback((student: Student) => {
    const pRates = matrix[student.program] || DEFAULT_FEE_MATRIX[student.program] || DEFAULT_FEE_MATRIX['Little Seeds'];
    const offer = (student.offer as OfferType) || 'Regular';
    return pRates[offer] || pRates['Regular'];
  }, [matrix]);

  const alreadyBilledComponents = useMemo(() => {
    if (!showBillModal) return new Set<string>();
    const studentInvoices = invoices.filter(i => i.studentId === showBillModal.id);
    const billedKeys = new Set<string>();
    studentInvoices.forEach(inv => {
      if (inv.breakdown) Object.keys(inv.breakdown).forEach(k => billedKeys.add(k));
    });
    return billedKeys;
  }, [showBillModal, invoices]);

  const filteredStudents = useMemo(() =>
    students.filter(s => {
      const matchesSearch = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || s.id.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesProgram = activeProgram === 'All' || s.program === activeProgram;
      return matchesSearch && matchesProgram;
    }),
  [students, searchTerm, activeProgram]);

  const stats = useMemo(() => {
    const collected = invoices.filter(i => i.status === 'Paid').reduce((acc, i) => acc + Number(i.amount || 0), 0);
    const receivables = invoices.filter(i => i.status !== 'Paid').reduce((acc, i) => acc + Number(i.amount || 0), 0);
    return { collected, receivables, total: collected + receivables };
  }, [invoices]);

  const studentMap = useMemo(() => {
    const map: Record<string, Student> = {};
    for (const s of students) map[s.id] = s;
    return map;
  }, [students]);

  const handleDownloadPdf = (inv: Invoice) => {
    try {
      downloadInvoicePdf(inv, studentMap[inv.studentId]?.program);
      showToast?.(
        inv.status === 'Paid' ? 'Receipt PDF Downloaded' : 'Invoice PDF Downloaded',
        'success',
        `${inv.id} saved as PDF.`
      );
    } catch {
      showToast?.('PDF Error', 'error', 'Could not generate invoice PDF.');
    }
  };

  const filteredPaymentHistory = useMemo(() => {
    return invoices
      .filter(inv => {
        const stu = studentMap[inv.studentId];
        const matchesProgram = activeProgram === 'All' || stu?.program === activeProgram;
        const matchesSearch =
          !searchTerm.trim() ||
          inv.studentName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          inv.id?.toLowerCase().includes(searchTerm.toLowerCase()) ||
          inv.type?.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesStatus = historyStatusFilter === 'All' || inv.status === historyStatusFilter;
        const matchesMethod = historyMethodFilter === 'All' || inv.paymentMethod === historyMethodFilter;
        return matchesProgram && matchesSearch && matchesStatus && matchesMethod;
      })
      .sort((a, b) => {
        const ta = new Date(a.paidAt || a.dueDate || 0).getTime();
        const tb = new Date(b.paidAt || b.dueDate || 0).getTime();
        return tb - ta || b.id.localeCompare(a.id);
      });
  }, [invoices, studentMap, activeProgram, searchTerm, historyStatusFilter, historyMethodFilter]);

  const exportHistoryCsv = () => {
    const headers = ['Invoice ID', 'Student ID', 'Student Name', 'Program', 'Description', 'Amount (INR)', 'Status', 'Payment Method', 'Paid Date', 'Due Date'];
    const rows = filteredPaymentHistory.map(inv => [
      inv.id,
      inv.studentId,
      inv.studentName,
      studentMap[inv.studentId]?.program || '',
      inv.type,
      String(inv.amount),
      inv.status,
      inv.paymentMethod || '',
      inv.paidAt ? formatPaidDateTime(inv.paidAt) : '',
      inv.dueDate
    ]);
    const csv = 'data:text/csv;charset=utf-8,' + [headers, ...rows].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = encodeURI(csv);
    link.download = `JOIS_Payment_History_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast?.('History Exported', 'success', `${filteredPaymentHistory.length} records exported.`);
  };

  const handleGenerateInvoice = async (student: Student) => {
    const fullBreakdown = getBreakdownForStudent(student);
    const selectedBreakdown: Partial<FeeBreakdown> = {};
    let total = 0;
    selectedComponents.forEach(comp => {
      selectedBreakdown[comp] = fullBreakdown[comp];
      total += fullBreakdown[comp];
    });
    const newInvoice: Invoice = {
      id: `INV-${Date.now()}`,
      studentId: student.id,
      studentName: student.name,
      amount: total,
      breakdown: selectedBreakdown,
      dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      status: 'Pending',
      type: selectedComponents.size > 1 ? 'School Fee Bundle' : `${(Array.from(selectedComponents)[0] as string).toUpperCase()} Fee`,
    };
    setSyncing(true);
    try {
      await db.create('invoices', newInvoice);
      showToast?.('Bill Created', 'success', `Fees for ${student.name} have been billed.`);
      setShowBillModal(null);
      loadData();
    } catch {
      showToast?.('Sync Error', 'error', 'Could not save bill to database.');
    } finally {
      setSyncing(false);
    }
  };

  const openCustomPaymentForStudent = (student?: Student) => {
    setCustomForm({
      studentId: student?.id || '',
      title: '',
      amount: '',
      dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      markAsPaid: false,
      paymentMethod: 'Cash',
      notes: ''
    });
    setShowCustomPaymentModal(true);
  };

  const handleCreateCustomPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = studentMap[customForm.studentId];
    const cleanTitle = customForm.title.trim();
    const amt = Number(customForm.amount);
    if (!stu) {
      showToast?.('Select Student', 'error', 'Please select a student.');
      return;
    }
    if (!cleanTitle) {
      showToast?.('Title Required', 'error', 'Enter a payment title or description.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast?.('Invalid Amount', 'error', 'Enter a valid amount greater than 0.');
      return;
    }

    const paidAt = customForm.markAsPaid ? new Date().toISOString() : undefined;
    const itemLabel = customForm.notes.trim() ? `${cleanTitle} (${customForm.notes.trim()})` : cleanTitle;
    const newInvoice: Invoice = {
      id: `INV-${Date.now()}`,
      studentId: stu.id,
      studentName: stu.name,
      amount: amt,
      breakdown: { [itemLabel]: amt },
      dueDate: customForm.dueDate || new Date().toISOString().split('T')[0],
      status: customForm.markAsPaid ? 'Paid' : 'Pending',
      type: cleanTitle,
      ...(customForm.markAsPaid ? { paymentMethod: customForm.paymentMethod, paidAt } : {})
    };

    setSyncing(true);
    try {
      await db.create('invoices', newInvoice);
      if (!customForm.markAsPaid) {
        await db.update('students', stu.id, { feesStatus: 'Pending' });
      } else {
        const otherPending = invoices.filter(i => i.studentId === stu.id && i.status !== 'Paid').length;
        if (otherPending === 0) {
          await db.update('students', stu.id, { feesStatus: 'Paid' });
        }
      }
      showToast?.(
        customForm.markAsPaid ? 'Custom Payment Recorded' : 'Custom Bill Created',
        'success',
        `${stu.name} • ${cleanTitle} (₹${amt.toLocaleString()})`
      );
      setShowCustomPaymentModal(false);
      setShowBillModal(null);
      await loadData();
      if (customForm.markAsPaid) {
        setSelectedInvoice(newInvoice);
      }
    } catch {
      showToast?.('Save Failed', 'error', 'Could not save custom payment.');
    } finally {
      setSyncing(false);
    }
  };

  const processPayment = async (invoice: Invoice, method: 'Cash' | 'Online' | 'Cheque') => {
    setSyncing(true);
    try {
      const paidAt = new Date().toISOString();
      await db.update('invoices', invoice.id, { status: 'Paid', paymentMethod: method, paidAt });
      const otherPending = invoices.filter(i => i.studentId === invoice.studentId && i.id !== invoice.id && i.status !== 'Paid').length;
      if (otherPending === 0) await db.update('students', invoice.studentId, { feesStatus: 'Paid' });
      showToast?.('Paid Successfully', 'success', `Received ₹${invoice.amount.toLocaleString()} via ${method}.`);
      setCheckoutInvoice(null);
      await loadData();
      setSelectedInvoice({ ...invoice, status: 'Paid', paymentMethod: method, paidAt });
    } catch {
      showToast?.('Error', 'error', 'Failed to update payment.');
    } finally {
      setSyncing(false);
    }
  };

  const renderReceiptModal = () => {
    if (!selectedInvoice) return null;
    const formattedDate = selectedInvoice.status === 'Paid'
      ? (selectedInvoice.paidAt ? new Date(selectedInvoice.paidAt).toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN'))
      : new Date(selectedInvoice.dueDate).toLocaleDateString('en-IN');

    return (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[250] flex justify-center p-2 md:p-4"
        style={{ background: 'rgba(15,30,60,0.92)', backdropFilter: 'blur(16px)', overflowY: 'auto' }}
      >
        <div className="w-full max-w-3xl relative mt-4 md:mt-8 mb-16 flex flex-col items-center">
          <div className="flex justify-between items-center w-full mb-4 px-2 print:hidden">
            <button
              onClick={() => setSelectedInvoice(null)}
              aria-label="Close receipt"
              className="w-10 h-10 rounded-2xl flex items-center justify-center bg-white text-gray-600 shadow-sm"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleDownloadPdf(selectedInvoice)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-bold text-sm shadow-lg transition-colors flex items-center gap-2"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="bg-[#003B7A] hover:bg-[#002c5c] text-white px-4 py-2.5 rounded-xl font-bold text-sm shadow-lg transition-colors flex items-center gap-2"
              >
                <Printer className="w-4 h-4" /> Print
              </button>
            </div>
          </div>

          <div
            id="printable-receipt"
            ref={receiptRef}
            className="w-full bg-white rounded-3xl relative p-6 md:p-10 print:p-0 shadow-2xl print:shadow-none overflow-hidden"
          >
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-[0.03] z-0">
              <img
                src={JOIS_LOGO_URL}
                onError={(e) => { (e.currentTarget as HTMLImageElement).src = JOIS_LOCAL_LOGO; }}
                alt=""
                className="w-80 h-80 object-contain grayscale"
              />
            </div>

            <div className="relative z-10">
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 border-b-2 border-[#003B7A] pb-6">
                <div className="flex items-center gap-4">
                  <img
                    src={JOIS_LOGO_URL}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).src = JOIS_LOCAL_LOGO; }}
                    alt="JOIS Logo"
                    className="w-20 md:w-28 h-auto object-contain"
                  />
                  <div>
                    <h1 className="text-xl md:text-2xl font-black text-[#003B7A] uppercase tracking-wide leading-none">Junior Odyssey</h1>
                    <p className="text-xs md:text-sm font-bold text-[#003B7A] tracking-widest uppercase mt-1">International School</p>
                    <p className="text-xs text-gray-500 mt-1 leading-relaxed">1/13, MR Radha St, Pudupakkam OMR<br />Near Sipcot Siruseri</p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <h2 className="text-2xl md:text-3xl font-black text-[#003B7A] uppercase tracking-widest">
                    {selectedInvoice.status === 'Paid' ? 'Receipt' : 'Invoice'}
                  </h2>
                  <p className="text-xs font-semibold text-gray-500 mt-1.5">
                    {selectedInvoice.status === 'Paid' ? 'Receipt No:' : 'Invoice No:'} <span className="text-gray-800">{selectedInvoice.id}</span>
                  </p>
                  <p className="text-xs font-semibold text-gray-500">
                    Date: <span className="text-gray-800">{formattedDate}</span>
                  </p>
                </div>
              </div>

              <div className={`mt-6 p-3 rounded-lg flex items-center justify-center gap-2 font-bold uppercase tracking-widest text-xs md:text-sm ${selectedInvoice.status === 'Paid' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                {selectedInvoice.status === 'Paid' ? <CheckCircle className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                {selectedInvoice.status === 'Paid' ? 'Payment Completed Successfully' : 'Payment Pending'}
              </div>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest mb-2 border-b border-gray-200 pb-1.5">
                    {selectedInvoice.status === 'Paid' ? 'Received From' : 'Billed To'}
                  </h3>
                  <p className="text-lg font-bold text-gray-800 leading-tight">{selectedInvoice.studentName}</p>
                  <p className="text-sm font-semibold text-gray-500 mt-1">Student ID: <span className="text-gray-800">{selectedInvoice.studentId}</span></p>
                </div>
                <div>
                  <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest mb-2 border-b border-gray-200 pb-1.5">
                    Payment Details
                  </h3>
                  <p className="text-sm font-semibold text-gray-500">Description: <span className="text-gray-800">{selectedInvoice.type}</span></p>
                  {selectedInvoice.status === 'Paid' && (
                    <p className="text-sm font-semibold text-gray-500 mt-1">Payment Mode: <span className="text-gray-800">{selectedInvoice.paymentMethod || '—'}</span></p>
                  )}
                </div>
              </div>

              <div className="mt-8 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#003B7A] text-white">
                      <th className="py-3 px-4 text-xs font-black uppercase tracking-widest rounded-tl-lg">Description</th>
                      <th className="py-3 px-4 text-xs font-black uppercase tracking-widest text-right rounded-tr-lg">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="border-b border-x border-gray-200">
                    {selectedInvoice.breakdown && (Object.entries(selectedInvoice.breakdown) as [string, number][]).map(([k, v], idx) => (
                      <tr key={k} className={idx % 2 === 0 ? 'bg-gray-50/50' : 'bg-white'}>
                        <td className="py-3.5 px-4 text-sm font-semibold text-gray-700 capitalize border-b border-gray-100">
                          {k.replace('term', 'Term ')} Fee
                        </td>
                        <td className="py-3.5 px-4 text-sm font-bold text-gray-800 text-right border-b border-gray-100">
                          {v.toLocaleString()}/-
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="flex justify-end border-x border-b border-gray-200 bg-gray-50 rounded-b-lg">
                  <div className="w-full sm:w-1/2 p-4 flex justify-between items-center">
                    <span className="text-sm font-black text-[#003B7A] uppercase tracking-widest">Total Amount</span>
                    <span className="text-2xl font-black text-[#003B7A]">₹ {Number(selectedInvoice.amount).toLocaleString()}/-</span>
                  </div>
                </div>
              </div>

              <div className="mt-12 pt-6 border-t border-gray-200 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6">
                <div className="text-xs text-gray-500 font-medium">
                  <p>Thank you for your trust in Junior Odyssey International School.</p>
                  <p className="mt-1">Contact: admin@joischools.com | +91 9940455580</p>
                </div>
                <div className="text-center flex flex-col items-center">
                  {adminSignature || ((role === UserRole.ADMIN || role === UserRole.FOUNDER) ? currentUser?.signature : null) ? (
                    <img src={adminSignature || currentUser?.signature} alt="Authorized Signature" className="h-14 object-contain mb-2 mix-blend-multiply" />
                  ) : (
                    <div className="text-2xl italic text-[#003B7A] mb-2 font-serif opacity-80">Authorized</div>
                  )}
                  <div className="w-44 h-[1.5px] bg-gray-400 mx-auto"></div>
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-widest mt-2">Authorized Signatory</p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <style>{`
          @media print {
            body { background-color: white !important; -webkit-print-color-adjust: exact; }
            body * { visibility: hidden; }
            #printable-receipt, #printable-receipt * { visibility: visible; }
            #printable-receipt { position: fixed; left: 0; top: 0; width: 100%; margin: 0; padding: 16px; box-shadow: none !important; border: none !important; }
          }
        `}</style>
      </div>
    );
  };

  if (isParent) {
    const myChild = getMyChild(currentUser, students);
    const parentChildIds = students.length > 0
      ? new Set(students.map(s => s.id))
      : (myChild ? new Set([myChild.id]) : new Set<string>());
    const myInvoices = invoices
      .filter(i => parentChildIds.has(i.studentId))
      .sort((a, b) => {
        if (a.status !== 'Paid' && b.status === 'Paid') return -1;
        if (a.status === 'Paid' && b.status !== 'Paid') return 1;
        return new Date(b.paidAt || b.dueDate || 0).getTime() - new Date(a.paidAt || a.dueDate || 0).getTime() || b.id.localeCompare(a.id);
      });
    const paidInvoices = myInvoices
      .filter(i => i.status === 'Paid')
      .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime() || b.id.localeCompare(a.id));
    const unpaidBalance = myInvoices.filter(i => i.status !== 'Paid').reduce((sum, i) => sum + Number(i.amount || 0), 0);
    const totalPaid = paidInvoices.reduce((sum, i) => sum + Number(i.amount || 0), 0);

    return (
      <>
        <div id="parent-fees-view" className="p-4 md:p-8 max-w-6xl mx-auto space-y-6 overflow-y-auto no-scrollbar pb-24">
          <div className="bg-white p-6 md:p-8 rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-end gap-6" style={{ border: '1.5px solid #F0F4F8', boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: '#EEF8FE' }}>
                  <Wallet className="w-4 h-4" style={{ color: '#3BB5F0' }} />
                </div>
                <h2 className="text-2xl md:text-3xl font-black tracking-tight" style={{ color: '#1A2340' }}>Fee Wallet</h2>
              </div>
              <p className="text-[10px] font-bold uppercase tracking-widest mt-1 ml-10" style={{ color: '#9AA5B4' }}>
                Payments & receipts for {myChild?.name || 'Your Child'}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-6 md:gap-8">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest mb-1" style={{ color: '#9AA5B4' }}>Total Paid</p>
                <p className="text-2xl md:text-3xl font-black tracking-tight" style={{ color: '#4BC83A' }}>₹{totalPaid.toLocaleString()}</p>
              </div>
              <div className="text-left md:text-right">
                <p className="text-[10px] font-black uppercase tracking-widest mb-1" style={{ color: '#9AA5B4' }}>Unpaid Balance</p>
                <h3 className="text-3xl md:text-4xl font-black tracking-tight" style={{ color: unpaidBalance > 0 ? '#FF4B8B' : '#4BC83A' }}>
                  ₹{unpaidBalance.toLocaleString()}
                </h3>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 p-1 rounded-2xl bg-slate-100 w-fit">
            <button
              type="button"
              onClick={() => setParentTab('invoices')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                parentTab === 'invoices' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
              }`}
            >
              All Invoices ({myInvoices.length})
            </button>
            <button
              type="button"
              onClick={() => setParentTab('history')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                parentTab === 'history' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Payment History ({paidInvoices.length})
            </button>
          </div>

          {parentTab === 'history' ? (
            paidInvoices.length === 0 ? (
              <div className="bg-white rounded-3xl p-14 text-center border border-slate-100">
                <History className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <h3 className="text-lg font-black text-slate-900">No Completed Payments Yet</h3>
                <p className="text-xs font-medium text-slate-400 mt-1">Completed fee payments and downloadable PDF receipts will appear here.</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-100">
                      <tr>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Receipt No.</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Paid On</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Description</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Method</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Amount</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Invoice PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paidInvoices.map(inv => (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="px-6 py-4 text-xs font-mono font-bold text-slate-800">{inv.id}</td>
                          <td className="px-6 py-4 text-xs font-semibold text-slate-600">{formatPaidDateTime(inv.paidAt)}</td>
                          <td className="px-6 py-4">
                            <p className="text-xs font-black text-slate-900">{inv.type}</p>
                            <p className="text-[11px] text-slate-400">{inv.studentName}</p>
                          </td>
                          <td className="px-6 py-4">
                            <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {inv.paymentMethod || 'Online'}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-right text-sm font-black text-slate-900">₹{Number(inv.amount).toLocaleString()}</td>
                          <td className="px-6 py-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedInvoice(inv)}
                                className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1"
                              >
                                <Receipt className="w-3.5 h-3.5" /> View
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadPdf(inv)}
                                className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {paidInvoices.map(inv => (
                    <div key={inv.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-black text-slate-900">{inv.type}</p>
                          <p className="text-[10px] font-mono text-slate-400">{inv.id} • {formatPaidDateTime(inv.paidAt)}</p>
                        </div>
                        <span className="text-sm font-black text-emerald-700">₹{Number(inv.amount).toLocaleString()}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-50 text-emerald-700">
                          Paid • {inv.paymentMethod || 'Online'}
                        </span>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => setSelectedInvoice(inv)} className="px-3 py-1.5 rounded-lg bg-slate-100 text-[10px] font-black uppercase text-slate-700">
                            View
                          </button>
                          <button type="button" onClick={() => handleDownloadPdf(inv)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-[10px] font-black uppercase text-white inline-flex items-center gap-1">
                            <Download className="w-3 h-3" /> PDF
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : myInvoices.length === 0 ? (
            <div className="bg-white rounded-3xl p-14 text-center border border-slate-100">
              <CheckCircle className="w-12 h-12 mx-auto mb-3 text-emerald-500" />
              <h3 className="text-lg font-black text-slate-900">No Fee Invoices</h3>
              <p className="text-xs font-medium text-slate-400 mt-1">All school fee accounts are currently clear.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {myInvoices.map(inv => {
                const isPaid = inv.status === 'Paid';
                return (
                  <div
                    key={inv.id}
                    className="bg-white rounded-3xl p-6 md:p-8 relative overflow-hidden transition-all"
                    style={{ border: isPaid ? '1.5px solid #A8E8A2' : '1.5px solid #FFB3CE', boxShadow: isPaid ? '0 2px 12px #4BC83A10' : '0 4px 20px #FF4B8B14' }}
                  >
                    <span className="absolute inset-x-0 top-0 h-1 rounded-t-3xl" style={{ background: isPaid ? '#4BC83A' : '#FF4B8B' }} />
                    {isPaid && (
                      <div className="absolute top-3 right-4 px-4 py-1.5 rounded-full text-[9px] font-black uppercase tracking-widest text-white flex items-center gap-1.5" style={{ background: '#4BC83A' }}>
                        <Check className="w-3 h-3" /> Paid
                      </div>
                    )}

                    <div className="flex justify-between items-start mb-6">
                      <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: isPaid ? '#F0FBF0' : '#FFF0F5' }}>
                        <Receipt className="w-6 h-6" style={{ color: isPaid ? '#4BC83A' : '#FF4B8B' }} />
                      </div>
                      <div className="text-right">
                        <p className="text-[9px] font-black uppercase tracking-widest mb-1" style={{ color: '#9AA5B4' }}>
                          {isPaid ? 'Paid On' : 'Due Date'}
                        </p>
                        <p className="font-bold text-sm" style={{ color: '#1A2340' }}>
                          {isPaid ? formatPaidDateTime(inv.paidAt) : inv.dueDate}
                        </p>
                      </div>
                    </div>

                    <div className="mb-6">
                      <h3 className="text-lg md:text-xl font-black mb-1 tracking-tight" style={{ color: '#1A2340' }}>{inv.type}</h3>
                      <p className="text-[10px] font-mono font-bold text-slate-400 mb-3">{inv.id}</p>
                      <div className="space-y-1.5">
                        {inv.breakdown && Object.entries(inv.breakdown).map(([k, v]) => (
                          <div key={k} className="flex justify-between text-xs font-medium">
                            <span style={{ color: '#9AA5B4' }}>{k.replace('term', 'Term ')}</span>
                            <span style={{ color: '#4A5568' }}>₹{(v as number).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-5" style={{ borderTop: `1px solid ${isPaid ? '#A8E8A2' : '#FFB3CE'}` }}>
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest" style={{ color: '#9AA5B4' }}>Amount</p>
                        <p className="text-2xl md:text-3xl font-black tracking-tight" style={{ color: '#1A2340' }}>₹{Number(inv.amount).toLocaleString()}</p>
                      </div>
                      {!isPaid ? (
                        <div className="flex gap-2">
                          <button
                            onClick={() => setSelectedInvoice(inv)}
                            className="px-3.5 py-3 rounded-2xl font-black text-[10px] uppercase tracking-widest flex items-center justify-center text-[#FF4B8B]"
                            style={{ background: '#FFF0F5', border: '1.5px solid #FFB3CE' }}
                            title="View Invoice"
                          >
                            <Receipt className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(inv)}
                            className="px-3.5 py-3 rounded-2xl font-black text-[10px] uppercase tracking-widest flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700"
                            title="Download Invoice PDF"
                          >
                            <Download className="w-4 h-4" /> PDF
                          </button>
                          <button
                            onClick={() => setCheckoutInvoice(inv)}
                            className="px-5 py-3 rounded-2xl font-black text-[10px] uppercase tracking-widest active:scale-95 transition-all flex items-center gap-2 text-white"
                            style={{ background: '#3BB5F0', boxShadow: '0 4px 14px #3BB5F030' }}
                          >
                            <CreditCard className="w-4 h-4" /> Pay Now
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <button
                            onClick={() => setSelectedInvoice(inv)}
                            className="px-4 py-3 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all flex items-center gap-1.5"
                            style={{ background: '#F0FBF0', color: '#217A15', border: '1.5px solid #A8E8A2' }}
                          >
                            <Printer className="w-4 h-4" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(inv)}
                            className="px-4 py-3 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            <Download className="w-4 h-4" /> PDF
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Parent Online Checkout Modal */}
        {checkoutInvoice && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
            <div className="bg-white rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl space-y-6">
              <div className="flex justify-between items-center">
                <div>
                  <h3 className="text-xl font-black text-slate-900">Complete Payment</h3>
                  <p className="text-xs font-medium text-slate-500">{checkoutInvoice.type} • {checkoutInvoice.id}</p>
                </div>
                <button onClick={() => setCheckoutInvoice(null)} className="p-2 text-slate-400 hover:text-slate-800"><X className="w-5 h-5" /></button>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex justify-between items-center">
                <span className="text-xs font-bold uppercase text-slate-500">Payable Amount</span>
                <span className="text-2xl font-black text-slate-900">₹{Number(checkoutInvoice.amount).toLocaleString()}</span>
              </div>

              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Select Payment Method</p>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    { id: 'UPI', icon: Smartphone, label: 'UPI' },
                    { id: 'Card', icon: CreditCard, label: 'Card' },
                    { id: 'NetBanking', icon: Landmark, label: 'Bank' }
                  ] as const).map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setCheckoutChannel(m.id)}
                      className={`p-3 rounded-xl border-2 flex flex-col items-center gap-1.5 text-xs font-bold transition-all ${
                        checkoutChannel === m.id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-100 text-slate-500'
                      }`}
                    >
                      <m.icon className="w-5 h-5" />
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                onClick={() => processPayment(checkoutInvoice, 'Online')}
                disabled={syncing}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white py-4 rounded-2xl font-black uppercase tracking-widest text-xs flex items-center justify-center gap-2"
              >
                {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                Confirm & Pay ₹{Number(checkoutInvoice.amount).toLocaleString()}
              </button>
            </div>
          </div>
        )}

        {renderReceiptModal()}
      </>
    );
  }

  return (
    <div id="admin-fees-view" className="w-full min-h-full pb-20" style={{ background: '#F8FAFC' }}>
      <div className="bg-white px-4 md:px-8 py-6" style={{ borderBottom: '1.5px solid #F0F4F8' }}>
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: '#F0FBF0', border: '1.5px solid #A8E8A2' }}>
              <Banknote className="w-6 h-6" style={{ color: '#4BC83A' }} />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight" style={{ color: '#1A2340' }}>Payments & Fees</h2>
              <p className="text-[10px] font-black uppercase tracking-widest mt-0.5" style={{ color: '#9AA5B4' }}>Manage school bills and collections</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 md:gap-3">
            <button
              type="button"
              onClick={() => openCustomPaymentForStudent()}
              className="flex-1 md:flex-none px-5 md:px-6 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center justify-center gap-2 text-white"
              style={{ background: '#FF4B8B', boxShadow: '0 4px 14px #FF4B8B30' }}
            >
              <Plus className="w-4 h-4" /> Custom Payment
            </button>
            <button
              onClick={() => setShowConfigModal(true)}
              className="flex-1 md:flex-none px-5 md:px-7 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center justify-center gap-2 text-white"
              style={{ background: '#1A2340', boxShadow: '0 4px 14px rgba(26,35,64,0.25)' }}
            >
              <Settings className="w-4 h-4" /> Set Fees
            </button>
            <button
              onClick={loadData}
              className="flex-1 md:flex-none px-5 md:px-7 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2"
              style={{ background: '#fff', color: '#4A5568', border: '1.5px solid #F0F4F8' }}
            >
              {syncing ? <Loader2 className="w-4 h-4 animate-spin" style={{ color: '#3BB5F0' }} /> : <RefreshCw className="w-4 h-4" />}
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 py-5 md:py-8 space-y-5 md:space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 md:gap-5">
          <SummaryStat icon={CheckCircle} label="Fees Collected" value={stats.collected} accentColor="#4BC83A" lightColor="#F0FBF0" />
          <SummaryStat icon={TrendingUp} label="To Collect" value={stats.receivables} accentColor="#FF8C1A" lightColor="#FFF4EA" />
          <div className="col-span-2 sm:col-span-1">
            <SummaryStat icon={Target} label="Year Expected" value={stats.total} accentColor="#3BB5F0" lightColor="#EEF8FE" />
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-4 lg:items-center justify-between">
          <div className="flex items-center gap-2 p-1 rounded-2xl bg-slate-200/70 w-fit">
            <button
              type="button"
              onClick={() => setAdminTab('billing')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                adminTab === 'billing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              Student Billing
            </button>
            <button
              type="button"
              onClick={() => setAdminTab('history')}
              className={`px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                adminTab === 'history' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'
              }`}
            >
              <History className="w-3.5 h-3.5" /> Payment History ({invoices.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between flex-1 lg:justify-end">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
              <button
                onClick={() => setActiveProgram('All')}
                className="px-3.5 py-2 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all whitespace-nowrap"
                style={activeProgram === 'All' ? { background: '#3BB5F0', color: '#fff' } : { background: '#fff', color: '#9AA5B4', border: '1.5px solid #F0F4F8' }}
              >
                All Classes
              </button>
              {PROGRAMS.map(p => {
                const pc = PROGRAM_COLORS[p];
                return (
                  <button
                    key={p}
                    onClick={() => setActiveProgram(p)}
                    className="px-3.5 py-2 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all whitespace-nowrap"
                    style={activeProgram === p ? { background: pc.dot, color: '#fff' } : { background: '#fff', color: '#9AA5B4', border: '1.5px solid #F0F4F8' }}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: '#9AA5B4' }} />
              <input
                type="text"
                placeholder={adminTab === 'history' ? 'Search name or invoice ID...' : 'Search student name...'}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl text-xs font-bold outline-none transition-all"
                style={{ background: '#fff', border: '1.5px solid #F0F4F8', color: '#1A2340' }}
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>
        </div>

        {adminTab === 'history' ? (
          <div className="bg-white rounded-2xl overflow-hidden" style={{ border: '1.5px solid #F0F4F8' }}>
            <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-2">
                {(['All', 'Paid', 'Pending', 'Overdue'] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setHistoryStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
                      historyStatusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                <select
                  aria-label="Filter by payment method"
                  value={historyMethodFilter}
                  onChange={e => setHistoryMethodFilter(e.target.value as any)}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-700 outline-none"
                >
                  <option value="All">All Methods</option>
                  <option value="Online">Online</option>
                  <option value="Cash">Cash</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <button
                type="button"
                onClick={exportHistoryCsv}
                className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>

            {filteredPaymentHistory.length === 0 ? (
              <div className="p-14 text-center">
                <History className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <p className="text-sm font-black text-slate-700">No Matching Payment Records</p>
                <p className="text-xs text-slate-400 mt-1">Adjust your filters or create a bill in Student Billing.</p>
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-100">
                      <tr>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Invoice / Receipt</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Date</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Student</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Description</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400">Method</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Amount</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400 text-center">Status</th>
                        <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPaymentHistory.map(inv => {
                        const isPaid = inv.status === 'Paid';
                        const stu = studentMap[inv.studentId];
                        return (
                          <tr key={inv.id} className="hover:bg-slate-50/60">
                            <td className="px-6 py-4 text-xs font-mono font-bold text-slate-800">{inv.id}</td>
                            <td className="px-6 py-4 text-xs font-semibold text-slate-600">
                              {isPaid ? formatPaidDateTime(inv.paidAt) : `Due: ${inv.dueDate}`}
                            </td>
                            <td className="px-6 py-4">
                              <p className="text-xs font-black text-slate-900">{inv.studentName}</p>
                              <p className="text-[10px] font-bold text-slate-400">{stu?.program || inv.studentId}</p>
                            </td>
                            <td className="px-6 py-4 text-xs font-bold text-slate-700">{inv.type}</td>
                            <td className="px-6 py-4 text-xs font-bold text-slate-600">{inv.paymentMethod || '—'}</td>
                            <td className="px-6 py-4 text-right text-sm font-black text-slate-900">₹{Number(inv.amount).toLocaleString()}</td>
                            <td className="px-6 py-4 text-center">
                              <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                isPaid ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}>
                                {inv.status}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedInvoice(inv)}
                                  title={isPaid ? 'View Receipt' : 'View Invoice'}
                                  className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-black uppercase"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadPdf(inv)}
                                  title="Download PDF"
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase inline-flex items-center gap-1"
                                >
                                  <Download className="w-3 h-3" /> PDF
                                </button>
                                {!isPaid && (
                                  <button
                                    type="button"
                                    onClick={() => processPayment(inv, 'Cash')}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[10px] font-black uppercase"
                                  >
                                    Collect
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {filteredPaymentHistory.map(inv => {
                    const isPaid = inv.status === 'Paid';
                    return (
                      <div key={inv.id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-black text-slate-900">{inv.studentName} • {inv.type}</p>
                            <p className="text-[10px] font-mono text-slate-400">
                              {inv.id} • {isPaid ? formatPaidDateTime(inv.paidAt) : `Due ${inv.dueDate}`}
                            </p>
                          </div>
                          <span className={`text-sm font-black ${isPaid ? 'text-emerald-700' : 'text-rose-600'}`}>
                            ₹{Number(inv.amount).toLocaleString()}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase ${
                            isPaid ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                          }`}>
                            {inv.status}{inv.paymentMethod ? ` • ${inv.paymentMethod}` : ''}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => setSelectedInvoice(inv)} className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 text-[10px] font-black uppercase">
                              View
                            </button>
                            <button type="button" onClick={() => handleDownloadPdf(inv)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black uppercase inline-flex items-center gap-1">
                              <Download className="w-3 h-3" /> PDF
                            </button>
                            {!isPaid && (
                              <button type="button" onClick={() => processPayment(inv, 'Cash')} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[10px] font-black uppercase">
                                Collect
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        ) : (
        <div className="bg-white rounded-2xl overflow-hidden" style={{ border: '1.5px solid #F0F4F8' }}>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left">
              <thead style={{ background: '#F8FAFC', borderBottom: '1px solid #F0F4F8' }}>
                <tr>
                  <th className="px-8 py-4 text-[10px] font-black uppercase tracking-widest" style={{ color: '#9AA5B4' }}>Student</th>
                  <th className="px-8 py-4 text-[10px] font-black uppercase tracking-widest text-center" style={{ color: '#9AA5B4' }}>Billing History</th>
                  <th className="px-8 py-4 text-[10px] font-black uppercase tracking-widest text-right" style={{ color: '#9AA5B4' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map(s => {
                  const studentInvoices = invoices.filter(i => i.studentId === s.id).sort((a, b) => {
                    if (a.status !== 'Paid' && b.status === 'Paid') return -1;
                    if (a.status === 'Paid' && b.status !== 'Paid') return 1;
                    return b.id.localeCompare(a.id);
                  });
                  const pc = PROGRAM_COLORS[s.program] ?? PROGRAM_COLORS['Little Seeds'];
                  return (
                    <tr key={s.id} className="group hover:bg-slate-50/50 transition-colors" style={{ borderBottom: '1px solid #F0F4F8' }}>
                      <td className="px-8 py-6">
                        <div className="flex items-center gap-4">
                          <img src={s.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.id}`} alt={s.name} className="w-12 h-12 rounded-2xl object-cover shadow-sm" style={{ border: '2px solid #F0F4F8' }} />
                          <div>
                            <p className="text-base font-black leading-none mb-2" style={{ color: '#1A2340' }}>{s.name}</p>
                            <span className="text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full" style={{ background: pc.light, color: pc.text, border: `1px solid ${pc.border}` }}>
                              {s.program}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-8 py-6 text-center">
                        {studentInvoices.length > 0 ? (
                          <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                            {studentInvoices.map(inv => {
                              const isPaid = inv.status === 'Paid';
                              return (
                                <div key={inv.id} className="flex items-center justify-between p-3 rounded-2xl" style={{ background: isPaid ? '#F0FBF0' : '#FFF0F5', border: `1px solid ${isPaid ? '#A8E8A2' : '#FFB3CE'}` }}>
                                  <div className="text-left">
                                    <span className="text-[9px] font-bold uppercase block leading-none mb-1" style={{ color: '#9AA5B4' }}>{inv.type}</span>
                                    <span className="text-sm font-black" style={{ color: '#1A2340' }}>₹{Number(inv.amount).toLocaleString()}</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      onClick={() => setSelectedInvoice(inv)}
                                      className="px-3 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest text-[#3BB5F0]"
                                      style={{ background: '#EEF8FE', border: '1px solid #99D8F8' }}
                                      title={isPaid ? 'View Receipt' : 'View Invoice'}
                                    >
                                      <Receipt className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadPdf(inv)}
                                      className="px-2.5 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1"
                                      title="Download PDF"
                                    >
                                      <Download className="w-3.5 h-3.5" /> PDF
                                    </button>
                                    {!isPaid ? (
                                      <button
                                        onClick={() => processPayment(inv, 'Cash')}
                                        className="px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest flex items-center gap-2 text-white"
                                        style={{ background: '#4BC83A' }}
                                      >
                                        <Coins className="w-3.5 h-3.5" /> Collect
                                      </button>
                                    ) : (
                                      <span className="px-3 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest flex items-center gap-1" style={{ color: '#217A15' }}>
                                        <CheckCircle className="w-3.5 h-3.5" /> Paid
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-[10px] font-black uppercase tracking-widest px-4 py-2 rounded-full" style={{ background: '#F8FAFC', color: '#9AA5B4' }}>
                            No Bills Yet
                          </span>
                        )}
                      </td>
                      <td className="px-8 py-6 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCustomPaymentForStudent(s)}
                            className="px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800"
                          >
                            <Plus className="w-3.5 h-3.5" /> Custom
                          </button>
                          <button
                            onClick={() => { setSelectedComponents(new Set()); setBillModalMode('plan'); setShowBillModal(s); }}
                            className="px-5 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 inline-flex items-center gap-2 text-white"
                            style={{ background: '#FF4B8B' }}
                          >
                            <Plus className="w-4 h-4" /> Create Bill
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden">
            {filteredStudents.length === 0 ? (
              <div className="p-12 text-center text-[10px] font-bold uppercase tracking-widest" style={{ color: '#9AA5B4' }}>No students found</div>
            ) : filteredStudents.map(s => {
              const studentInvoices = invoices.filter(i => i.studentId === s.id).sort((a, b) => {
                if (a.status !== 'Paid' && b.status === 'Paid') return -1;
                if (a.status === 'Paid' && b.status !== 'Paid') return 1;
                return b.id.localeCompare(a.id);
              });
              const pc = PROGRAM_COLORS[s.program] ?? PROGRAM_COLORS['Little Seeds'];
              return (
                <div key={s.id} className="p-5 space-y-4" style={{ borderBottom: '1px solid #F0F4F8' }}>
                  <div className="flex items-center gap-3">
                    <img src={s.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.id}`} alt={s.name} className="w-12 h-12 rounded-xl object-cover" style={{ border: '2px solid #F0F4F8' }} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black truncate" style={{ color: '#1A2340' }}>{s.name}</p>
                      <span className="text-[9px] font-bold uppercase tracking-wider" style={{ color: pc.text }}>{s.program}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openCustomPaymentForStudent(s)}
                        aria-label={`Create custom payment for ${s.name}`}
                        className="px-2.5 py-2 rounded-xl bg-slate-100 text-slate-700 text-[10px] font-black uppercase"
                      >
                        Custom
                      </button>
                      <button
                        onClick={() => { setSelectedComponents(new Set()); setBillModalMode('plan'); setShowBillModal(s); }}
                        aria-label={`Create bill for ${s.name}`}
                        className="p-2.5 rounded-xl active:scale-90 transition-all text-white"
                        style={{ background: '#FF4B8B' }}
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                  </div>

                  {studentInvoices.length > 0 ? (
                    <div className="space-y-2.5">
                      {studentInvoices.map(inv => {
                        const isPaid = inv.status === 'Paid';
                        return (
                          <div key={inv.id} className="p-3.5 rounded-2xl flex items-center justify-between" style={{ background: isPaid ? '#F0FBF0' : '#FFF0F5', border: `1px solid ${isPaid ? '#A8E8A2' : '#FFB3CE'}` }}>
                            <div className="flex-1">
                              <p className="text-[9px] font-bold uppercase leading-none mb-1" style={{ color: '#9AA5B4' }}>{inv.type}</p>
                              <p className="text-base font-black" style={{ color: '#1A2340' }}>₹{Number(inv.amount).toLocaleString()}</p>
                            </div>
                            <div className="flex gap-2">
                              <button onClick={() => setSelectedInvoice(inv)} className="p-2.5 rounded-xl text-[#3BB5F0]" style={{ background: '#EEF8FE', border: '1px solid #99D8F8' }}>
                                <Receipt className="w-4 h-4" />
                              </button>
                              <button type="button" onClick={() => handleDownloadPdf(inv)} aria-label="Download PDF" className="p-2.5 rounded-xl bg-emerald-600 text-white">
                                <Download className="w-4 h-4" />
                              </button>
                              {!isPaid ? (
                                <button onClick={() => processPayment(inv, 'Cash')} className="p-2.5 rounded-xl text-white" style={{ background: '#4BC83A' }}>
                                  <Coins className="w-4 h-4" />
                                </button>
                              ) : (
                                <div className="p-2.5 rounded-xl text-[#217A15] flex items-center justify-center"><CheckCircle className="w-4 h-4" /></div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-100">
                      <FileText className="w-4 h-4 text-slate-400" />
                      <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">No Bills Yet</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        )}
      </div>

      {showBillModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{ background: 'rgba(15,30,60,0.55)', backdropFilter: 'blur(10px)' }}>
          <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl relative overflow-hidden">
            <div className="p-6 md:p-8 flex justify-between items-start bg-slate-50 border-b border-slate-100">
              <div>
                <h3 className="text-2xl font-black tracking-tight" style={{ color: '#1A2340' }}>Create a Bill</h3>
                <p className="text-xs font-bold mt-1 uppercase tracking-widest" style={{ color: '#9AA5B4' }}>Charging {showBillModal.name}</p>
              </div>
              <button onClick={() => setShowBillModal(null)} className="w-10 h-10 rounded-xl flex items-center justify-center bg-rose-50 text-rose-500 border border-rose-200"><X className="w-5 h-5" /></button>
            </div>

            <div className="px-6 pt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBillModalMode('plan')}
                className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all ${
                  billModalMode === 'plan' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                Standard Fee Plan
              </button>
              <button
                type="button"
                onClick={() => {
                  const stu = showBillModal;
                  setShowBillModal(null);
                  openCustomPaymentForStudent(stu);
                }}
                className="px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider bg-pink-50 text-pink-600 hover:bg-pink-100 border border-pink-200 transition-all"
              >
                + Other / Custom Payment
              </button>
            </div>

            <div className="p-6 space-y-3 overflow-y-auto max-h-[55vh] no-scrollbar">
              {Object.entries(getBreakdownForStudent(showBillModal)).map(([key, val]) => {
                const isBilled = alreadyBilledComponents.has(key);
                const isSelected = selectedComponents.has(key as any);
                return (
                  <button
                    key={key}
                    disabled={isBilled}
                    onClick={() => {
                      const next = new Set(selectedComponents);
                      if (next.has(key as any)) next.delete(key as any); else next.add(key as any);
                      setSelectedComponents(next);
                    }}
                    className="w-full flex items-center justify-between px-5 py-4 rounded-2xl transition-all disabled:opacity-40"
                    style={{
                      border: isBilled ? '1.5px solid #F0F4F8' : isSelected ? '1.5px solid #3BB5F0' : '1.5px solid #F0F4F8',
                      background: isBilled ? '#F8FAFC' : isSelected ? '#EEF8FE' : '#fff',
                    }}
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-6 h-6 rounded-lg flex items-center justify-center" style={isBilled ? { background: '#F0F4F8' } : isSelected ? { background: '#3BB5F0' } : { border: '2px solid #E2E8F0' }}>
                        {isBilled ? <ShieldCheck className="w-4 h-4 text-slate-300" /> : isSelected && <Check className="w-4 h-4 text-white" />}
                      </div>
                      <span className="text-sm font-black uppercase tracking-widest text-slate-800">{key.replace('term', 'Term ')}</span>
                    </div>
                    <span className="text-sm font-black text-slate-800">₹{(val as number).toLocaleString()}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-6 bg-white flex flex-col sm:flex-row justify-between items-center gap-4 border-t border-slate-100">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Total Bill Amount</p>
                <p className="text-3xl font-black text-slate-900">
                  ₹{Array.from(selectedComponents).reduce((sum, key) => sum + getBreakdownForStudent(showBillModal!)[key], 0).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => handleGenerateInvoice(showBillModal)}
                disabled={selectedComponents.size === 0 || syncing}
                className="w-full sm:w-auto px-8 py-4 rounded-2xl font-black text-xs uppercase tracking-widest disabled:opacity-30 flex items-center justify-center gap-2 text-white bg-sky-500"
              >
                {syncing ? <Loader2 className="w-5 h-5 animate-spin" /> : <><Receipt className="w-5 h-5" /> Send Bill</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCustomPaymentModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[210] flex items-center justify-center p-4" style={{ background: 'rgba(15,30,60,0.55)', backdropFilter: 'blur(10px)' }}>
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl relative overflow-hidden max-h-[92vh] flex flex-col">
            <div className="p-6 border-b border-slate-100 flex justify-between items-start bg-slate-50 shrink-0">
              <div>
                <h3 className="text-xl font-black tracking-tight text-slate-900">Custom / Other Payment</h3>
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1">Create any custom fee, transport, kit, event or direct payment</p>
              </div>
              <button type="button" onClick={() => setShowCustomPaymentModal(false)} className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-50 text-rose-500 border border-rose-200">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomPayment} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Student</label>
                <select
                  required
                  value={customForm.studentId}
                  onChange={e => setCustomForm({ ...customForm, studentId: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                >
                  <option value="">Select Student...</option>
                  {students.map(s => (
                    <option key={s.id} value={s.id}>{s.name} ({s.program} • {s.id})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Quick Category (or type custom below)</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {['Transport Fee', 'Uniform & Kit', 'Books & Stationery', 'Field Trip', 'Annual Day Fee', 'Exam / Activity Fee', 'Late Fee'].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCustomForm({ ...customForm, title: preset })}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all ${
                        customForm.title === preset ? 'bg-pink-600 text-white border-pink-600' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <input
                  required
                  placeholder="e.g. Bus Fee - December, Summer Camp, Uniform..."
                  value={customForm.title}
                  onChange={e => setCustomForm({ ...customForm, title: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    required
                    placeholder="e.g. 2500"
                    value={customForm.amount}
                    onChange={e => setCustomForm({ ...customForm, amount: e.target.value })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-black outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={customForm.dueDate}
                    onChange={e => setCustomForm({ ...customForm, dueDate: e.target.value })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Notes / Details (Optional)</label>
                <input
                  placeholder="e.g. Route A monthly pass, Size M kit..."
                  value={customForm.notes}
                  onChange={e => setCustomForm({ ...customForm, notes: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none"
                />
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <p className="text-xs font-black text-slate-800">Mark as Paid Immediately</p>
                    <p className="text-[10px] text-slate-400 font-medium">Off = send bill to Parent wallet • On = record completed payment</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={customForm.markAsPaid}
                    onChange={e => setCustomForm({ ...customForm, markAsPaid: e.target.checked })}
                    className="w-5 h-5 accent-emerald-600 rounded cursor-pointer"
                  />
                </label>

                {customForm.markAsPaid && (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    {(['Cash', 'Online', 'Cheque'] as const).map(m => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCustomForm({ ...customForm, paymentMethod: m })}
                        className={`py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all ${
                          customForm.paymentMethod === m ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={syncing}
                className="w-full py-3.5 rounded-2xl font-black text-xs uppercase tracking-widest text-white flex items-center justify-center gap-2 disabled:opacity-50"
                style={{ background: customForm.markAsPaid ? '#4BC83A' : '#FF4B8B' }}
              >
                {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />}
                {customForm.markAsPaid ? 'Record Payment & Generate Receipt' : 'Send Custom Bill'}
              </button>
            </form>
          </div>
        </div>
      )}

      {showConfigModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4" style={{ background: 'rgba(15,30,60,0.55)', backdropFilter: 'blur(10px)' }}>
          <div className="bg-white rounded-3xl w-full max-w-4xl shadow-2xl relative flex flex-col max-h-[90vh] overflow-hidden">
            <div className="p-6 md:p-8 flex justify-between items-start bg-slate-50 border-b border-slate-100">
              <div>
                <h3 className="text-2xl font-black text-slate-900">Setup School Fees</h3>
                <p className="text-xs font-bold mt-1 uppercase tracking-widest text-slate-400">Define term costs for programs and offers</p>
              </div>
              <button onClick={() => setShowConfigModal(false)} className="w-10 h-10 rounded-xl flex items-center justify-center bg-rose-50 text-rose-500 border border-rose-200"><X className="w-5 h-5" /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6 no-scrollbar">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400">1. Pick a Program</label>
                  <div className="grid grid-cols-2 gap-2">
                    {PROGRAMS.map(p => {
                      const pc = PROGRAM_COLORS[p];
                      return (
                        <button key={p} onClick={() => setConfigActiveProgram(p)} className="px-3 py-3 rounded-xl text-[10px] font-black uppercase tracking-wider" style={configActiveProgram === p ? { background: pc.dot, color: '#fff' } : { background: '#fff', color: '#9AA5B4', border: '1.5px solid #F0F4F8' }}>
                          {p}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400">2. Pick a Category</label>
                  <div className="grid grid-cols-2 gap-2">
                    {OFFERS.map(o => (
                      <button key={o} onClick={() => setConfigActiveOffer(o)} className="px-3 py-3 rounded-xl text-[10px] font-black uppercase tracking-wider" style={configActiveOffer === o ? { background: '#4BC83A', color: '#fff' } : { background: '#fff', color: '#9AA5B4', border: '1.5px solid #F0F4F8' }}>
                        {o}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-100">
                <h4 className="text-base font-black uppercase tracking-tight mb-4 flex items-center gap-2 text-slate-900">
                  <Coins className="w-5 h-5 text-amber-500" /> Editing Costs for {configActiveProgram} ({configActiveOffer})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(['application', 'registration', 'material', 'term1', 'term2', 'term3'] as const).map(field => (
                    <div key={field} className="space-y-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-slate-400">{field.replace('term', 'Term ')} Cost</label>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-black text-slate-300">₹</span>
                        <input
                          type="number"
                          value={matrix[configActiveProgram][configActiveOffer][field]}
                          onChange={e => setMatrix(prev => ({
                            ...prev,
                            [configActiveProgram]: {
                              ...prev[configActiveProgram],
                              [configActiveOffer]: { ...prev[configActiveProgram][configActiveOffer], [field]: Number(e.target.value) },
                            },
                          }))}
                          className="w-full pl-8 pr-4 py-3 rounded-xl text-sm font-black bg-white border border-slate-200 outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-6 bg-white flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-100">
              <div className="flex items-baseline gap-3">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Total Year Plan:</span>
                <span className="text-3xl font-black text-slate-900">
                  ₹{Object.values(matrix[configActiveProgram][configActiveOffer]).reduce((a: number, b: any) => a + (b as number), 0).toLocaleString()}
                </span>
              </div>
              <button
                onClick={() => {
                  localStorage.setItem('JOIS_FEE_MATRIX_V2', JSON.stringify(matrix));
                  showToast?.('Prices Updated', 'success', 'The new costs have been saved.');
                  setShowConfigModal(false);
                }}
                className="w-full sm:w-auto px-10 py-4 rounded-2xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 text-white bg-emerald-500"
              >
                <Save className="w-4 h-4" /> Save All Costs
              </button>
            </div>
          </div>
        </div>
      )}

      {renderReceiptModal()}
    </div>
  );
};
