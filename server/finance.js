/**
 * Server-side authoritative financial math (mirrors services/financeService.ts).
 * Uses integer paise arithmetic to guarantee zero rounding discrepancies.
 */

export function toPaise(rupees) {
  if (rupees === null || rupees === undefined || rupees === '') return 0;
  const num = Number(rupees);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise) {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function getSchoolDateStr(input = new Date()) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
  }
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function diffDays(dateA, dateB) {
  const a = getSchoolDateStr(dateA);
  const b = getSchoolDateStr(dateB);
  if (!a || !b) return 0;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export function computeInvoiceStateServer(invoice, payments = [], todayStr = getSchoolDateStr()) {
  const totalBilledPaise = Math.max(0, toPaise(invoice.amount));
  const discountPaise = Math.min(totalBilledPaise, Math.max(0, toPaise(invoice.discountAmount ?? 0)));
  const netBilledPaise = Math.max(0, totalBilledPaise - discountPaise);
  const rawStatus = String(invoice.paymentStatus || invoice.status || 'Pending').trim().toLowerCase();

  let succeededPaise = 0;
  let refundedTxPaise = 0;
  let pendingTxPaise = 0;
  let hasFailedTx = false;

  if (Array.isArray(payments) && payments.length > 0) {
    for (const tx of payments) {
      const s = String(tx.status || '').toLowerCase();
      const p = Math.max(0, toPaise(tx.amount));
      if (s === 'succeeded' || s === 'paid' || s === 'completed') succeededPaise += p;
      else if (s === 'refunded') refundedTxPaise += p;
      else if (s === 'processing' || s === 'pending') pendingTxPaise += p;
      else if (s === 'failed') hasFailedTx = true;
    }
  } else {
    const explicitPaid = toPaise(invoice.paidAmount ?? 0);
    if (explicitPaid > 0) succeededPaise = explicitPaid;
    else if (rawStatus === 'paid') succeededPaise = netBilledPaise;
  }

  const refundedPaise = Math.max(refundedTxPaise, toPaise(invoice.refundedAmount ?? 0));
  const netPaidPaise = Math.max(0, succeededPaise - refundedPaise);
  const dueDateStr = getSchoolDateStr(invoice.dueDate || '');
  const pastDue = Boolean(dueDateStr && todayStr && diffDays(dueDateStr, todayStr) > 0);
  const daysOverdue = dueDateStr && todayStr ? Math.max(0, diffDays(dueDateStr, todayStr)) : 0;

  let status = 'Unpaid';
  let legacyStatus = 'Pending';
  let outstandingPaise = Math.max(0, netBilledPaise - netPaidPaise);

  if (rawStatus === 'cancelled') {
    status = 'Cancelled';
    legacyStatus = 'Cancelled';
    outstandingPaise = 0;
  } else if (rawStatus === 'refunded' || (refundedPaise > 0 && refundedPaise >= succeededPaise && succeededPaise > 0)) {
    status = 'Refunded';
    legacyStatus = 'Refunded';
    outstandingPaise = 0;
  } else if (netBilledPaise > 0 && netPaidPaise >= netBilledPaise) {
    status = 'Paid';
    legacyStatus = 'Paid';
    outstandingPaise = 0;
  } else if (netPaidPaise > 0 && netPaidPaise < netBilledPaise) {
    status = pastDue ? 'Overdue' : 'Partially Paid';
    legacyStatus = pastDue ? 'Overdue' : 'Pending';
  } else if (rawStatus === 'failed' || (hasFailedTx && netPaidPaise === 0)) {
    status = 'Failed';
    legacyStatus = pastDue ? 'Overdue' : 'Pending';
  } else if (rawStatus === 'processing' || pendingTxPaise > 0) {
    status = 'Processing';
    legacyStatus = pastDue ? 'Overdue' : 'Pending';
  } else if (pastDue || rawStatus === 'overdue') {
    status = 'Overdue';
    legacyStatus = 'Overdue';
  }

  return {
    totalBilledPaise,
    discountPaise,
    netBilledPaise,
    totalPaidPaise: succeededPaise,
    refundedPaise,
    netPaidPaise,
    outstandingPaise,
    totalBilled: fromPaise(totalBilledPaise),
    discount: fromPaise(discountPaise),
    netBilled: fromPaise(netBilledPaise),
    totalPaid: fromPaise(succeededPaise),
    refunded: fromPaise(refundedPaise),
    netPaid: fromPaise(netPaidPaise),
    outstanding: fromPaise(outstandingPaise),
    status,
    legacyStatus,
    daysOverdue: pastDue && outstandingPaise > 0 ? daysOverdue : 0
  };
}
