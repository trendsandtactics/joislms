import { Invoice } from '../types';

function sanitizePdfText(input: unknown): string {
  const str = String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/–|—/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ');
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatAmount(val: number): string {
  const num = Number(val || 0);
  return `Rs. ${num.toLocaleString('en-IN')}/-`;
}

function formatDisplayDate(isoOrDate?: string): string {
  if (!isoOrDate) return new Date().toLocaleDateString('en-IN');
  const d = new Date(isoOrDate.includes('T') ? isoOrDate : `${isoOrDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Generates a valid A4 PDF (v1.4) byte buffer for a school fee invoice or payment receipt.
 */
export function buildInvoicePdfBytes(invoice: Invoice, studentProgram?: string): Uint8Array {
  const isPaid = invoice.status === 'Paid';
  const docTitle = isPaid ? 'PAYMENT RECEIPT' : 'FEE INVOICE';
  const docNumberLabel = isPaid ? 'Receipt No:' : 'Invoice No:';
  const docDate = isPaid ? formatDisplayDate(invoice.paidAt) : formatDisplayDate(invoice.dueDate);

  const cmds: string[] = [];
  const addText = (x: number, y: number, size: number, text: string, bold = false, rgb = '0.1 0.14 0.25') => {
    const font = bold ? '/F2' : '/F1';
    cmds.push(`BT ${font} ${size} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${sanitizePdfText(text)}) Tj ET`);
  };
  const addRect = (x: number, y: number, w: number, h: number, fillRgb: string, strokeRgb?: string) => {
    if (strokeRgb) {
      cmds.push(`q ${fillRgb} rg ${strokeRgb} RG 0.8 w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B Q`);
    } else {
      cmds.push(`q ${fillRgb} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`);
    }
  };
  const addLine = (x1: number, y1: number, x2: number, y2: number, strokeRgb = '0.85 0.88 0.92', width = 0.8) => {
    cmds.push(`q ${strokeRgb} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };

  // Top Navy Header Band
  addRect(0, 742, 595.28, 100, '0 0.231 0.478');
  addText(42, 798, 18, 'JUNIOR ODYSSEY INTERNATIONAL SCHOOL', true, '1 1 1');
  addText(42, 780, 9.5, '1/13, MR Radha St, Pudupakkam OMR, Near Sipcot Siruseri', false, '0.82 0.89 0.98');
  addText(42, 765, 9.5, 'Email: admin@joischools.com  |  Phone: +91 9940455580', false, '0.82 0.89 0.98');

  // Document Type & Metadata Box
  addRect(42, 672, 511.28, 54, '0.96 0.98 1', '0.82 0.88 0.95');
  addText(56, 703, 15, docTitle, true, '0 0.231 0.478');
  addText(56, 685, 9.5, `${docNumberLabel} ${invoice.id}`, true, '0.25 0.32 0.42');
  addText(370, 704, 9.5, `Date: ${docDate}`, true, '0.25 0.32 0.42');
  addText(
    370,
    686,
    9.5,
    `Status: ${isPaid ? 'PAID IN FULL' : String(invoice.status || 'PENDING').toUpperCase()}`,
    true,
    isPaid ? '0.13 0.48 0.16' : '0.80 0.12 0.32'
  );

  // Student & Payment Details Section
  addText(42, 646, 9, isPaid ? 'RECEIVED FROM' : 'BILLED TO', true, '0.45 0.50 0.58');
  addLine(42, 640, 275, 640);
  addText(42, 622, 12.5, invoice.studentName || 'Student', true, '0.10 0.14 0.25');
  addText(42, 606, 9.5, `Student ID: ${invoice.studentId || '-'}`, false, '0.32 0.38 0.46');
  if (studentProgram) {
    addText(42, 591, 9.5, `Program: ${studentProgram}`, false, '0.32 0.38 0.46');
  }

  addText(315, 646, 9, 'PAYMENT DETAILS', true, '0.45 0.50 0.58');
  addLine(315, 640, 553.28, 640);
  addText(315, 622, 10, `Description: ${invoice.type || 'School Fee'}`, true, '0.10 0.14 0.25');
  addText(315, 606, 9.5, `Due Date: ${formatDisplayDate(invoice.dueDate)}`, false, '0.32 0.38 0.46');
  if (isPaid) {
    addText(315, 591, 9.5, `Payment Mode: ${invoice.paymentMethod || 'Online'}`, false, '0.13 0.48 0.16');
  }

  // Fee Breakdown Table Header
  let y = 556;
  addRect(42, y, 511.28, 26, '0 0.231 0.478');
  addText(56, y + 9, 9.5, 'FEE COMPONENT', true, '1 1 1');
  addText(445, y + 9, 9.5, 'AMOUNT (INR)', true, '1 1 1');
  y -= 26;

  const entries: Array<[string, number]> = invoice.breakdown && Object.keys(invoice.breakdown).length > 0
    ? (Object.entries(invoice.breakdown) as Array<[string, number]>)
    : [[invoice.type || 'School Fee', Number(invoice.amount || 0)]];

  entries.slice(0, 12).forEach(([key, val], idx) => {
    const label = key
      .replace(/^term(\d+)/i, 'Term $1')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\b\w/g, c => c.toUpperCase());
    const displayLabel = label.toLowerCase().includes('fee') ? label : `${label} Fee`;
    const rowBg = idx % 2 === 0 ? '0.98 0.99 1' : '1 1 1';
    addRect(42, y, 511.28, 24, rowBg, '0.90 0.92 0.95');
    addText(56, y + 8, 10, displayLabel, false, '0.18 0.22 0.30');
    addText(445, y + 8, 10, formatAmount(val), true, '0.10 0.14 0.25');
    y -= 24;
  });

  // Total Box
  addRect(42, y - 8, 511.28, 32, '0.93 0.96 1', '0 0.231 0.478');
  addText(56, y + 4, 11, 'TOTAL AMOUNT', true, '0 0.231 0.478');
  addText(440, y + 3, 12.5, formatAmount(invoice.amount), true, '0 0.231 0.478');

  // Footer & Signatory
  const footerY = Math.min(y - 70, 145);
  addLine(42, footerY + 26, 553.28, footerY + 26);
  addText(42, footerY + 8, 9, 'Thank you for your trust in Junior Odyssey International School.', false, '0.40 0.45 0.52');
  addText(42, footerY - 7, 8.5, 'This is a computer-generated fee invoice / payment receipt.', false, '0.50 0.55 0.62');

  addLine(395, footerY + 2, 545, footerY + 2, '0.45 0.50 0.58', 0.9);
  addText(418, footerY - 12, 8.5, 'AUTHORIZED SIGNATORY', true, '0.35 0.40 0.48');

  const streamContent = cmds.join('\n');
  const encoder = new TextEncoder();
  const streamByteLen = encoder.encode(streamContent).length;

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamContent}\nendstream\nendobj\n`
  ];

  const header = '%PDF-1.4\n';
  const parts: string[] = [header];
  const offsets: number[] = [0];
  let currentOffset = encoder.encode(header).length;

  for (const obj of objects) {
    offsets.push(currentOffset);
    parts.push(obj);
    currentOffset += encoder.encode(obj).length;
  }

  const xrefOffset = currentOffset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(xref, trailer);

  return encoder.encode(parts.join(''));
}

export function downloadInvoicePdf(invoice: Invoice, studentProgram?: string): void {
  const bytes = buildInvoicePdfBytes(invoice, studentProgram);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const prefix = invoice.status === 'Paid' ? 'JOIS_Receipt' : 'JOIS_Invoice';
  const safeId = String(invoice.id || 'document').replace(/[^a-zA-Z0-9_-]/g, '_');

  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${safeId}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
