/**
 * Authoritative Financial Calculation & Reconciliation Service.
 * Single source of truth shared across Admin Finance, Admin Dashboard,
 * Parent Dashboard, Parent Fee Wallet, and PDF Receipts.
 *
 * All arithmetic is performed in integer paise (1 INR = 100 paise)
 * to eliminate IEEE-754 floating-point drift.
 */

import type { Invoice, InvoicePayment, CanonicalInvoiceStatus, Student } from '../types';
import {
  diffCalendarDays,
  fromPaise,
  getAcademicYearForDate,
  getSchoolDateString,
  toPaise
} from './formatters.ts';

export interface ComputedInvoiceSummary {
  invoiceId: string;
  studentId: string;
  studentName: string;
  academicYear: string;
  term: string;
  totalBilledPaise: number;
  discountPaise: number;
  netBilledPaise: number;
  totalPaidPaise: number;
  refundedPaise: number;
  netPaidPaise: number;
  pendingTxPaise: number;
  outstandingPaise: number;
  // Rupee convenience values (exact to 2 decimals)
  totalBilled: number;
  discount: number;
  netBilled: number;
  totalPaid: number;
  refunded: number;
  netPaid: number;
  pendingTx: number;
  outstanding: number;
  status: CanonicalInvoiceStatus;
  isOverdue: boolean;
  daysOverdue: number;
  payments: InvoicePayment[];
  lastPaymentAt?: string;
  lastTransactionRef?: string;
}

export interface FinanceRollup {
  invoiceCount: number;
  totalBilledPaise: number;
  totalDiscountPaise: number;
  totalNetBilledPaise: number;
  totalPaidPaise: number;
  totalRefundedPaise: number;
  totalPendingTxPaise: number;
  outstandingPaise: number;
  overduePaise: number;
  // Rupee convenience values
  totalBilled: number;
  totalDiscount: number;
  totalNetBilled: number;
  totalPaid: number;
  totalRefunded: number;
  totalPendingTx: number;
  outstanding: number;
  overdueBalance: number;
  // Status counts
  paidCount: number;
  unpaidCount: number;
  partiallyPaidCount: number;
  overdueCount: number;
  processingCount: number;
  failedCount: number;
  refundedCount: number;
  cancelledCount: number;
  openCount: number;
  nextDueDate: string | null;
  nextDueInvoiceId: string | null;
}

export interface ReconciliationIssue {
  code:
    | 'NULL_STUDENT_ID'
    | 'ORPHAN_STUDENT_ID'
    | 'STUDENT_NAME_MISMATCH'
    | 'FEES_STATUS_MISMATCH'
    | 'SHARED_PHONE_DIFFERENT_PARENT_ID'
    | 'INVALID_AMOUNT'
    | 'OVERPAID_INVOICE';
  severity: 'critical' | 'warning' | 'info';
  invoiceId?: string;
  studentId?: string;
  message: string;
  details: Record<string, any>;
  suggestedAction: string;
}

export interface FinanceReconciliationReport {
  generatedAt: string;
  totalStudents: number;
  totalInvoices: number;
  issueCount: number;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  issues: ReconciliationIssue[];
}

export function deriveInvoiceTerm(invoice: Partial<Invoice>): string {
  if (invoice.term && String(invoice.term).trim()) return String(invoice.term).trim();
  const hay = `${invoice.type || ''} ${Object.keys(invoice.breakdown || {}).join(' ')}`.toLowerCase();
  if (hay.includes('term1') || hay.includes('term 1')) return 'Term 1';
  if (hay.includes('term2') || hay.includes('term 2')) return 'Term 2';
  if (hay.includes('term3') || hay.includes('term 3')) return 'Term 3';
  return 'General';
}

export function deriveInvoiceAcademicYear(invoice: Partial<Invoice>): string {
  if (invoice.academicYear && String(invoice.academicYear).trim()) return String(invoice.academicYear).trim();
  return getAcademicYearForDate(invoice.dueDate || invoice.paidAt || new Date());
}

/** Generate a collision-resistant idempotency key for a payment submission attempt. */
export function createIdempotencyKey(invoiceId: string, amountRupees: number): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `PAY-${invoiceId}-${toPaise(amountRupees)}-${rand}`;
}

/**
 * Compute authoritative financial state of a single invoice.
 * Supports legacy invoices (status='Paid' without payments array)
 * AND modern invoices with partial payments, discounts, refunds, failed/processing txs.
 */
export function computeInvoiceSummary(
  invoice: Invoice,
  todayStr: string = getSchoolDateString(new Date())
): ComputedInvoiceSummary {
  const totalBilledPaise = Math.max(0, toPaise(invoice.amount));
  const discountPaise = Math.min(totalBilledPaise, Math.max(0, toPaise(invoice.discountAmount ?? 0)));
  const netBilledPaise = Math.max(0, totalBilledPaise - discountPaise);

  const rawPayments: InvoicePayment[] = Array.isArray(invoice.payments) ? invoice.payments : [];
  const rawStatus = String(invoice.paymentStatus || invoice.status || 'Pending').trim().toLowerCase();

  let succeededPaise = 0;
  let refundedTxPaise = 0;
  let pendingTxPaise = 0;
  let hasFailedTx = false;
  let lastPaymentAt: string | undefined = invoice.paidAt;
  let lastTransactionRef: string | undefined = invoice.transactionRef;

  if (rawPayments.length > 0) {
    for (const tx of rawPayments) {
      const txStatus = String(tx.status || '').toLowerCase();
      const txPaise = Math.max(0, toPaise(tx.amount));
      if (txStatus === 'succeeded' || txStatus === 'paid' || txStatus === 'completed') {
        succeededPaise += txPaise;
        if (!lastPaymentAt || new Date(tx.paidAt || 0) >= new Date(lastPaymentAt || 0)) {
          lastPaymentAt = tx.paidAt || lastPaymentAt;
          lastTransactionRef = tx.transactionRef || lastTransactionRef;
        }
      } else if (txStatus === 'refunded') {
        refundedTxPaise += txPaise;
      } else if (txStatus === 'processing' || txStatus === 'pending') {
        pendingTxPaise += txPaise;
      } else if (txStatus === 'failed') {
        hasFailedTx = true;
      }
    }
  } else {
    // Legacy compatibility: derive paid amount from invoice columns when payments ledger is absent
    const explicitPaidPaise = invoice.paidAmount !== undefined && invoice.paidAmount !== null
      ? Math.max(0, toPaise(invoice.paidAmount))
      : 0;
    if (explicitPaidPaise > 0) {
      succeededPaise = explicitPaidPaise;
    } else if (rawStatus === 'paid') {
      succeededPaise = netBilledPaise;
    }
  }

  const explicitRefundPaise = Math.max(0, toPaise(invoice.refundedAmount ?? 0));
  const refundedPaise = Math.max(refundedTxPaise, explicitRefundPaise);
  const netPaidPaise = Math.max(0, succeededPaise - refundedPaise);

  let status: CanonicalInvoiceStatus;
  let outstandingPaise = Math.max(0, netBilledPaise - netPaidPaise);
  let daysOverdue = 0;
  let isOverdue = false;

  const dueDateStr = getSchoolDateString(invoice.dueDate || '');
  const pastDue = Boolean(dueDateStr && todayStr && diffCalendarDays(dueDateStr, todayStr) > 0);
  const overdueDelta = dueDateStr && todayStr ? Math.max(0, diffCalendarDays(dueDateStr, todayStr)) : 0;

  if (rawStatus === 'cancelled') {
    status = 'Cancelled';
    outstandingPaise = 0;
  } else if (rawStatus === 'refunded' || (refundedPaise > 0 && refundedPaise >= succeededPaise && succeededPaise > 0)) {
    status = 'Refunded';
    outstandingPaise = 0;
  } else if (netBilledPaise > 0 && netPaidPaise >= netBilledPaise) {
    status = 'Paid';
    outstandingPaise = 0;
  } else if (pendingTxPaise > 0 && rawStatus === 'processing') {
    status = 'Processing';
    if (pastDue) {
      isOverdue = true;
      daysOverdue = overdueDelta;
    }
  } else if (netPaidPaise > 0 && netPaidPaise < netBilledPaise) {
    status = pastDue ? 'Overdue' : 'Partially Paid';
    if (pastDue) {
      isOverdue = true;
      daysOverdue = overdueDelta;
    }
  } else if (rawStatus === 'failed' || (hasFailedTx && netPaidPaise === 0)) {
    status = 'Failed';
    if (pastDue) {
      isOverdue = true;
      daysOverdue = overdueDelta;
    }
  } else if (rawStatus === 'processing' || pendingTxPaise > 0) {
    status = 'Processing';
    if (pastDue) {
      isOverdue = true;
      daysOverdue = overdueDelta;
    }
  } else if (pastDue || rawStatus === 'overdue') {
    status = 'Overdue';
    isOverdue = true;
    daysOverdue = overdueDelta;
  } else if (netBilledPaise === 0 && totalBilledPaise > 0 && discountPaise >= totalBilledPaise) {
    // 100% discounted invoice
    status = 'Paid';
    outstandingPaise = 0;
  } else {
    status = 'Unpaid';
  }

  return {
    invoiceId: invoice.id,
    studentId: invoice.studentId,
    studentName: invoice.studentName,
    academicYear: deriveInvoiceAcademicYear(invoice),
    term: deriveInvoiceTerm(invoice),
    totalBilledPaise,
    discountPaise,
    netBilledPaise,
    totalPaidPaise: succeededPaise,
    refundedPaise,
    netPaidPaise,
    pendingTxPaise,
    outstandingPaise,
    totalBilled: fromPaise(totalBilledPaise),
    discount: fromPaise(discountPaise),
    netBilled: fromPaise(netBilledPaise),
    totalPaid: fromPaise(succeededPaise),
    refunded: fromPaise(refundedPaise),
    netPaid: fromPaise(netPaidPaise),
    pendingTx: fromPaise(pendingTxPaise),
    outstanding: fromPaise(outstandingPaise),
    status,
    isOverdue,
    daysOverdue,
    payments: rawPayments,
    lastPaymentAt,
    lastTransactionRef
  };
}

/**
 * Roll up multiple invoices into one consistent dashboard/wallet summary.
 */
export function computeFinanceRollup(
  invoices: Invoice[],
  todayStr: string = getSchoolDateString(new Date())
): FinanceRollup {
  const summaries = (invoices || []).map(inv => computeInvoiceSummary(inv, todayStr));

  let totalBilledPaise = 0;
  let totalDiscountPaise = 0;
  let totalNetBilledPaise = 0;
  let totalPaidPaise = 0;
  let totalRefundedPaise = 0;
  let totalPendingTxPaise = 0;
  let outstandingPaise = 0;
  let overduePaise = 0;

  let paidCount = 0;
  let unpaidCount = 0;
  let partiallyPaidCount = 0;
  let overdueCount = 0;
  let processingCount = 0;
  let failedCount = 0;
  let refundedCount = 0;
  let cancelledCount = 0;

  let nextDueDate: string | null = null;
  let nextDueInvoiceId: string | null = null;

  for (let i = 0; i < summaries.length; i++) {
    const s = summaries[i];
    const inv = invoices[i];

    if (s.status !== 'Cancelled') {
      totalBilledPaise += s.totalBilledPaise;
      totalDiscountPaise += s.discountPaise;
      totalNetBilledPaise += s.netBilledPaise;
      totalPaidPaise += s.netPaidPaise;
      totalRefundedPaise += s.refundedPaise;
      totalPendingTxPaise += s.pendingTxPaise;
      outstandingPaise += s.outstandingPaise;
    }

    if (s.isOverdue && s.outstandingPaise > 0) {
      overduePaise += s.outstandingPaise;
    }

    switch (s.status) {
      case 'Paid': paidCount++; break;
      case 'Unpaid': unpaidCount++; break;
      case 'Partially Paid': partiallyPaidCount++; break;
      case 'Overdue': overdueCount++; break;
      case 'Processing': processingCount++; break;
      case 'Failed': failedCount++; break;
      case 'Refunded': refundedCount++; break;
      case 'Cancelled': cancelledCount++; break;
    }

    if (s.outstandingPaise > 0 && inv.dueDate) {
      const dd = getSchoolDateString(inv.dueDate);
      if (dd && (!nextDueDate || dd < nextDueDate)) {
        nextDueDate = dd;
        nextDueInvoiceId = s.invoiceId;
      }
    }
  }

  return {
    invoiceCount: summaries.length,
    totalBilledPaise,
    totalDiscountPaise,
    totalNetBilledPaise,
    totalPaidPaise,
    totalRefundedPaise,
    totalPendingTxPaise,
    outstandingPaise,
    overduePaise,
    totalBilled: fromPaise(totalBilledPaise),
    totalDiscount: fromPaise(totalDiscountPaise),
    totalNetBilled: fromPaise(totalNetBilledPaise),
    totalPaid: fromPaise(totalPaidPaise),
    totalRefunded: fromPaise(totalRefundedPaise),
    totalPendingTx: fromPaise(totalPendingTxPaise),
    outstanding: fromPaise(outstandingPaise),
    overdueBalance: fromPaise(overduePaise),
    paidCount,
    unpaidCount,
    partiallyPaidCount,
    overdueCount,
    processingCount,
    failedCount,
    refundedCount,
    cancelledCount,
    openCount: unpaidCount + partiallyPaidCount + overdueCount + processingCount + failedCount,
    nextDueDate,
    nextDueInvoiceId
  };
}

/**
 * Filter invoices for a specific student (exact studentId ownership check).
 */
export function filterInvoicesForStudent(invoices: Invoice[], studentId: string | null | undefined): Invoice[] {
  if (!studentId) return [];
  return (invoices || []).filter(inv => inv && inv.studentId === studentId);
}

/**
 * Resolve all students linked to a Parent account (matches id, parentId, or parentPhone).
 */
export function getLinkedChildrenForParent(currentUser: any, studentsList: Student[]): Student[] {
  if (!Array.isArray(studentsList) || studentsList.length === 0) return [];
  if (!currentUser) return [];

  const userId = currentUser.id ? String(currentUser.id).trim() : '';
  const parentId = currentUser.parentId ? String(currentUser.parentId).trim() : '';
  const phone = String(currentUser.parentPhone || currentUser.phone || '').replace(/\D/g, '');

  const matched = studentsList.filter(s => {
    if (!s) return false;
    if (userId && (s.id === userId || s.parentId === userId)) return true;
    if (parentId && s.parentId === parentId) return true;
    const stuPhone = String(s.parentPhone || '').replace(/\D/g, '');
    if (phone && stuPhone && phone === stuPhone) return true;
    return false;
  });

  // Deduplicate by student id while keeping stable order
  const seen = new Set<string>();
  return matched.filter(s => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

/** Derive the canonical student feesStatus from their actual invoices. */
export function deriveStudentFeesStatus(
  studentInvoices: Invoice[],
  todayStr: string = getSchoolDateString(new Date())
): 'Paid' | 'Pending' | 'Overdue' {
  const rollup = computeFinanceRollup(studentInvoices, todayStr);
  if (rollup.overdueCount > 0 && rollup.overduePaise > 0) return 'Overdue';
  if (rollup.outstandingPaise > 0) return 'Pending';
  return 'Paid';
}

/**
 * Read-only Finance Reconciliation Report.
 * NEVER mutates or reassigns invoices automatically.
 */
export function buildFinanceReconciliationReport(
  students: Student[],
  invoices: Invoice[],
  todayStr: string = getSchoolDateString(new Date())
): FinanceReconciliationReport {
  const issues: ReconciliationIssue[] = [];
  const studentMap = new Map<string, Student>((students || []).map(s => [s.id, s]));

  // 1. Check each invoice for ownership, validity, and overpayment
  for (const inv of invoices || []) {
    const summary = computeInvoiceSummary(inv, todayStr);

    if (!inv.studentId) {
      issues.push({
        code: 'NULL_STUDENT_ID',
        severity: 'critical',
        invoiceId: inv.id,
        message: `Invoice ${inv.id} (${inv.studentName}) has no linked student_id.`,
        details: { studentName: inv.studentName, amount: summary.totalBilled, status: summary.status },
        suggestedAction: 'Review enrollment record and link to the verified student ID manually.'
      });
    } else if (!studentMap.has(inv.studentId)) {
      issues.push({
        code: 'ORPHAN_STUDENT_ID',
        severity: 'critical',
        invoiceId: inv.id,
        studentId: inv.studentId,
        message: `Invoice ${inv.id} references student ID "${inv.studentId}" which does not exist in students table.`,
        details: { studentName: inv.studentName, amount: summary.totalBilled, status: summary.status },
        suggestedAction: 'Verify if the student record was archived/deleted or re-IDed before reassigning.'
      });
    } else {
      const stu = studentMap.get(inv.studentId)!;
      if (stu.name && inv.studentName && stu.name.trim().toLowerCase() !== inv.studentName.trim().toLowerCase()) {
        issues.push({
          code: 'STUDENT_NAME_MISMATCH',
          severity: 'warning',
          invoiceId: inv.id,
          studentId: inv.studentId,
          message: `Invoice ${inv.id} displays "${inv.studentName}" but student ${inv.studentId} is named "${stu.name}".`,
          details: { invoiceName: inv.studentName, studentName: stu.name, amount: summary.totalBilled },
          suggestedAction: 'Confirm ownership before updating the invoice snapshot name.'
        });
      }
    }

    if (summary.totalBilledPaise <= 0) {
      issues.push({
        code: 'INVALID_AMOUNT',
        severity: 'warning',
        invoiceId: inv.id,
        studentId: inv.studentId,
        message: `Invoice ${inv.id} has a non-positive billed amount (${summary.totalBilled}).`,
        details: { amount: summary.totalBilled },
        suggestedAction: 'Verify invoice line items or mark as Cancelled.'
      });
    }

    if (summary.netPaidPaise > summary.netBilledPaise && summary.netBilledPaise > 0) {
      issues.push({
        code: 'OVERPAID_INVOICE',
        severity: 'critical',
        invoiceId: inv.id,
        studentId: inv.studentId,
        message: `Invoice ${inv.id} has net paid ₹${summary.netPaid} exceeding net billed ₹${summary.netBilled}.`,
        details: { netBilled: summary.netBilled, netPaid: summary.netPaid },
        suggestedAction: 'Issue refund or credit note for the excess amount.'
      });
    }
  }

  // 2. Check cached students.feesStatus vs computed status from invoices
  for (const stu of students || []) {
    const stuInvoices = filterInvoicesForStudent(invoices || [], stu.id);
    if (stuInvoices.length === 0) continue;
    const expected = deriveStudentFeesStatus(stuInvoices, todayStr);
    if (stu.feesStatus !== expected) {
      issues.push({
        code: 'FEES_STATUS_MISMATCH',
        severity: 'warning',
        studentId: stu.id,
        message: `Student ${stu.name} (${stu.id}) has cached fees_status="${stu.feesStatus}" but invoices compute "${expected}".`,
        details: { cached: stu.feesStatus, computed: expected, invoiceCount: stuInvoices.length },
        suggestedAction: 'Sync student fees_status from authoritative invoice calculations.'
      });
    }
  }

  // 3. Detect siblings sharing a parent_phone with different parent_id values
  const phoneGroups = new Map<string, Student[]>();
  for (const stu of students || []) {
    const digits = String(stu.parentPhone || '').replace(/\D/g, '');
    if (!digits || digits.length < 7) continue;
    if (!phoneGroups.has(digits)) phoneGroups.set(digits, []);
    phoneGroups.get(digits)!.push(stu);
  }
  for (const [phone, group] of phoneGroups.entries()) {
    if (group.length < 2) continue;
    const parentIds = new Set(group.map(s => s.parentId || ''));
    if (parentIds.size > 1) {
      issues.push({
        code: 'SHARED_PHONE_DIFFERENT_PARENT_ID',
        severity: 'info',
        message: `${group.length} students share parent phone ending in ${phone.slice(-4)} but have distinct parent_id values.`,
        details: {
          students: group.map(s => ({ id: s.id, name: s.name, parentId: s.parentId }))
        },
        suggestedAction: 'Confirm they are siblings and unify parent_id so the parent switcher lists both cleanly.'
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totalStudents: (students || []).length,
    totalInvoices: (invoices || []).length,
    issueCount: issues.length,
    criticalCount: issues.filter(i => i.severity === 'critical').length,
    warningCount: issues.filter(i => i.severity === 'warning').length,
    infoCount: issues.filter(i => i.severity === 'info').length,
    issues
  };
}
