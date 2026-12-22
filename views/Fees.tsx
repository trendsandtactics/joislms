import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { db } from '../services/persistence';
import { fetchCollectionStrict, invalidateCollections } from '../services/dataStore';
import {
  computeInvoiceSummary,
  computeFinanceRollup,
  filterInvoicesForStudent,
  getLinkedChildrenForParent,
  buildFinanceReconciliationReport,
  createIdempotencyKey,
  deriveInvoiceAcademicYear,
  deriveInvoiceTerm
} from '../services/financeService';
import {
  csvCell,
  formatINR,
  formatSchoolDate,
  formatSchoolDateTime,
  getAcademicYearForDate,
  getSchoolDateString,
  toPaise
} from '../services/formatters';
import { UserRole, ProgramType, Invoice, Student, FeeBreakdown, CanonicalInvoiceStatus } from '../types';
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
  Plus,
  ShieldCheck,
  Search,
  Wallet,
  FileText,
  Smartphone,
  Landmark,
  AlertTriangle,
  RotateCcw,
  ClipboardCheck
} from 'lucide-react';
import { JOIS_LOGO_URL, JOIS_LOCAL_LOGO } from '../data/mockData';
import { ToastType } from '../components/Toast';
import { buildInvoicePdfBytesWithAssets, downloadInvoicePdf } from '../services/invoicePdf';
import { isNativeAndroid } from '../services/alertService';

function canDisplayInlinePdf(): boolean {
  if (typeof window === 'undefined') return false;
  if (isNativeAndroid()) return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isCoarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  const pdfUnsupported =
    typeof navigator.pdfViewerEnabled === 'boolean' && navigator.pdfViewerEnabled === false;
  return !isMobileUa && !isCoarsePointer && !pdfUnsupported && window.innerWidth >= 768;
}
import {
  ChildSwitcher,
  ConfirmDialog,
  DataStateBanner,
  FeesSkeleton,
  InvoiceStatusBadge
} from '../components/ui/StateViews';

interface FeesProps {
  role?: UserRole;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  currentUser?: any;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
  isOnline?: boolean;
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
  term3: 10000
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
  'Future Makers': { dot: '#3BB5F0', light: '#EEF8FE', text: '#1270A0', border: '#99D8F8' }
};

const ALL_STATUS_FILTERS: Array<'All' | CanonicalInvoiceStatus> = [
  'All', 'Paid', 'Unpaid', 'Partially Paid', 'Overdue', 'Processing', 'Failed', 'Refunded', 'Cancelled'
];

const SummaryStat = ({ icon: Icon, label, value, sub, accentColor, lightColor }: any) => (
  <div
    className="bg-white p-4 md:p-5 rounded-2xl flex items-center gap-3 md:gap-4 min-w-0 transition-all relative overflow-hidden"
    style={{ border: `1.5px solid ${accentColor}28`, boxShadow: `0 2px 14px ${accentColor}12` }}
  >
    <span className="absolute inset-x-0 top-0 h-1 rounded-t-2xl" style={{ background: accentColor }} />
    <div className="w-10 h-10 md:w-12 md:h-12 rounded-xl flex items-center justify-center shrink-0" style={{ background: lightColor }}>
      <Icon className="w-5 h-5 md:w-6 md:h-6" style={{ color: accentColor }} />
    </div>
    <div className="min-w-0">
      <p className="text-[9px] md:text-[10px] font-black uppercase tracking-wider mb-1 leading-none truncate" style={{ color: '#9AA5B4' }}>{label}</p>
      <p className="text-lg md:text-2xl font-black leading-none truncate tracking-tight" style={{ color: '#1A2340' }}>{formatINR(value)}</p>
      {sub && <p className="text-[10px] font-bold text-slate-400 mt-1 truncate">{sub}</p>}
    </div>
  </div>
);

export const Fees: React.FC<FeesProps> = ({
  role,
  showToast,
  currentUser,
  selectedChildId,
  onSelectChild,
  isOnline = true
}) => {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [matrix, setMatrix] = useState<FeeMatrix>(DEFAULT_FEE_MATRIX);

  const [searchTerm, setSearchTerm] = useState('');
  const [activeProgram, setActiveProgram] = useState<'All' | ProgramType>('All');
  const [academicYearFilter, setAcademicYearFilter] = useState<string>('All');
  const [termFilter, setTermFilter] = useState<string>('All');
  const [adminTab, setAdminTab] = useState<'billing' | 'history'>('billing');
  const [parentTab, setParentTab] = useState<'invoices' | 'history'>('invoices');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'All' | CanonicalInvoiceStatus>('All');
  const [historyMethodFilter, setHistoryMethodFilter] = useState<'All' | 'Online' | 'Cash' | 'Cheque'>('All');

  const [showConfigModal, setShowConfigModal] = useState(false);
  const [configActiveProgram, setConfigActiveProgram] = useState<ProgramType>('Little Seeds');
  const [configActiveOffer, setConfigActiveOffer] = useState<OfferType>('Regular');
  const [showBillModal, setShowBillModal] = useState<Student | null>(null);
  const [selectedComponents, setSelectedComponents] = useState<Set<keyof FeeBreakdown>>(new Set());
  const [billDiscount, setBillDiscount] = useState('');
  const [billTerm, setBillTerm] = useState('Term 1');
  const [showCustomPaymentModal, setShowCustomPaymentModal] = useState(false);
  const [customForm, setCustomForm] = useState({
    studentId: '',
    title: '',
    amount: '',
    discountAmount: '',
    term: 'General',
    academicYear: getAcademicYearForDate(),
    dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    markAsPaid: false,
    paymentMethod: 'Cash' as 'Cash' | 'Online' | 'Cheque',
    notes: ''
  });

  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [receiptPdfUrl, setReceiptPdfUrl] = useState<string | null>(null);
  const [receiptPdfLoading, setReceiptPdfLoading] = useState(false);
  const [receiptPreviewMode, setReceiptPreviewMode] = useState<'pdf' | 'html'>(() =>
    canDisplayInlinePdf() ? 'pdf' : 'html'
  );
  const inlinePdfSupported = canDisplayInlinePdf();
  const [checkoutInvoice, setCheckoutInvoice] = useState<Invoice | null>(null);
  const [checkoutAmount, setCheckoutAmount] = useState('');
  const [checkoutMethod, setCheckoutMethod] = useState<'Online' | 'Cash' | 'Cheque' | 'UPI' | 'Card' | 'NetBanking'>('UPI');
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const checkoutIdempKeyRef = useRef<string>('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const [refundTarget, setRefundTarget] = useState<Invoice | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [submittingRefund, setSubmittingRefund] = useState(false);

  const [showReconciliation, setShowReconciliation] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);

  const [adminSignature, setAdminSignature] = useState<string | null>(null);
  const receiptRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);

  const isParent = role === UserRole.PARENT;
  const isAdmin = role === UserRole.ADMIN || role === UserRole.FOUNDER;
  const todayStr = getSchoolDateString(new Date());

  const loadData = useCallback(async (options?: { force?: boolean; silent?: boolean }) => {
    const seq = ++loadSeqRef.current;
    if (options?.silent) setIsRefreshing(true);
    else setSyncing(true);
    setLoadError(null);

    try {
      const [invsRes, stdsRes] = await Promise.all([
        fetchCollectionStrict('invoices', { force: options?.force }),
        fetchCollectionStrict('students', { force: options?.force })
      ]);
      if (seq !== loadSeqRef.current) return;
      setInvoices(invsRes.data || []);
      setStudents(stdsRes.data || []);
      setLastUpdated(invsRes.timestamp);
      setHasLoaded(true);

      // Non-critical signature load
      db.getAll('staff').then(staffList => {
        if (seq !== loadSeqRef.current) return;
        const adminStaff = (staffList || []).find((s: any) =>
          (s.role === 'Admin' || s.role === 'Founder' || s.role === 'Principal') && s.signature
        );
        if (adminStaff) setAdminSignature(adminStaff.signature);
      }).catch(() => {});
    } catch (err: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(err?.message || 'Could not load finance records. Please retry.');
    } finally {
      if (seq === loadSeqRef.current) {
        setSyncing(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadData({ force: false });
    try {
      const savedMatrix = localStorage.getItem('JOIS_FEE_MATRIX_V2');
      if (savedMatrix) setMatrix(JSON.parse(savedMatrix));
    } catch {}
    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'invoices' || col === 'students') {
        invalidateCollections(['invoices', 'students']);
        loadData({ force: true, silent: true });
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => window.removeEventListener('jois:realtime', handleRealtime);
  }, [loadData]);

  const studentMap = useMemo(() => {
    const map: Record<string, Student> = {};
    for (const s of students) map[s.id] = s;
    return map;
  }, [students]);

  const academicYears = useMemo(() => {
    const years = new Set<string>([getAcademicYearForDate()]);
    for (const inv of invoices) years.add(deriveInvoiceAcademicYear(inv));
    return ['All', ...Array.from(years).sort().reverse()];
  }, [invoices]);

  const reconciliation = useMemo(
    () => buildFinanceReconciliationReport(students, invoices, todayStr),
    [students, invoices, todayStr]
  );

  const getBreakdownForStudent = useCallback((student: Student) => {
    const pRates = matrix[student.program] || DEFAULT_FEE_MATRIX[student.program] || DEFAULT_FEE_MATRIX['Little Seeds'];
    const offer = (student.offer as OfferType) || 'Regular';
    return pRates[offer] || pRates['Regular'];
  }, [matrix]);

  const alreadyBilledComponents = useMemo(() => {
    if (!showBillModal) return new Set<string>();
    const studentInvoices = invoices.filter(i => i.studentId === showBillModal.id && computeInvoiceSummary(i, todayStr).status !== 'Cancelled');
    const billedKeys = new Set<string>();
    studentInvoices.forEach(inv => {
      if (inv.breakdown) Object.keys(inv.breakdown).forEach(k => billedKeys.add(k));
    });
    return billedKeys;
  }, [showBillModal, invoices, todayStr]);

  const openCheckoutModal = (inv: Invoice, defaultMethod: 'Online' | 'Cash' | 'Cheque' | 'UPI' | 'Card' | 'NetBanking' = 'UPI') => {
    const summary = computeInvoiceSummary(inv, todayStr);
    if (summary.outstanding <= 0) {
      showToast?.('Already Paid', 'info', 'No balance remaining on this invoice.');
      return;
    }
    setCheckoutInvoice(inv);
    setCheckoutAmount(String(summary.outstanding));
    setCheckoutMethod(defaultMethod);
    setCheckoutNotes('');
    checkoutIdempKeyRef.current = createIdempotencyKey(inv.id, summary.outstanding);
  };

  const submitPayment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!checkoutInvoice || submittingPayment) return;
    const summary = computeInvoiceSummary(checkoutInvoice, todayStr);
    const amt = Number(checkoutAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast?.('Invalid Amount', 'error', 'Enter a payment amount greater than ₹0.');
      return;
    }
    if (toPaise(amt) > summary.outstandingPaise) {
      showToast?.('Amount Too High', 'error', `Maximum payable balance is ${formatINR(summary.outstanding)}.`);
      return;
    }

    setSubmittingPayment(true);
    try {
      const key = checkoutIdempKeyRef.current || createIdempotencyKey(checkoutInvoice.id, amt);
      checkoutIdempKeyRef.current = key;
      const result = await db.recordInvoicePayment(checkoutInvoice.id, {
        amount: amt,
        method: checkoutMethod,
        idempotencyKey: key,
        notes: checkoutNotes.trim() || undefined
      });
      invalidateCollections(['invoices', 'students']);
      const updatedInvoice = result.invoice || {
        ...checkoutInvoice,
        paidAmount: summary.netPaid + amt,
        status: result.remainingBalance === 0 ? 'Paid' : 'Pending',
        paymentStatus: result.status,
        paymentMethod: checkoutMethod === 'UPI' || checkoutMethod === 'Card' || checkoutMethod === 'NetBanking' ? 'Online' : checkoutMethod,
        transactionRef: result.payment?.transactionRef,
        paidAt: result.payment?.paidAt || new Date().toISOString()
      };
      setCheckoutInvoice(null);
      await loadData({ force: true, silent: true });
      setSelectedInvoice(updatedInvoice);
      showToast?.(
        result.idempotentReplay ? 'Payment Already Recorded' : 'Payment Successful',
        'success',
        `${formatINR(amt)} recorded. Remaining balance: ${formatINR(result.remainingBalance ?? 0)}.`
      );
    } catch (err: any) {
      showToast?.('Payment Failed', 'error', err?.message || 'Could not process payment.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget || submittingRefund) return;
    const summary = computeInvoiceSummary(refundTarget, todayStr);
    const amt = Number(refundAmount);
    if (!Number.isFinite(amt) || amt <= 0 || toPaise(amt) > summary.netPaidPaise) {
      showToast?.('Invalid Refund Amount', 'error', `Enter an amount up to ${formatINR(summary.netPaid)}.`);
      return;
    }
    setSubmittingRefund(true);
    try {
      await db.refundInvoice(refundTarget.id, { amount: amt, reason: refundReason.trim() || 'Administrative refund' });
      invalidateCollections(['invoices', 'students']);
      setRefundTarget(null);
      setRefundAmount('');
      setRefundReason('');
      await loadData({ force: true, silent: true });
      showToast?.('Refund Issued', 'success', `Refunded ${formatINR(amt)} on ${refundTarget.id}.`);
    } catch (err: any) {
      showToast?.('Refund Failed', 'error', err?.message || 'Could not issue refund.');
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handleCancelInvoice = async () => {
    if (!cancelTarget) return;
    setSyncing(true);
    try {
      await db.update('invoices', cancelTarget.id, { status: 'Cancelled', paymentStatus: 'Cancelled' });
      invalidateCollections(['invoices', 'students']);
      setCancelTarget(null);
      await loadData({ force: true, silent: true });
      showToast?.('Invoice Cancelled', 'info', `${cancelTarget.id} has been cancelled.`);
    } catch (err: any) {
      showToast?.('Error', 'error', err?.message || 'Could not cancel invoice.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadPdf = async (inv: Invoice) => {
    try {
      const sig = adminSignature || (isAdmin ? currentUser?.signature : null);
      await downloadInvoicePdf(inv, studentMap[inv.studentId]?.program, {
        logoUrl: JOIS_LOCAL_LOGO,
        signatureDataUrl: sig
      });
      const summary = computeInvoiceSummary(inv, todayStr);
      showToast?.(
        summary.status === 'Paid' ? 'Receipt PDF Downloaded' : 'Invoice PDF Downloaded',
        'success',
        `${inv.id} saved as PDF.`
      );
    } catch (err: any) {
      showToast?.('PDF Error', 'error', err?.message || 'Could not generate invoice PDF.');
    }
  };

  // Generate the exact WYSIWYG PDF Blob URL whenever a receipt/invoice is previewed
  useEffect(() => {
    if (!selectedInvoice) {
      setReceiptPdfUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setReceiptPdfLoading(false);
      return;
    }
    let cancelled = false;
    setReceiptPdfLoading(true);
    setReceiptPreviewMode(canDisplayInlinePdf() ? 'pdf' : 'html');
    const sig = adminSignature || (isAdmin ? currentUser?.signature : null);
    buildInvoicePdfBytesWithAssets(selectedInvoice, {
      studentProgram: studentMap[selectedInvoice.studentId]?.program,
      logoUrl: JOIS_LOCAL_LOGO,
      signatureDataUrl: sig
    })
      .then(bytes => {
        if (cancelled) return;
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        setReceiptPdfUrl(prev => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      })
      .catch(() => {
        if (!cancelled) setReceiptPreviewMode('html');
      })
      .finally(() => {
        if (!cancelled) setReceiptPdfLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedInvoice, adminSignature, isAdmin, currentUser?.signature, studentMap]);

  const handleGenerateInvoice = async (student: Student) => {
    if (selectedComponents.size === 0 || syncing) return;
    const fullBreakdown = getBreakdownForStudent(student);
    const selectedBreakdown: Partial<FeeBreakdown> = {};
    let total = 0;
    selectedComponents.forEach(comp => {
      selectedBreakdown[comp] = fullBreakdown[comp];
      total += fullBreakdown[comp];
    });
    const discountNum = Math.max(0, Math.min(total, Number(billDiscount || 0)));
    const newInvoice: Invoice = {
      id: `INV-${Date.now()}`,
      studentId: student.id,
      studentName: student.name,
      amount: total,
      discountAmount: discountNum,
      academicYear: getAcademicYearForDate(),
      term: billTerm,
      breakdown: selectedBreakdown,
      dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      status: 'Pending',
      paymentStatus: discountNum >= total && total > 0 ? 'Paid' : 'Unpaid',
      type: selectedComponents.size > 1 ? `School Fee Bundle (${billTerm})` : `${(Array.from(selectedComponents)[0] as string).toUpperCase()} Fee`
    };
    setSyncing(true);
    try {
      await db.create('invoices', newInvoice);
      if (newInvoice.paymentStatus !== 'Paid') {
        await db.update('students', student.id, { feesStatus: 'Pending' });
      }
      invalidateCollections(['invoices', 'students']);
      showToast?.('Bill Created', 'success', `Invoice ${formatINR(total - discountNum)} created for ${student.name}.`);
      setShowBillModal(null);
      setBillDiscount('');
      await loadData({ force: true, silent: true });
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
      discountAmount: '',
      term: 'General',
      academicYear: getAcademicYearForDate(),
      dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      markAsPaid: false,
      paymentMethod: 'Cash',
      notes: ''
    });
    setShowCustomPaymentModal(true);
  };

  const handleCreateCustomPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncing) return;
    const stu = studentMap[customForm.studentId];
    const cleanTitle = customForm.title.trim();
    const amt = Number(customForm.amount);
    const disc = Math.max(0, Number(customForm.discountAmount || 0));
    if (!stu) {
      showToast?.('Select Student', 'error', 'Please select a student.');
      return;
    }
    if (!cleanTitle) {
      showToast?.('Title Required', 'error', 'Enter a payment title or description.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast?.('Invalid Amount', 'error', 'Enter a valid amount greater than ₹0.');
      return;
    }
    if (disc > amt) {
      showToast?.('Invalid Discount', 'error', 'Discount cannot exceed billed amount.');
      return;
    }

    const netAmt = Math.max(0, amt - disc);
    const paidAt = customForm.markAsPaid ? new Date().toISOString() : undefined;
    const itemLabel = customForm.notes.trim() ? `${cleanTitle} (${customForm.notes.trim()})` : cleanTitle;
    const newInvoice: Invoice = {
      id: `INV-${Date.now()}`,
      studentId: stu.id,
      studentName: stu.name,
      amount: amt,
      discountAmount: disc,
      paidAmount: customForm.markAsPaid ? netAmt : 0,
      academicYear: customForm.academicYear,
      term: customForm.term,
      breakdown: { [itemLabel]: amt },
      dueDate: customForm.dueDate || todayStr,
      status: customForm.markAsPaid ? 'Paid' : 'Pending',
      paymentStatus: customForm.markAsPaid ? 'Paid' : 'Unpaid',
      type: cleanTitle,
      ...(customForm.markAsPaid ? { paymentMethod: customForm.paymentMethod, paidAt } : {})
    };

    setSyncing(true);
    try {
      await db.create('invoices', newInvoice);
      if (customForm.markAsPaid && netAmt > 0) {
        await db.recordInvoicePayment(newInvoice.id, {
          amount: netAmt,
          method: customForm.paymentMethod,
          idempotencyKey: createIdempotencyKey(newInvoice.id, netAmt),
          notes: customForm.notes.trim() || 'Recorded at bill creation'
        }).catch(() => {});
      } else if (!customForm.markAsPaid) {
        await db.update('students', stu.id, { feesStatus: 'Pending' });
      }
      invalidateCollections(['invoices', 'students']);
      showToast?.(
        customForm.markAsPaid ? 'Payment Recorded' : 'Custom Bill Created',
        'success',
        `${stu.name} • ${cleanTitle} (${formatINR(netAmt)})`
      );
      setShowCustomPaymentModal(false);
      await loadData({ force: true, silent: true });
      if (customForm.markAsPaid) setSelectedInvoice(newInvoice);
    } catch {
      showToast?.('Save Failed', 'error', 'Could not save custom payment.');
    } finally {
      setSyncing(false);
    }
  };

  const renderReceiptModal = () => {
    if (!selectedInvoice) return null;
    const summary = computeInvoiceSummary(selectedInvoice, todayStr);
    const isPaid = summary.status === 'Paid';
    const docDate = summary.lastPaymentAt ? formatSchoolDateTime(summary.lastPaymentAt) : formatSchoolDate(selectedInvoice.dueDate);

    return (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[250] flex justify-center p-2 md:p-4"
        style={{ background: 'rgba(15,30,60,0.92)', backdropFilter: 'blur(16px)', overflowY: 'auto' }}
      >
        <div className="w-full max-w-3xl relative mt-4 md:mt-8 mb-16 flex flex-col items-center">
          <div className="flex justify-between items-center flex-wrap gap-2 w-full mb-4 px-2 print:hidden">
            <button
              onClick={() => setSelectedInvoice(null)}
              aria-label="Close receipt"
              className="min-w-[44px] min-h-[44px] rounded-2xl flex items-center justify-center bg-white text-gray-600 shadow-sm"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center flex-wrap gap-2">
              {inlinePdfSupported && (
                <div className="flex p-1 rounded-xl bg-white/15 border border-white/20">
                  <button
                    type="button"
                    onClick={() => setReceiptPreviewMode('pdf')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${
                      receiptPreviewMode === 'pdf' ? 'bg-white text-[#003B7A]' : 'text-white/80 hover:text-white'
                    }`}
                  >
                    PDF View
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptPreviewMode('html')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${
                      receiptPreviewMode === 'html' ? 'bg-white text-[#003B7A]' : 'text-white/80 hover:text-white'
                    }`}
                  >
                    Receipt View
                  </button>
                </div>
              )}
              {receiptPdfUrl && inlinePdfSupported && (
                <a
                  href={receiptPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] bg-sky-500 hover:bg-sky-600 text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow-lg transition-colors flex items-center gap-2"
                >
                  <FileText className="w-4 h-4" /> Open
                </a>
              )}
              <button
                type="button"
                onClick={() => handleDownloadPdf(selectedInvoice)}
                className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow-lg transition-colors flex items-center gap-2"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[44px] bg-[#003B7A] hover:bg-[#002c5c] text-white px-4 py-2.5 rounded-xl font-bold text-xs shadow-lg transition-colors flex items-center gap-2"
              >
                <Printer className="w-4 h-4" /> Print
              </button>
            </div>
          </div>

          {receiptPreviewMode === 'pdf' && (
            <div className={`w-full h-[78vh] bg-white rounded-3xl overflow-hidden shadow-2xl border border-white/20 mb-4 print:hidden flex items-center justify-center ${!inlinePdfSupported || receiptPdfLoading || !receiptPdfUrl ? 'p-6' : ''}`}>
              {!inlinePdfSupported ? (
                <div className="max-w-sm text-center space-y-4">
                  <FileText className="w-10 h-10 text-[#003B7A] mx-auto" />
                  <p className="text-sm font-black text-slate-900">Inline PDF preview is not supported on this device</p>
                  <p className="text-xs font-medium text-slate-500">Use Receipt View for instant mobile preview, or download the PDF file.</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setReceiptPreviewMode('html')}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#003B7A] text-white text-xs font-bold"
                    >
                      Receipt View
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(selectedInvoice)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" /> Download PDF
                    </button>
                  </div>
                </div>
              ) : receiptPdfLoading ? (
                <div className="flex flex-col items-center gap-3 text-slate-500">
                  <Loader2 className="w-8 h-8 animate-spin text-[#003B7A]" />
                  <p className="text-xs font-black uppercase tracking-widest">Generating exact PDF preview…</p>
                </div>
              ) : receiptPdfUrl ? (
                <iframe
                  src={receiptPdfUrl}
                  title={`Invoice PDF ${selectedInvoice.id}`}
                  className="w-full h-full border-0 bg-slate-100"
                />
              ) : (
                <p className="text-xs font-bold text-slate-500">Preview unavailable — click Download PDF or switch to Receipt View.</p>
              )}
            </div>
          )}

          <div
            id="printable-receipt"
            ref={receiptRef}
            className={`w-full bg-white rounded-3xl relative p-5 sm:p-8 md:p-10 print:p-0 shadow-2xl print:shadow-none overflow-hidden ${receiptPreviewMode === 'pdf' ? 'hidden print:block' : 'block'}`}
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
              <div className="flex flex-col sm:flex-row justify-between items-start gap-4 border-b-2 border-[#003B7A] pb-5">
                <div className="flex items-center gap-4">
                  <img
                    src={JOIS_LOGO_URL}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).src = JOIS_LOCAL_LOGO; }}
                    alt="JOIS Logo"
                    className="w-20 md:w-24 h-auto object-contain"
                  />
                  <div>
                    <h1 className="text-lg md:text-2xl font-black text-[#003B7A] uppercase tracking-wide leading-none">Junior Odyssey</h1>
                    <p className="text-xs md:text-sm font-bold text-[#003B7A] tracking-widest uppercase mt-1">International School</p>
                    <p className="text-xs text-gray-500 mt-1 leading-relaxed">1/13, MR Radha St, Pudupakkam OMR<br />Near Sipcot Siruseri</p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <h2 className="text-xl md:text-3xl font-black text-[#003B7A] uppercase tracking-widest">
                    {isPaid ? 'Receipt' : summary.netPaid > 0 ? 'Partial Receipt' : 'Invoice'}
                  </h2>
                  <p className="text-xs font-semibold text-gray-500 mt-1.5">
                    No: <span className="text-gray-800 font-mono">{selectedInvoice.id}</span>
                  </p>
                  <p className="text-xs font-semibold text-gray-500">
                    Date: <span className="text-gray-800">{docDate}</span>
                  </p>
                  {summary.lastTransactionRef && (
                    <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                      Ref: <span className="font-mono">{summary.lastTransactionRef}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <InvoiceStatusBadge status={summary.status} daysOverdue={summary.daysOverdue} />
                <span className="text-xs font-bold text-slate-600">
                  {isPaid ? 'Paid in full — no balance remaining' : `Remaining balance: ${formatINR(summary.outstanding)}`}
                </span>
              </div>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 border-b border-gray-200 pb-1">
                    {summary.netPaid > 0 ? 'Received From' : 'Billed To'}
                  </h3>
                  <p className="text-base font-bold text-gray-900 break-words">{selectedInvoice.studentName}</p>
                  <p className="text-xs font-semibold text-gray-500 mt-1">Student ID: <span className="text-gray-800 font-mono">{selectedInvoice.studentId}</span></p>
                  <p className="text-xs font-semibold text-gray-500">Academic Year: <span className="text-gray-800">{summary.academicYear}</span> • {summary.term}</p>
                </div>
                <div>
                  <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 border-b border-gray-200 pb-1">
                    Payment Details
                  </h3>
                  <p className="text-xs font-semibold text-gray-500">Description: <span className="text-gray-800">{selectedInvoice.type}</span></p>
                  <p className="text-xs font-semibold text-gray-500 mt-1">Due Date: <span className="text-gray-800">{formatSchoolDate(selectedInvoice.dueDate)}</span></p>
                  {selectedInvoice.paymentMethod && (
                    <p className="text-xs font-semibold text-gray-500 mt-1">Mode: <span className="text-gray-800">{selectedInvoice.paymentMethod}</span></p>
                  )}
                </div>
              </div>

              <div className="mt-6 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#003B7A] text-white">
                      <th className="py-2.5 px-4 text-[10px] font-black uppercase tracking-widest rounded-tl-lg">Description</th>
                      <th className="py-2.5 px-4 text-[10px] font-black uppercase tracking-widest text-right rounded-tr-lg">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="border-x border-gray-200">
                    {(selectedInvoice.breakdown && Object.keys(selectedInvoice.breakdown).length > 0
                      ? Object.entries(selectedInvoice.breakdown)
                      : [[selectedInvoice.type, summary.totalBilled]]
                    ).map(([k, v], idx) => (
                      <tr key={k} className={idx % 2 === 0 ? 'bg-gray-50/50' : 'bg-white'}>
                        <td className="py-3 px-4 text-sm font-semibold text-gray-700 capitalize border-b border-gray-100">
                          {String(k).replace(/^term(\d+)/i, 'Term $1')} Fee
                        </td>
                        <td className="py-3 px-4 text-sm font-bold text-gray-800 text-right border-b border-gray-100">
                          {formatINR(v as number)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border-x border-b border-gray-200 bg-slate-50 rounded-b-lg p-4 space-y-1.5 text-sm">
                  <div className="flex justify-between font-semibold text-slate-600">
                    <span>Total Billed</span>
                    <span>{formatINR(summary.totalBilled)}</span>
                  </div>
                  {summary.discount > 0 && (
                    <div className="flex justify-between font-semibold text-emerald-700">
                      <span>Discount</span>
                      <span>- {formatINR(summary.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-emerald-700">
                    <span>Amount Paid</span>
                    <span>{formatINR(summary.totalPaid)}</span>
                  </div>
                  {summary.refunded > 0 && (
                    <div className="flex justify-between font-bold text-violet-700">
                      <span>Refunded</span>
                      <span>{formatINR(summary.refunded)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-slate-200 text-base font-black text-[#003B7A]">
                    <span>Remaining Balance</span>
                    <span>{formatINR(summary.outstanding)}</span>
                  </div>
                </div>
              </div>

              {summary.payments.length > 0 && (
                <div className="mt-6">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-2">Transaction Ledger</h4>
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 font-black uppercase text-[9px] text-slate-500">Date & Time</th>
                          <th className="py-2 px-3 font-black uppercase text-[9px] text-slate-500">Reference</th>
                          <th className="py-2 px-3 font-black uppercase text-[9px] text-slate-500">Method</th>
                          <th className="py-2 px-3 font-black uppercase text-[9px] text-slate-500">Status</th>
                          <th className="py-2 px-3 font-black uppercase text-[9px] text-slate-500 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {summary.payments.map(tx => (
                          <tr key={tx.id}>
                            <td className="py-2 px-3 whitespace-nowrap">{formatSchoolDateTime(tx.paidAt)}</td>
                            <td className="py-2 px-3 font-mono text-[11px]">{tx.transactionRef || tx.id}</td>
                            <td className="py-2 px-3">{tx.method}</td>
                            <td className="py-2 px-3 font-bold">{tx.status}</td>
                            <td className="py-2 px-3 text-right font-black">{formatINR(tx.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="mt-10 pt-5 border-t border-gray-200 flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6">
                <div className="text-xs text-gray-500 font-medium">
                  <p>Thank you for your trust in Junior Odyssey International School.</p>
                  <p className="mt-1">Contact: admin@joischools.com | +91 9940455580</p>
                </div>
                <div className="text-center flex flex-col items-center">
                  {adminSignature || (isAdmin ? currentUser?.signature : null) ? (
                    <img src={adminSignature || currentUser?.signature} alt="Authorized Signature" className="h-12 object-contain mb-2 mix-blend-multiply" />
                  ) : (
                    <div className="text-xl italic text-[#003B7A] mb-2 font-serif opacity-80">Authorized</div>
                  )}
                  <div className="w-40 h-[1.5px] bg-gray-400 mx-auto" />
                  <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mt-1.5">Authorized Signatory</p>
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

  const renderCheckoutModal = () => {
    if (!checkoutInvoice) return null;
    const summary = computeInvoiceSummary(checkoutInvoice, todayStr);
    const parsedAmt = Number(checkoutAmount || 0);
    const afterBalance = Math.max(0, summary.outstanding - (Number.isFinite(parsedAmt) ? parsedAmt : 0));

    return (
      <div role="dialog" aria-modal="true" className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
        <form onSubmit={submitPayment} className="bg-white rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl space-y-5">
          <div className="flex justify-between items-start gap-2">
            <div className="min-w-0">
              <h3 className="text-xl font-black text-slate-900">{isParent ? 'Pay School Fee' : 'Collect Payment'}</h3>
              <p className="text-xs font-medium text-slate-500 truncate">{checkoutInvoice.studentName} • {checkoutInvoice.type}</p>
              <p className="text-[10px] font-mono text-slate-400 mt-0.5">{checkoutInvoice.id}</p>
            </div>
            <button type="button" onClick={() => setCheckoutInvoice(null)} aria-label="Close payment dialog" className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-500 font-semibold">
              <span>Net Billed</span>
              <span>{formatINR(summary.netBilled)}</span>
            </div>
            {summary.netPaid > 0 && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>Already Paid</span>
                <span>{formatINR(summary.netPaid)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-900 font-black pt-1.5 border-t border-slate-200">
              <span>Remaining Balance</span>
              <span>{formatINR(summary.outstanding)}</span>
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label htmlFor="pay-amount-input" className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                Payment Amount (₹) — partial allowed
              </label>
              <button
                type="button"
                onClick={() => setCheckoutAmount(String(summary.outstanding))}
                className="text-[10px] font-black text-blue-600 hover:underline"
              >
                Pay Full
              </button>
            </div>
            <input
              id="pay-amount-input"
              type="number"
              min={1}
              max={summary.outstanding}
              step="0.01"
              required
              value={checkoutAmount}
              onChange={e => setCheckoutAmount(e.target.value)}
              className="w-full px-4 py-3 rounded-2xl border border-slate-200 bg-slate-50 text-lg font-black text-slate-900 outline-none focus:border-blue-500 focus:bg-white"
            />
            <p className="text-[11px] font-semibold text-slate-500 mt-1">
              Balance after this payment: <span className="font-black text-slate-800">{formatINR(afterBalance)}</span>
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Payment Method</p>
            <div className="grid grid-cols-3 gap-2">
              {(isParent
                ? ([
                    { id: 'UPI', icon: Smartphone, label: 'UPI' },
                    { id: 'Card', icon: CreditCard, label: 'Card' },
                    { id: 'NetBanking', icon: Landmark, label: 'Bank' }
                  ] as const)
                : ([
                    { id: 'Cash', icon: Banknote, label: 'Cash' },
                    { id: 'Online', icon: Smartphone, label: 'Online' },
                    { id: 'Cheque', icon: Receipt, label: 'Cheque' }
                  ] as const)
              ).map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCheckoutMethod(m.id)}
                  className={`min-h-[56px] p-2.5 rounded-xl border-2 flex flex-col items-center justify-center gap-1 text-xs font-bold transition-all ${
                    checkoutMethod === m.id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-100 text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <m.icon className="w-4 h-4" />
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <input
            type="text"
            placeholder="Optional note / cheque no. / reference..."
            value={checkoutNotes}
            onChange={e => setCheckoutNotes(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold outline-none focus:border-blue-500"
          />

          <button
            type="submit"
            disabled={submittingPayment || !Number.isFinite(parsedAmt) || parsedAmt <= 0 || toPaise(parsedAmt) > summary.outstandingPaise}
            className="w-full min-h-[48px] bg-blue-600 hover:bg-blue-700 text-white py-3.5 rounded-2xl font-black uppercase tracking-widest text-xs flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {submittingPayment ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {submittingPayment ? 'Processing…' : `Confirm & Pay ${formatINR(parsedAmt)}`}
          </button>
          <p className="text-[10px] text-center font-medium text-slate-400">
            Protected by idempotency key to prevent duplicate charges.
          </p>
        </form>
      </div>
    );
  };

  /* ─── Initial Loading Skeleton (NEVER shows ₹0 or "All paid" prematurely!) ─── */
  if (!hasLoaded && !loadError) {
    return <FeesSkeleton />;
  }

  /* ─── PARENT VIEW ───────────────────────────────────────────────────────── */
  if (isParent) {
    const linkedChildren = getLinkedChildrenForParent(currentUser, students);
    const activeChild = linkedChildren.find(c => c.id === selectedChildId) || linkedChildren[0] || null;
    const childInvoices = activeChild
      ? filterInvoicesForStudent(invoices, activeChild.id).sort((a, b) => {
          const sa = computeInvoiceSummary(a, todayStr);
          const sb = computeInvoiceSummary(b, todayStr);
          if (sa.outstandingPaise > 0 && sb.outstandingPaise === 0) return -1;
          if (sa.outstandingPaise === 0 && sb.outstandingPaise > 0) return 1;
          return new Date(b.paidAt || b.dueDate || 0).getTime() - new Date(a.paidAt || a.dueDate || 0).getTime();
        })
      : [];

    const rollup = computeFinanceRollup(childInvoices, todayStr);
    const paidHistory = childInvoices.filter(i => computeInvoiceSummary(i, todayStr).netPaidPaise > 0);

    return (
      <>
        <div id="parent-fees-view" className="p-4 md:p-8 max-w-6xl mx-auto space-y-5 overflow-y-auto no-scrollbar pb-24">
          <DataStateBanner
            isOffline={!isOnline}
            isRefreshing={isRefreshing}
            error={loadError}
            lastUpdated={lastUpdated}
            onRetry={() => loadData({ force: true })}
          />

          <ChildSwitcher
            childrenList={linkedChildren}
            selectedChildId={activeChild?.id || null}
            onSelect={(id) => onSelectChild?.(id)}
          />

          <div className="bg-white p-5 md:p-8 rounded-2xl flex flex-col lg:flex-row justify-between items-start lg:items-end gap-5" style={{ border: '1.5px solid #F0F4F8', boxShadow: '0 2px 12px rgba(0,0,0,0.04)' }}>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: '#EEF8FE' }}>
                  <Wallet className="w-4.5 h-4.5" style={{ color: '#3BB5F0' }} />
                </div>
                <h2 className="text-2xl md:text-3xl font-black tracking-tight" style={{ color: '#1A2340' }}>Fee Wallet</h2>
              </div>
              <p className="text-xs font-bold text-slate-400 mt-1 truncate">
                {activeChild ? `${activeChild.name} • ${activeChild.program} • ID: ${activeChild.id}` : 'No linked student profile'}
              </p>
              {rollup.nextDueDate && rollup.outstandingPaise > 0 && (
                <p className="text-xs font-bold text-rose-600 mt-1">
                  Next due date: {formatSchoolDate(rollup.nextDueDate)}
                </p>
              )}
            </div>

            {hasLoaded && !loadError && (
              <div className="flex flex-wrap items-end gap-5 md:gap-8">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest mb-1" style={{ color: '#9AA5B4' }}>Total Paid</p>
                  <p className="text-2xl md:text-3xl font-black tracking-tight text-emerald-600">{formatINR(rollup.totalPaid)}</p>
                </div>
                {rollup.overdueBalance > 0 && (
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest mb-1 text-rose-500">Overdue</p>
                    <p className="text-2xl md:text-3xl font-black tracking-tight text-rose-600">{formatINR(rollup.overdueBalance)}</p>
                  </div>
                )}
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest mb-1" style={{ color: '#9AA5B4' }}>Outstanding Balance</p>
                  <h3 className="text-3xl md:text-4xl font-black tracking-tight" style={{ color: rollup.outstandingPaise > 0 ? '#FF4B8B' : '#4BC83A' }}>
                    {formatINR(rollup.outstanding)}
                  </h3>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2 p-1 rounded-2xl bg-slate-100 w-fit">
              <button
                type="button"
                onClick={() => setParentTab('invoices')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                  parentTab === 'invoices' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                }`}
              >
                All Invoices ({childInvoices.length})
              </button>
              <button
                type="button"
                onClick={() => setParentTab('history')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                  parentTab === 'history' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500'
                }`}
              >
                <History className="w-3.5 h-3.5" /> Payment History ({paidHistory.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => loadData({ force: true, silent: true })}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>

          {!activeChild ? (
            <div className="bg-white rounded-3xl p-12 text-center border border-slate-200">
              <AlertTriangle className="w-10 h-10 mx-auto mb-3 text-amber-500" />
              <h3 className="text-lg font-black text-slate-900">No linked student found</h3>
              <p className="text-xs font-medium text-slate-500 mt-1">Please contact the school office to link your child to this account.</p>
            </div>
          ) : parentTab === 'history' ? (
            paidHistory.length === 0 ? (
              <div className="bg-white rounded-3xl p-12 text-center border border-slate-100">
                <History className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <h3 className="text-lg font-black text-slate-900">No Completed Payments Yet</h3>
                <p className="text-xs font-medium text-slate-400 mt-1">Completed fee payments and downloadable PDF receipts will appear here.</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                <div className="divide-y divide-slate-100">
                  {paidHistory.map(inv => {
                    const summary = computeInvoiceSummary(inv, todayStr);
                    return (
                      <div key={inv.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-black text-slate-900 truncate">{inv.type}</p>
                            <InvoiceStatusBadge status={summary.status} daysOverdue={summary.daysOverdue} />
                          </div>
                          <p className="text-[11px] font-mono text-slate-400 mt-1">
                            {inv.id} • {summary.lastPaymentAt ? formatSchoolDateTime(summary.lastPaymentAt) : formatSchoolDate(inv.dueDate)}
                            {inv.paymentMethod ? ` • ${inv.paymentMethod}` : ''}
                          </p>
                          {summary.lastTransactionRef && (
                            <p className="text-[11px] font-mono text-emerald-700 mt-0.5">Ref: {summary.lastTransactionRef}</p>
                          )}
                        </div>
                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="text-left sm:text-right">
                            <p className="text-base font-black text-emerald-700">{formatINR(summary.totalPaid)} paid</p>
                            {summary.outstanding > 0 && (
                              <p className="text-[11px] font-bold text-rose-600">{formatINR(summary.outstanding)} due</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => setSelectedInvoice(inv)} className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-black text-slate-700">
                              View
                            </button>
                            <button type="button" onClick={() => handleDownloadPdf(inv)} className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1">
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          ) : childInvoices.length === 0 ? (
            <div className="bg-white rounded-3xl p-12 text-center border border-slate-100">
              <FileText className="w-12 h-12 mx-auto mb-3 text-slate-300" />
              <h3 className="text-lg font-black text-slate-900">No Fee Invoices Found</h3>
              <p className="text-xs font-medium text-slate-400 mt-1">No invoices have been issued for {activeChild.name} yet.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {childInvoices.map(inv => {
                const summary = computeInvoiceSummary(inv, todayStr);
                const isPaid = summary.status === 'Paid';
                const accent = isPaid ? '#4BC83A' : summary.status === 'Overdue' ? '#E11D48' : summary.status === 'Partially Paid' ? '#D97706' : '#FF4B8B';
                return (
                  <div
                    key={inv.id}
                    className="bg-white rounded-3xl p-5 md:p-7 relative overflow-hidden transition-all"
                    style={{ border: `1.5px solid ${accent}45`, boxShadow: `0 4px 18px ${accent}14` }}
                  >
                    <span className="absolute inset-x-0 top-0 h-1.5" style={{ background: accent }} />
                    <div className="flex justify-between items-start gap-3 mb-4 pt-1">
                      <div className="min-w-0">
                        <InvoiceStatusBadge status={summary.status} daysOverdue={summary.daysOverdue} />
                        <h3 className="text-lg font-black mt-2 tracking-tight text-slate-900 break-words">{inv.type}</h3>
                        <p className="text-[10px] font-mono font-bold text-slate-400">{inv.id} • {summary.academicYear} • {summary.term}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                          {isPaid ? 'Paid On' : 'Due Date'}
                        </p>
                        <p className="font-bold text-xs text-slate-800 mt-0.5">
                          {isPaid && summary.lastPaymentAt ? formatSchoolDate(summary.lastPaymentAt) : formatSchoolDate(inv.dueDate)}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs mb-5 bg-slate-50 rounded-2xl p-3.5 border border-slate-100">
                      <div className="flex justify-between font-semibold text-slate-500">
                        <span>Total Billed</span>
                        <span className="text-slate-800">{formatINR(summary.totalBilled)}</span>
                      </div>
                      {summary.discount > 0 && (
                        <div className="flex justify-between font-semibold text-emerald-700">
                          <span>Discount</span>
                          <span>- {formatINR(summary.discount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-semibold text-emerald-700">
                        <span>Paid</span>
                        <span>{formatINR(summary.netPaid)}</span>
                      </div>
                      <div className="flex justify-between font-black text-slate-900 pt-1 border-t border-slate-200">
                        <span>Outstanding</span>
                        <span className={summary.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'}>{formatINR(summary.outstanding)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(inv)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-black bg-slate-100 hover:bg-slate-200 text-slate-700 inline-flex items-center gap-1.5"
                        >
                          <Receipt className="w-4 h-4" /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(inv)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1.5"
                        >
                          <Download className="w-4 h-4" /> PDF
                        </button>
                      </div>
                      {summary.outstandingPaise > 0 && (
                        <button
                          type="button"
                          onClick={() => openCheckoutModal(inv, 'UPI')}
                          className="min-h-[44px] px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider text-white bg-blue-600 hover:bg-blue-700 active:scale-95 transition-all flex items-center gap-2"
                        >
                          <CreditCard className="w-4 h-4" /> Pay Now
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {renderCheckoutModal()}
        {renderReceiptModal()}
      </>
    );
  }

  /* ─── ADMIN / FOUNDER VIEW ──────────────────────────────────────────────── */
  const filteredInvoicesForYear = invoices.filter(inv => {
    const matchYear = academicYearFilter === 'All' || deriveInvoiceAcademicYear(inv) === academicYearFilter;
    const matchTerm = termFilter === 'All' || deriveInvoiceTerm(inv) === termFilter;
    return matchYear && matchTerm;
  });

  const stats = computeFinanceRollup(filteredInvoicesForYear, todayStr);

  const filteredStudents = students.filter(s => {
    const q = searchTerm.toLowerCase();
    const matchesSearch = !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q);
    const matchesProgram = activeProgram === 'All' || s.program === activeProgram;
    return matchesSearch && matchesProgram;
  });

  const filteredPaymentHistory = filteredInvoicesForYear
    .filter(inv => {
      const stu = studentMap[inv.studentId];
      const summary = computeInvoiceSummary(inv, todayStr);
      const q = searchTerm.trim().toLowerCase();
      const matchesProgram = activeProgram === 'All' || stu?.program === activeProgram;
      const matchesSearch =
        !q ||
        inv.studentName?.toLowerCase().includes(q) ||
        inv.id?.toLowerCase().includes(q) ||
        inv.studentId?.toLowerCase().includes(q) ||
        inv.type?.toLowerCase().includes(q);
      const matchesStatus = historyStatusFilter === 'All' || summary.status === historyStatusFilter;
      const matchesMethod = historyMethodFilter === 'All' || inv.paymentMethod === historyMethodFilter;
      return matchesProgram && matchesSearch && matchesStatus && matchesMethod;
    })
    .sort((a, b) => new Date(b.paidAt || b.dueDate || 0).getTime() - new Date(a.paidAt || a.dueDate || 0).getTime() || b.id.localeCompare(a.id));

  const exportHistoryCsv = () => {
    const headers = ['Invoice ID', 'Student ID', 'Student Name', 'Program', 'Academic Year', 'Term', 'Description', 'Billed (INR)', 'Discount (INR)', 'Paid (INR)', 'Refunded (INR)', 'Balance (INR)', 'Status', 'Days Overdue', 'Method', 'Paid At', 'Due Date', 'Txn Ref'];
    const rows = filteredPaymentHistory.map(inv => {
      const s = computeInvoiceSummary(inv, todayStr);
      return [
        inv.id, inv.studentId, inv.studentName, studentMap[inv.studentId]?.program || '',
        s.academicYear, s.term, inv.type, s.totalBilled, s.discount, s.totalPaid, s.refunded,
        s.outstanding, s.status, s.daysOverdue, inv.paymentMethod || '',
        s.lastPaymentAt ? formatSchoolDateTime(s.lastPaymentAt) : '',
        formatSchoolDate(inv.dueDate), s.lastTransactionRef || ''
      ];
    });
    const csv = [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `JOIS_Finance_Report_${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast?.('Report Exported', 'success', `${filteredPaymentHistory.length} rows saved as CSV.`);
  };

  return (
    <div id="admin-fees-view" className="w-full min-h-full pb-20" style={{ background: '#F8FAFC' }}>
      <div className="bg-white px-4 md:px-8 py-5" style={{ borderBottom: '1.5px solid #F0F4F8' }}>
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: '#F0FBF0', border: '1.5px solid #A8E8A2' }}>
              <Banknote className="w-6 h-6" style={{ color: '#4BC83A' }} />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight" style={{ color: '#1A2340' }}>Payments & Fees</h2>
              <p className="text-[10px] font-black uppercase tracking-widest mt-0.5" style={{ color: '#9AA5B4' }}>Authoritative billing, partial payments & reconciliation</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowReconciliation(true)}
              className={`min-h-[44px] px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 border transition-all ${
                reconciliation.issueCount > 0
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" /> Reconcile ({reconciliation.issueCount})
            </button>
            <button
              type="button"
              onClick={() => openCustomPaymentForStudent()}
              className="min-h-[44px] px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 text-white bg-pink-500 hover:bg-pink-600"
            >
              <Plus className="w-4 h-4" /> Custom Bill
            </button>
            <button
              type="button"
              onClick={() => setShowConfigModal(true)}
              className="min-h-[44px] px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 text-white bg-slate-900 hover:bg-black"
            >
              <Settings className="w-4 h-4" /> Fee Plan
            </button>
            <button
              type="button"
              onClick={() => loadData({ force: true })}
              className="min-h-[44px] px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
            >
              {syncing ? <Loader2 className="w-4 h-4 animate-spin text-sky-500" /> : <RefreshCw className="w-4 h-4" />}
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 py-5 space-y-5">
        <DataStateBanner
          isOffline={!isOnline}
          isRefreshing={isRefreshing}
          error={loadError}
          lastUpdated={lastUpdated}
          onRetry={() => loadData({ force: true })}
        />

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          <SummaryStat icon={CheckCircle} label="Total Collected" value={stats.totalPaid} sub={`${stats.paidCount} paid`} accentColor="#4BC83A" lightColor="#F0FBF0" />
          <SummaryStat icon={TrendingUp} label="Outstanding Balance" value={stats.outstanding} sub={`${stats.openCount} open`} accentColor="#FF8C1A" lightColor="#FFF4EA" />
          <SummaryStat icon={AlertCircle} label="Overdue Balance" value={stats.overdueBalance} sub={`${stats.overdueCount} overdue`} accentColor="#E11D48" lightColor="#FFF1F2" />
          <SummaryStat icon={Target} label="Total Billed (Net)" value={stats.totalNetBilled} sub={stats.totalDiscount > 0 ? `Disc: ${formatINR(stats.totalDiscount)}` : `${stats.invoiceCount} invoices`} accentColor="#3BB5F0" lightColor="#EEF8FE" />
        </div>

        <div className="flex flex-col xl:flex-row gap-3 xl:items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-2xl bg-slate-200/70">
              <button
                type="button"
                onClick={() => setAdminTab('billing')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider ${adminTab === 'billing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
              >
                Student Billing
              </button>
              <button
                type="button"
                onClick={() => setAdminTab('history')}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 ${adminTab === 'history' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
              >
                <History className="w-3.5 h-3.5" /> Ledger ({filteredInvoicesForYear.length})
              </button>
            </div>
            <select
              aria-label="Filter by academic year"
              value={academicYearFilter}
              onChange={e => setAcademicYearFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
            >
              {academicYears.map(yr => <option key={yr} value={yr}>{yr === 'All' ? 'All Years' : `AY ${yr}`}</option>)}
            </select>
            <select
              aria-label="Filter by term"
              value={termFilter}
              onChange={e => setTermFilter(e.target.value)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
            >
              {['All', 'Term 1', 'Term 2', 'Term 3', 'General'].map(t => <option key={t} value={t}>{t === 'All' ? 'All Terms' : t}</option>)}
            </select>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <select
              aria-label="Filter by program"
              value={activeProgram}
              onChange={e => setActiveProgram(e.target.value as any)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700"
            >
              <option value="All">All Classes</option>
              {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search student or invoice..."
                className="w-full min-h-[40px] pl-9 pr-4 py-2 rounded-xl text-xs font-bold outline-none bg-white border border-slate-200"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>
        </div>

        {adminTab === 'history' ? (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-1.5">
                {ALL_STATUS_FILTERS.map(st => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setHistoryStatusFilter(st)}
                    className={`min-h-[34px] px-3 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
                      historyStatusFilter === st ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                <select
                  aria-label="Filter by payment method"
                  value={historyMethodFilter}
                  onChange={e => setHistoryMethodFilter(e.target.value as any)}
                  className="min-h-[34px] px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-black uppercase text-slate-700"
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
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>

            {filteredPaymentHistory.length === 0 ? (
              <div className="p-14 text-center">
                <History className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <p className="text-sm font-black text-slate-700">No Matching Invoices</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Invoice</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Student</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Billed</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Paid</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Balance</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400">Status</th>
                      <th className="px-4 py-3 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPaymentHistory.map(inv => {
                      const s = computeInvoiceSummary(inv, todayStr);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="text-xs font-mono font-bold text-slate-800">{inv.id}</p>
                            <p className="text-[10px] text-slate-400">Due {formatSchoolDate(inv.dueDate)}</p>
                          </td>
                          <td className="px-4 py-3 max-w-[200px]">
                            <p className="text-xs font-black text-slate-900 truncate">{inv.studentName}</p>
                            <p className="text-[10px] text-slate-400 truncate">{inv.studentId} • {inv.type}</p>
                          </td>
                          <td className="px-4 py-3 text-xs font-bold text-slate-700 whitespace-nowrap">{formatINR(s.netBilled)}</td>
                          <td className="px-4 py-3 text-xs font-bold text-emerald-700 whitespace-nowrap">{formatINR(s.netPaid)}</td>
                          <td className="px-4 py-3 text-xs font-black whitespace-nowrap">{formatINR(s.outstanding)}</td>
                          <td className="px-4 py-3"><InvoiceStatusBadge status={s.status} daysOverdue={s.daysOverdue} /></td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button type="button" onClick={() => setSelectedInvoice(inv)} className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-black uppercase">View</button>
                              <button type="button" onClick={() => handleDownloadPdf(inv)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black uppercase">PDF</button>
                              {s.outstandingPaise > 0 && (
                                <button type="button" onClick={() => openCheckoutModal(inv, 'Cash')} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[10px] font-black uppercase">Collect</button>
                              )}
                              {isAdmin && s.netPaidPaise > 0 && (
                                <button type="button" onClick={() => { setRefundTarget(inv); setRefundAmount(String(s.netPaid)); }} className="px-2 py-1.5 rounded-lg bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-black uppercase" title="Refund">
                                  <RotateCcw className="w-3.5 h-3.5" />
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
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {filteredStudents.length === 0 ? (
              <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 text-xs font-bold uppercase text-slate-400">No students found</div>
            ) : filteredStudents.map(s => {
              const stuInvoices = filterInvoicesForStudent(filteredInvoicesForYear, s.id).sort((a, b) => {
                const sa = computeInvoiceSummary(a, todayStr);
                const sb = computeInvoiceSummary(b, todayStr);
                if (sa.outstandingPaise > 0 && sb.outstandingPaise === 0) return -1;
                if (sa.outstandingPaise === 0 && sb.outstandingPaise > 0) return 1;
                return b.id.localeCompare(a.id);
              });
              const stuRollup = computeFinanceRollup(stuInvoices, todayStr);
              const pc = PROGRAM_COLORS[s.program] ?? PROGRAM_COLORS['Little Seeds'];
              return (
                <div key={s.id} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img src={s.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.id}`} alt={s.name} className="w-12 h-12 rounded-2xl object-cover shrink-0 border border-slate-200" />
                      <div className="min-w-0">
                        <p className="text-base font-black text-slate-900 truncate">{s.name}</p>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full" style={{ background: pc.light, color: pc.text, border: `1px solid ${pc.border}` }}>{s.program}</span>
                          <span className="text-[10px] font-mono text-slate-400">{s.id}</span>
                          <span className="text-[10px] font-black text-slate-600">
                            Paid: <span className="text-emerald-700">{formatINR(stuRollup.totalPaid)}</span> • Due: <span className={stuRollup.outstanding > 0 ? 'text-rose-600' : 'text-emerald-700'}>{formatINR(stuRollup.outstanding)}</span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openCustomPaymentForStudent(s)}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Custom
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSelectedComponents(new Set()); setBillDiscount(''); setShowBillModal(s); }}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-pink-500 hover:bg-pink-600 text-white text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Create Bill
                      </button>
                    </div>
                  </div>

                  {stuInvoices.length > 0 ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {stuInvoices.map(inv => {
                        const summary = computeInvoiceSummary(inv, todayStr);
                        return (
                          <div key={inv.id} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-col gap-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-black text-slate-900 truncate">{inv.type}</p>
                                <p className="text-[10px] font-mono text-slate-400">{inv.id} • Due {formatSchoolDate(inv.dueDate)}</p>
                              </div>
                              <InvoiceStatusBadge status={summary.status} daysOverdue={summary.daysOverdue} />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div>
                                <span className="font-bold text-slate-500">Billed </span>
                                <span className="font-black text-slate-900">{formatINR(summary.netBilled)}</span>
                                {summary.outstanding > 0 && (
                                  <span className="ml-2 font-black text-rose-600">Due {formatINR(summary.outstanding)}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button type="button" onClick={() => setSelectedInvoice(inv)} className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-black uppercase">View</button>
                                <button type="button" onClick={() => handleDownloadPdf(inv)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black uppercase">PDF</button>
                                {summary.outstandingPaise > 0 && (
                                  <button type="button" onClick={() => openCheckoutModal(inv, 'Cash')} className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-black uppercase inline-flex items-center gap-1">
                                    <Coins className="w-3 h-3" /> Collect
                                  </button>
                                )}
                                {summary.netPaidPaise === 0 && summary.status !== 'Cancelled' && (
                                  <button type="button" onClick={() => setCancelTarget(inv)} className="px-2 py-1.5 rounded-lg bg-rose-50 text-rose-600 text-[10px] font-black uppercase">Cancel</button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] font-bold text-slate-400">No invoices billed yet for selected filters.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Standard Bill Modal */}
      {showBillModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="p-6 flex justify-between items-start bg-slate-50 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-xl font-black text-slate-900">Create a Bill</h3>
                <p className="text-xs font-bold text-slate-400 truncate mt-0.5">Charging {showBillModal.name} ({showBillModal.id})</p>
              </div>
              <button onClick={() => setShowBillModal(null)} className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center bg-rose-50 text-rose-500"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-6 space-y-3 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3 pb-2">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Term</label>
                  <select value={billTerm} onChange={e => setBillTerm(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold">
                    {['Term 1', 'Term 2', 'Term 3', 'General'].map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">Discount (₹)</label>
                  <input type="number" min={0} placeholder="0" value={billDiscount} onChange={e => setBillDiscount(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold" />
                </div>
              </div>
              {Object.entries(getBreakdownForStudent(showBillModal)).map(([key, val]) => {
                const isBilled = alreadyBilledComponents.has(key);
                const isSelected = selectedComponents.has(key as any);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isBilled}
                    onClick={() => {
                      const next = new Set(selectedComponents);
                      if (next.has(key as any)) next.delete(key as any); else next.add(key as any);
                      setSelectedComponents(next);
                    }}
                    className={`w-full min-h-[48px] flex items-center justify-between px-4 py-3 rounded-2xl border transition-all disabled:opacity-40 ${
                      isSelected ? 'border-sky-400 bg-sky-50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <span className="text-xs font-black uppercase tracking-wider text-slate-800">{key.replace('term', 'Term ')}</span>
                    <span className="text-sm font-black text-slate-900">{formatINR(val as number)}</span>
                  </button>
                );
              })}
            </div>
            <div className="p-6 border-t border-slate-100 flex flex-wrap justify-between items-center gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Net Bill Total</p>
                <p className="text-2xl font-black text-slate-900">
                  {formatINR(Math.max(0, Array.from(selectedComponents).reduce<number>((sum, key) => sum + getBreakdownForStudent(showBillModal!)[key], 0) - Number(billDiscount || 0)))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleGenerateInvoice(showBillModal)}
                disabled={selectedComponents.size === 0 || syncing}
                className="min-h-[44px] px-6 py-3 rounded-2xl font-black text-xs uppercase tracking-widest disabled:opacity-30 flex items-center gap-2 text-white bg-sky-500 hover:bg-sky-600"
              >
                {syncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />} Send Bill
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Bill Modal */}
      {showCustomPaymentModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[210] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="p-5 border-b border-slate-100 flex justify-between items-start bg-slate-50">
              <div>
                <h3 className="text-lg font-black text-slate-900">Custom Fee / Payment</h3>
                <p className="text-[10px] font-bold uppercase text-slate-400">Supports discounts, terms & immediate collection</p>
              </div>
              <button type="button" onClick={() => setShowCustomPaymentModal(false)} className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center bg-rose-50 text-rose-500"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateCustomPayment} className="p-5 space-y-3.5 overflow-y-auto">
              <select required value={customForm.studentId} onChange={e => setCustomForm({ ...customForm, studentId: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold">
                <option value="">Select Student...</option>
                {students.map(s => <option key={s.id} value={s.id}>{s.name} ({s.program} • {s.id})</option>)}
              </select>
              <input required placeholder="Title (e.g. Term 1 Tuition, Bus Fee, Annual Day)" value={customForm.title} onChange={e => setCustomForm({ ...customForm, title: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              <div className="grid grid-cols-2 gap-3">
                <input type="number" min={1} step="0.01" required placeholder="Amount (₹)" value={customForm.amount} onChange={e => setCustomForm({ ...customForm, amount: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-black" />
                <input type="number" min={0} step="0.01" placeholder="Discount (₹)" value={customForm.discountAmount} onChange={e => setCustomForm({ ...customForm, discountAmount: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input type="date" required value={customForm.dueDate} onChange={e => setCustomForm({ ...customForm, dueDate: e.target.value })} className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold" />
                <select value={customForm.term} onChange={e => setCustomForm({ ...customForm, term: e.target.value })} className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold">
                  {['General', 'Term 1', 'Term 2', 'Term 3'].map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <input value={customForm.academicYear} onChange={e => setCustomForm({ ...customForm, academicYear: e.target.value })} placeholder="2026-27" className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold" />
              </div>
              <input placeholder="Notes (optional)" value={customForm.notes} onChange={e => setCustomForm({ ...customForm, notes: e.target.value })} className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium" />
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span className="text-xs font-black text-slate-800">Mark as Paid Immediately</span>
                <input type="checkbox" checked={customForm.markAsPaid} onChange={e => setCustomForm({ ...customForm, markAsPaid: e.target.checked })} className="w-5 h-5 accent-emerald-600" />
              </label>
              {customForm.markAsPaid && (
                <div className="grid grid-cols-3 gap-2">
                  {(['Cash', 'Online', 'Cheque'] as const).map(m => (
                    <button key={m} type="button" onClick={() => setCustomForm({ ...customForm, paymentMethod: m })} className={`py-2 rounded-xl text-xs font-black uppercase border ${customForm.paymentMethod === m ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-200'}`}>{m}</button>
                  ))}
                </div>
              )}
              <button type="submit" disabled={syncing} className="w-full min-h-[48px] py-3 rounded-2xl font-black text-xs uppercase tracking-widest text-white bg-pink-500 hover:bg-pink-600 disabled:opacity-50">
                {syncing ? 'Saving…' : customForm.markAsPaid ? 'Record Payment & Receipt' : 'Send Custom Bill'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Refund Modal */}
      {refundTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[260] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <form onSubmit={handleRefundSubmit} className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-black text-slate-900">Issue Refund</h3>
              <button type="button" onClick={() => setRefundTarget(null)} className="p-2 text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs font-medium text-slate-500">Invoice {refundTarget.id} • {refundTarget.studentName}</p>
            <input type="number" min={1} step="0.01" required value={refundAmount} onChange={e => setRefundAmount(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-black" placeholder="Refund amount (₹)" />
            <input required value={refundReason} onChange={e => setRefundReason(e.target.value)} className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold" placeholder="Reason for refund (required)" />
            <button type="submit" disabled={submittingRefund} className="w-full min-h-[44px] py-3 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-black uppercase tracking-widest disabled:opacity-50">
              {submittingRefund ? 'Processing…' : 'Confirm Refund'}
            </button>
          </form>
        </div>
      )}

      {/* Read-Only Finance Reconciliation Report Modal */}
      {showReconciliation && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[240] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex justify-between items-start">
              <div>
                <h3 className="text-lg font-black text-slate-900">Finance Reconciliation Report</h3>
                <p className="text-[11px] font-medium text-slate-500">Read-only diagnostic • No invoices are reassigned automatically</p>
              </div>
              <button onClick={() => setShowReconciliation(false)} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                  <p className="text-xl font-black text-rose-700">{reconciliation.criticalCount}</p>
                  <p className="text-[10px] font-bold uppercase text-rose-500">Critical</p>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <p className="text-xl font-black text-amber-700">{reconciliation.warningCount}</p>
                  <p className="text-[10px] font-bold uppercase text-amber-500">Warnings</p>
                </div>
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                  <p className="text-xl font-black text-sky-700">{reconciliation.infoCount}</p>
                  <p className="text-[10px] font-bold uppercase text-sky-500">Info</p>
                </div>
              </div>
              {reconciliation.issues.length === 0 ? (
                <div className="p-8 text-center">
                  <CheckCircle className="w-10 h-10 mx-auto mb-2 text-emerald-500" />
                  <p className="text-sm font-black text-slate-800">All invoice mappings and balances reconcile cleanly.</p>
                </div>
              ) : reconciliation.issues.map((iss, idx) => (
                <div key={idx} className={`p-3.5 rounded-2xl border text-xs space-y-1 ${
                  iss.severity === 'critical' ? 'bg-rose-50 border-rose-200' : iss.severity === 'warning' ? 'bg-amber-50 border-amber-200' : 'bg-sky-50 border-sky-200'
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black uppercase text-[10px]">{iss.code}</span>
                    <span className="font-bold uppercase text-[9px] px-2 py-0.5 rounded-full bg-white/70">{iss.severity}</span>
                  </div>
                  <p className="font-bold text-slate-800">{iss.message}</p>
                  <p className="text-slate-600">{iss.suggestedAction}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Fee Plan Config Modal */}
      {showConfigModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-5 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-xl font-black text-slate-900">Setup School Fee Plan</h3>
              <button onClick={() => setShowConfigModal(false)} className="p-2 rounded-xl bg-rose-50 text-rose-500"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select value={configActiveProgram} onChange={e => setConfigActiveProgram(e.target.value as ProgramType)} className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold">
                  {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
                <select value={configActiveOffer} onChange={e => setConfigActiveOffer(e.target.value as OfferType)} className="px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold">
                  {OFFERS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {(Object.keys(INITIAL_BREAKDOWN) as Array<keyof FeeBreakdown>).map(comp => (
                  <div key={comp}>
                    <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">{comp.replace('term', 'Term ')}</label>
                    <input
                      type="number"
                      min={0}
                      value={matrix[configActiveProgram]?.[configActiveOffer]?.[comp] ?? 0}
                      onChange={e => {
                        const val = Math.max(0, Number(e.target.value || 0));
                        setMatrix(prev => ({
                          ...prev,
                          [configActiveProgram]: {
                            ...prev[configActiveProgram],
                            [configActiveOffer]: {
                              ...prev[configActiveProgram][configActiveOffer],
                              [comp]: val
                            }
                          }
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-black"
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="p-5 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  try { localStorage.setItem('JOIS_FEE_MATRIX_V2', JSON.stringify(matrix)); } catch {}
                  showToast?.('Fee Plan Saved', 'success', `${configActiveProgram} (${configActiveOffer}) updated.`);
                  setShowConfigModal(false);
                }}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-widest flex items-center gap-2"
              >
                <Save className="w-4 h-4" /> Save Rates
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel Invoice?"
        description={`Invoice ${cancelTarget?.id} for ${cancelTarget?.studentName} will be marked Cancelled and excluded from outstanding balance.`}
        confirmLabel="Yes, Cancel Invoice"
        busy={syncing}
        onConfirm={handleCancelInvoice}
        onCancel={() => setCancelTarget(null)}
      />

      {renderCheckoutModal()}
      {renderReceiptModal()}
    </div>
  );
};
