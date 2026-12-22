import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  toPaise,
  fromPaise,
  formatINR,
  formatSchoolDate,
  getSchoolDateString,
  diffCalendarDays,
  csvCell,
  escapeHtml
} from '../services/formatters.ts';

import {
  computeInvoiceSummary,
  computeFinanceRollup,
  filterInvoicesForStudent,
  getLinkedChildrenForParent,
  buildFinanceReconciliationReport,
  deriveStudentFeesStatus,
  createIdempotencyKey
} from '../services/financeService.ts';

import {
  roundPercentagesTo100,
  deduplicateAttendanceLogs,
  computeAttendanceBreakdown,
  computeDailyAttendanceSummary,
  buildAttendanceLogId,
  isNonWorkingDay,
  buildAttendancePeriodReport
} from '../services/attendanceService.ts';

import { computeInvoiceStateServer } from '../server/finance.js';

// ---------------------------------------------------------------------------
// Synthetic isolated fixtures (NEVER touches production MySQL database!)
// ---------------------------------------------------------------------------
const TODAY = '2026-12-22';

const STUDENT_A = {
  id: 'SYN-STU-A',
  firstName: 'Aarav',
  lastName: 'Sharma',
  name: 'Aarav Sharma',
  program: 'Little Seeds',
  parentId: 'SYN-PAR-01',
  parentPhone: '9000000001',
  feesStatus: 'Pending',
  attendance: null
};

const STUDENT_B = {
  id: 'SYN-STU-B',
  firstName: 'Diya',
  lastName: 'Sharma',
  name: 'Diya Sharma',
  program: 'Curiosity Cubs',
  parentId: 'SYN-PAR-02', // Deliberately distinct parentId sharing same parent phone
  parentPhone: '9000000001',
  feesStatus: 'Paid',
  attendance: null
};

// ---------------------------------------------------------------------------
// PHASE 1 & MANDATORY TESTS 01, 02, 03, 04 (Finance & Reconciliation)
// ---------------------------------------------------------------------------
describe('Finance Calculation Service (Integer Paise & Reconciliation)', () => {
  test('TEST 01: ₹15,000 invoice for Student A shows ₹15,000 for Student A and ₹0 for Student B', () => {
    const invoices = [
      {
        id: 'INV-SYN-1',
        studentId: STUDENT_A.id,
        studentName: STUDENT_A.name,
        amount: 15000,
        dueDate: '2026-12-30',
        status: 'Pending',
        type: 'Term 1 Fee',
        payments: []
      }
    ];

    const stuARollup = computeFinanceRollup(filterInvoicesForStudent(invoices, STUDENT_A.id), TODAY);
    const stuBRollup = computeFinanceRollup(filterInvoicesForStudent(invoices, STUDENT_B.id), TODAY);

    assert.equal(stuARollup.totalBilled, 15000);
    assert.equal(stuARollup.outstanding, 15000);
    assert.equal(stuARollup.totalPaid, 0);
    assert.equal(stuARollup.unpaidCount, 1);

    assert.equal(stuBRollup.totalBilled, 0);
    assert.equal(stuBRollup.outstanding, 0);
    assert.equal(stuBRollup.invoiceCount, 0);

    // Linked children lookup returns BOTH siblings sharing the parent phone
    const linked = getLinkedChildrenForParent({ id: STUDENT_B.id, parentPhone: '9000000001' }, [STUDENT_A, STUDENT_B]);
    assert.deepEqual(linked.map(c => c.id), [STUDENT_A.id, STUDENT_B.id]);
  });

  test('TEST 02: Partial payment of ₹5,000 leaves ₹10,000 outstanding everywhere', () => {
    const inv = {
      id: 'INV-SYN-1',
      studentId: STUDENT_A.id,
      studentName: STUDENT_A.name,
      amount: 15000,
      dueDate: '2026-12-30',
      status: 'Pending',
      type: 'Term 1 Fee',
      payments: [
        {
          id: 'PAY-1',
          invoiceId: 'INV-SYN-1',
          amount: 5000,
          method: 'UPI',
          status: 'Succeeded',
          transactionRef: 'TXN-001',
          paidAt: '2026-12-22T05:00:00Z'
        }
      ]
    };

    const clientSummary = computeInvoiceSummary(inv, TODAY);
    const serverSummary = computeInvoiceStateServer(inv, inv.payments, TODAY);

    assert.equal(clientSummary.totalPaid, 5000);
    assert.equal(clientSummary.outstanding, 10000);
    assert.equal(clientSummary.status, 'Partially Paid');
    assert.equal(serverSummary.outstanding, 10000);
    assert.equal(serverSummary.status, 'Partially Paid');
    assert.equal(deriveStudentFeesStatus([inv], TODAY), 'Pending');
  });

  test('TEST 03: Remaining ₹10,000 payment marks invoice Paid with ₹0 outstanding', () => {
    const inv = {
      id: 'INV-SYN-1',
      studentId: STUDENT_A.id,
      studentName: STUDENT_A.name,
      amount: 15000,
      dueDate: '2026-12-30',
      status: 'Pending',
      type: 'Term 1 Fee',
      payments: [
        { id: 'PAY-1', invoiceId: 'INV-SYN-1', amount: 5000, method: 'UPI', status: 'Succeeded', paidAt: '2026-12-22T05:00:00Z' },
        { id: 'PAY-2', invoiceId: 'INV-SYN-1', amount: 10000, method: 'Card', status: 'Succeeded', paidAt: '2026-12-22T06:00:00Z' }
      ]
    };

    const summary = computeInvoiceSummary(inv, TODAY);
    assert.equal(summary.totalPaid, 15000);
    assert.equal(summary.outstanding, 0);
    assert.equal(summary.status, 'Paid');
    assert.equal(deriveStudentFeesStatus([inv], TODAY), 'Paid');
  });

  test('Overdue detection computes exact days overdue and overdue balance', () => {
    const inv = {
      id: 'INV-OVERDUE',
      studentId: STUDENT_A.id,
      studentName: STUDENT_A.name,
      amount: 15000,
      dueDate: '2026-12-13',
      status: 'Pending',
      type: 'TERM1 Fee',
      payments: []
    };

    const summary = computeInvoiceSummary(inv, TODAY);
    assert.equal(summary.status, 'Overdue');
    assert.equal(summary.isOverdue, true);
    assert.equal(summary.daysOverdue, 9);
    assert.equal(summary.outstanding, 15000);
  });

  test('Discounts, refunds, failed, processing and cancelled statuses are distinct', () => {
    const discounted = computeInvoiceSummary({
      id: 'INV-D', studentId: 'S1', studentName: 'S1', amount: 10000, discountAmount: 2000, dueDate: '2026-12-30', status: 'Pending', type: 'Fee'
    }, TODAY);
    assert.equal(discounted.netBilled, 8000);
    assert.equal(discounted.outstanding, 8000);

    const refunded = computeInvoiceSummary({
      id: 'INV-R', studentId: 'S1', studentName: 'S1', amount: 5000, dueDate: '2026-12-30', status: 'Paid', type: 'Fee',
      payments: [
        { id: 'P1', invoiceId: 'INV-R', amount: 5000, method: 'Online', status: 'Succeeded', paidAt: '2026-12-01T00:00:00Z' },
        { id: 'R1', invoiceId: 'INV-R', amount: 5000, method: 'Refund', status: 'Refunded', paidAt: '2026-12-05T00:00:00Z' }
      ]
    }, TODAY);
    assert.equal(refunded.status, 'Refunded');
    assert.equal(refunded.outstanding, 0);

    const cancelled = computeInvoiceSummary({
      id: 'INV-C', studentId: 'S1', studentName: 'S1', amount: 9000, dueDate: '2026-12-01', status: 'Cancelled', type: 'Fee'
    }, TODAY);
    assert.equal(cancelled.status, 'Cancelled');
    assert.equal(cancelled.outstanding, 0);

    const processing = computeInvoiceSummary({
      id: 'INV-PR', studentId: 'S1', studentName: 'S1', amount: 4000, dueDate: '2026-12-30', status: 'Processing', type: 'Fee',
      payments: [{ id: 'P2', invoiceId: 'INV-PR', amount: 4000, method: 'UPI', status: 'Processing', paidAt: '2026-12-22T00:00:00Z' }]
    }, TODAY);
    assert.equal(processing.status, 'Processing');

    const failed = computeInvoiceSummary({
      id: 'INV-F', studentId: 'S1', studentName: 'S1', amount: 4000, dueDate: '2026-12-30', status: 'Failed', type: 'Fee',
      payments: [{ id: 'P3', invoiceId: 'INV-F', amount: 4000, method: 'Card', status: 'Failed', paidAt: '2026-12-22T00:00:00Z' }]
    }, TODAY);
    assert.equal(failed.status, 'Failed');
  });

  test('Integer paise math prevents floating-point drift (0.1 + 0.2 = 0.30)', () => {
    assert.equal(toPaise(0.1) + toPaise(0.2), 30);
    assert.equal(fromPaise(toPaise(0.1) + toPaise(0.2)), 0.3);
    assert.equal(formatINR(15000), '₹15,000');
    assert.equal(formatINR(15000.5), '₹15,000.50');
  });

  test('Idempotency keys are unique per attempt', () => {
    const k1 = createIdempotencyKey('INV-1', 5000);
    const k2 = createIdempotencyKey('INV-1', 5000);
    assert.notEqual(k1, k2);
    assert.ok(k1.startsWith('PAY-INV-1-500000-'));
  });

  test('Reconciliation report detects orphan, mismatch, and shared-phone distinct parentId without mutating', () => {
    const invoices = [
      { id: 'INV-OK', studentId: STUDENT_A.id, studentName: STUDENT_A.name, amount: 15000, dueDate: '2026-12-30', status: 'Pending', type: 'Term 1' },
      { id: 'INV-ORPHAN', studentId: 'GHOST-99', studentName: 'Ghost', amount: 2000, dueDate: '2026-12-30', status: 'Pending', type: 'Fee' },
      { id: 'INV-NAME', studentId: STUDENT_B.id, studentName: 'Wrong Name', amount: 1000, dueDate: '2026-12-30', status: 'Paid', type: 'Fee' }
    ];
    const report = buildFinanceReconciliationReport([STUDENT_A, STUDENT_B], invoices, TODAY);
    const codes = new Set(report.issues.map(i => i.code));
    assert.ok(codes.has('ORPHAN_STUDENT_ID'));
    assert.ok(codes.has('STUDENT_NAME_MISMATCH'));
    assert.ok(codes.has('SHARED_PHONE_DIFFERENT_PARENT_ID'));
    // Must never reassign invoices automatically
    assert.equal(invoices[1].studentId, 'GHOST-99');
  });
});

// ---------------------------------------------------------------------------
// PHASE 2 & MANDATORY TESTS 05, 06, 07 (Attendance Accuracy & Duplicates)
// ---------------------------------------------------------------------------
describe('Attendance Calculation & Deduplication Service', () => {
  test('TEST 05: 10 sessions (8 Present, 1 Late, 1 Absent) = 80%, 10%, 10% summing to 100%', () => {
    const logs = [
      ...Array.from({ length: 8 }, (_, i) => ({ id: `P-${i}`, studentId: 'S1', date: `2026-11-${String(i + 1).padStart(2, '0')}`, status: 'Present' })),
      { id: 'L-1', studentId: 'S1', date: '2026-11-09', status: 'Late' },
      { id: 'A-1', studentId: 'S1', date: '2026-11-10', status: 'Absent' }
    ];

    const bd = computeAttendanceBreakdown(logs, { studentId: 'S1' });
    assert.equal(bd.totalSessions, 10);
    assert.equal(bd.presentPct, 80);
    assert.equal(bd.latePct, 10);
    assert.equal(bd.absentPct, 10);
    assert.equal(bd.presentPct + bd.latePct + bd.absentPct, 100);
    assert.equal(bd.attendanceRate, 90); // Late counts as attended per policy
  });

  test('Largest Remainder rounding always totals 100% (fixes 86+7+10=103% bug)', () => {
    const [p, l, a] = roundPercentagesTo100([6, 0, 1]);
    assert.equal(p + l + a, 100);
    assert.deepEqual([p, l, a], [86, 0, 14]);

    const [p2, l2, a2] = roundPercentagesTo100([1, 1, 1]);
    assert.equal(p2 + l2 + a2, 100);
  });

  test('TEST 06: Duplicate submissions for same student/date/session collapse to 1 record', () => {
    const dupLogs = [
      { id: 'AL-1768948412287-JS-CC01', studentId: 'JS-CC01', date: '2026-01-20', status: 'Present' },
      { id: 'AL-1769007235528-JS-CC01', studentId: 'JS-CC01', date: '2026-01-20', status: 'Present' }
    ];
    const { uniqueLogs, duplicates } = deduplicateAttendanceLogs(dupLogs);
    assert.equal(uniqueLogs.length, 1);
    assert.equal(duplicates.length, 1);
    assert.equal(duplicates[0].date, '2026-01-20');

    // Deterministic ID prevents duplicates on double save
    assert.equal(buildAttendanceLogId('2026-01-20', 'JS-CC01', 'Full Day'), 'AL-2026-01-20-JS-CC01');
    assert.equal(buildAttendanceLogId('2026-01-20', 'JS-CC01', 'Morning'), 'AL-2026-01-20-morning-JS-CC01');
    assert.notEqual(
      buildAttendanceLogId('2026-01-20', 'JS-CC01', 'Morning'),
      buildAttendanceLogId('2026-01-20', 'JS-CC01', 'Afternoon')
    );
  });

  test('TEST 07: Month with no attendance records returns null rate & "No attendance recorded"', () => {
    const logs = [{ id: 'L1', studentId: 'S1', date: '2026-01-20', status: 'Present' }];
    const emptyMonth = computeAttendanceBreakdown(logs, { studentId: 'S1', monthPrefix: '2026-09' });
    assert.equal(emptyMonth.hasData, false);
    assert.equal(emptyMonth.attendanceRate, null);
    assert.equal(emptyMonth.displayLabel, 'No attendance recorded');
    assert.equal(emptyMonth.totalSessions, 0);
  });

  test('Daily summary distinguishes Unmarked from Absent', () => {
    const students = [STUDENT_A, STUDENT_B];
    const logs = [{ id: 'AL-1', studentId: STUDENT_A.id, date: TODAY, status: 'Present' }];
    const daily = computeDailyAttendanceSummary(students, logs, TODAY);
    assert.equal(daily.present, 1);
    assert.equal(daily.absent, 0);
    assert.equal(daily.unmarked, 1);
    assert.equal(daily.marked, 1);
  });

  test('Sundays and configured holidays are identified as non-working days', () => {
    const holidays = new Set(['2026-12-25']);
    assert.equal(isNonWorkingDay('2026-12-20', holidays), true); // Sunday
    assert.equal(isNonWorkingDay('2026-12-25', holidays), true); // Holiday
    assert.equal(isNonWorkingDay('2026-12-22', holidays), false); // Tuesday working day
  });

  test('Period report returns accurate statusText for students with/without data', () => {
    const rows = buildAttendancePeriodReport(
      [STUDENT_A, STUDENT_B],
      [{ id: '1', studentId: STUDENT_A.id, date: '2026-12-22', status: 'Present' }],
      { monthPrefix: '2026-12' }
    );
    assert.equal(rows[0].statusText, '100%');
    assert.equal(rows[1].statusText, 'No attendance recorded');
  });
});

// ---------------------------------------------------------------------------
// DATE / TIMEZONE / SECURITY FORMATTING TESTS
// ---------------------------------------------------------------------------
describe('Timezone, Formatting & Security Helpers', () => {
  test('IST timezone never shifts 2026-01-20 backward to 2026-01-19', () => {
    assert.equal(getSchoolDateString('2026-01-20'), '2026-01-20');
    // 2026-01-19T18:30:00Z IS 2026-01-20 00:00:00 IST!
    assert.equal(getSchoolDateString('2026-01-19T18:30:00.000Z'), '2026-01-20');
    assert.equal(formatSchoolDate('2026-12-13'), '13 Dec 2026');
    assert.equal(diffCalendarDays('2026-12-13', '2026-12-22'), 9);
  });

  test('CSV & HTML escaping neutralizes formula injection and XSS', () => {
    assert.equal(csvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
    assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
