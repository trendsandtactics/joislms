import { Invoice } from '../types';
import { computeInvoiceSummary } from './financeService';
import { formatSchoolDate, formatSchoolDateTime } from './formatters';

interface EmbeddedJpeg {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface InvoicePdfOptions {
  studentProgram?: string;
  logoUrl?: string;
  signatureDataUrl?: string | null;
}

function sanitizePdfText(input: unknown): string {
  const str = String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/–|—/g, '-')
    .replace(/•/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ');
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatAmount(val: number): string {
  const num = Number(val || 0);
  const hasDec = Math.round(num * 100) % 100 !== 0;
  return `Rs. ${num.toLocaleString('en-IN', {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: hasDec ? 2 : 0
  })}`;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Load any image URL / data URL into an embedded JPEG XObject payload (browser only). */
async function loadImageAsJpeg(
  src: string,
  options?: { maxWidth?: number; opacity?: number; grayscale?: boolean }
): Promise<EmbeddedJpeg | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width || 200;
        const natH = img.naturalHeight || img.height || 100;
        const maxW = options?.maxWidth || 480;
        const scale = natW > maxW ? maxW / natW : 1;
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = options?.opacity ?? 1;
        if (options?.grayscale) {
          try { ctx.filter = 'grayscale(100%)'; } catch {}
        }
        ctx.drawImage(img, 0, 0, w, h);
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.92);
        resolve({ bytes: dataUrlToBytes(jpegUrl), width: w, height: h });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function buildPdfFromParts(
  contentStream: string,
  images: Array<{ name: string; jpeg: EmbeddedJpeg }>
): Uint8Array {
  const encoder = new TextEncoder();
  const streamBytes = encoder.encode(contentStream);

  // Reserve object numbers:
  // 1: Catalog, 2: Pages, 3: Page, 4: F1 Helvetica, 5: F2 Helvetica-Bold, 6: F3 Helvetica-Oblique
  // 7..: Image XObjects, last: Content stream
  const xObjDictEntries: string[] = [];
  const imgObjects: Array<{ id: number; header: Uint8Array; body: Uint8Array; footer: Uint8Array }> = [];
  let nextObjId = 7;

  for (const img of images) {
    const objId = nextObjId++;
    xObjDictEntries.push(`/${img.name} ${objId} 0 R`);
    const hdr = `${objId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.jpeg.width} /Height ${img.jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.bytes.length} >>\nstream\n`;
    imgObjects.push({
      id: objId,
      header: encoder.encode(hdr),
      body: img.jpeg.bytes,
      footer: encoder.encode('\nendstream\nendobj\n')
    });
  }

  const contentObjId = nextObjId++;
  const xObjResource = xObjDictEntries.length > 0 ? ` /XObject << ${xObjDictEntries.join(' ')} >>` : '';

  const fixedObjects: Uint8Array[] = [
    encoder.encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    encoder.encode('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    encoder.encode(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >>${xObjResource} >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    ),
    encoder.encode('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'),
    encoder.encode('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n'),
    encoder.encode('6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>\nendobj\n')
  ];

  const headerBytes = encoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const fileParts: Uint8Array[] = [headerBytes];
  const offsets: number[] = [0];
  let cursor = headerBytes.length;

  for (const objBytes of fixedObjects) {
    offsets.push(cursor);
    fileParts.push(objBytes);
    cursor += objBytes.length;
  }

  for (const io of imgObjects) {
    offsets.push(cursor);
    fileParts.push(io.header, io.body, io.footer);
    cursor += io.header.length + io.body.length + io.footer.length;
  }

  offsets.push(cursor);
  const contentHeader = encoder.encode(`${contentObjId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
  const contentFooter = encoder.encode('\nendstream\nendobj\n');
  fileParts.push(contentHeader, streamBytes, contentFooter);
  cursor += contentHeader.length + streamBytes.length + contentFooter.length;

  const xrefOffset = cursor;
  const totalObjs = offsets.length;
  let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
  for (let i = 1; i < totalObjs; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  fileParts.push(encoder.encode(xref + trailer));

  return concatBytes(fileParts);
}

/** Right-align text estimate for Helvetica / Helvetica-Bold. */
function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  const factor = bold ? 0.56 : 0.51;
  return String(text || '').length * fontSize * factor;
}

function renderInvoiceContent(
  invoice: Invoice,
  studentProgram: string | undefined,
  assets: { logo?: EmbeddedJpeg | null; watermark?: EmbeddedJpeg | null; signature?: EmbeddedJpeg | null }
): { stream: string; images: Array<{ name: string; jpeg: EmbeddedJpeg }> } {
  const summary = computeInvoiceSummary(invoice);
  const isPaid = summary.status === 'Paid';
  const docTitle = isPaid ? 'RECEIPT' : summary.netPaid > 0 ? 'PARTIAL RECEIPT' : 'INVOICE';
  const docDate = summary.lastPaymentAt ? formatSchoolDateTime(summary.lastPaymentAt) : formatSchoolDate(invoice.dueDate);

  const images: Array<{ name: string; jpeg: EmbeddedJpeg }> = [];
  const cmds: string[] = [];

  const addText = (x: number, y: number, size: number, text: string, bold = false, rgb = '0.10 0.14 0.25', italic = false) => {
    const font = italic ? '/F3' : bold ? '/F2' : '/F1';
    cmds.push(`BT ${font} ${size} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${sanitizePdfText(text)}) Tj ET`);
  };
  const addTextRight = (rightX: number, y: number, size: number, text: string, bold = false, rgb = '0.10 0.14 0.25') => {
    const w = estimateTextWidth(text, size, bold);
    addText(rightX - w, y, size, text, bold, rgb);
  };
  const addRect = (x: number, y: number, w: number, h: number, fillRgb: string, strokeRgb?: string, lineWidth = 0.8) => {
    if (strokeRgb) {
      cmds.push(`q ${fillRgb} rg ${strokeRgb} RG ${lineWidth} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B Q`);
    } else {
      cmds.push(`q ${fillRgb} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`);
    }
  };
  const addLine = (x1: number, y1: number, x2: number, y2: number, strokeRgb = '0.88 0.90 0.94', width = 0.8) => {
    cmds.push(`q ${strokeRgb} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };
  const addImage = (name: string, x: number, y: number, maxW: number, maxH: number, jpeg: EmbeddedJpeg) => {
    const aspect = jpeg.width / Math.max(1, jpeg.height);
    let drawW = maxW;
    let drawH = drawW / aspect;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * aspect;
    }
    const drawX = x + (maxW - drawW) / 2;
    const drawY = y + (maxH - drawH) / 2;
    images.push({ name, jpeg });
    cmds.push(`q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm /${name} Do Q`);
  };

  // Subtle centered watermark (matching HTML preview)
  if (assets.watermark) {
    addImage('ImgWM', 177.64, 300, 240, 240, assets.watermark);
  }

  // Soft white page border card feel
  const left = 42;
  const right = 553.28;
  const width = right - left;

  // Clean White Header matching the Preview Modal (Logo + School Name | Right-aligned RECEIPT/INVOICE)
  if (assets.logo) {
    addImage('ImgLogo', left, 728, 72, 68, assets.logo);
  }
  const schoolTextX = assets.logo ? left + 82 : left;
  addText(schoolTextX, 774, 16, 'JUNIOR ODYSSEY', true, '0 0.231 0.478');
  addText(schoolTextX, 758, 10, 'INTERNATIONAL SCHOOL', true, '0 0.231 0.478');
  addText(schoolTextX, 743, 8.2, '1/13, MR Radha St, Pudupakkam OMR', false, '0.42 0.46 0.52');
  addText(schoolTextX, 732, 8.2, 'Near Sipcot Siruseri', false, '0.42 0.46 0.52');

  // Right-aligned Title & Metadata
  addTextRight(right, 772, 22, docTitle, true, '0 0.231 0.478');
  addTextRight(right, 754, 8.5, `No: ${invoice.id}`, true, '0.25 0.30 0.38');
  addTextRight(right, 742, 8.5, `Date: ${docDate}`, false, '0.35 0.40 0.48');
  if (summary.lastTransactionRef) {
    addTextRight(right, 730, 8, `Ref: ${summary.lastTransactionRef}`, true, '0.09 0.50 0.22');
  }

  // Navy Divider Line matching border-b-2 border-[#003B7A]
  addLine(left, 716, right, 716, '0 0.231 0.478', 2);

  // Status Banner (matching Preview Modal centered badge row)
  const bannerFill = isPaid
    ? '0.94 0.99 0.95'
    : summary.status === 'Overdue'
      ? '1 0.94 0.95'
      : '0.97 0.98 1';
  const bannerStroke = isPaid
    ? '0.66 0.90 0.68'
    : summary.status === 'Overdue'
      ? '0.95 0.68 0.72'
      : '0.84 0.88 0.92';
  const badgeFill = isPaid
    ? '0.09 0.55 0.28'
    : summary.status === 'Overdue'
      ? '0.88 0.11 0.28'
      : summary.status === 'Partially Paid'
        ? '0.85 0.47 0.02'
        : '0.90 0.20 0.45';
  const statusBadgeText = summary.status === 'Overdue' && summary.daysOverdue > 0
    ? `OVERDUE (${summary.daysOverdue}d)`
    : summary.status.toUpperCase();
  const statusDesc = isPaid
    ? 'Paid in full - no balance remaining'
    : `Remaining balance: ${formatAmount(summary.outstanding)}`;

  addRect(left, 672, width, 30, bannerFill, bannerStroke, 0.9);
  addRect(left + 12, 679, estimateTextWidth(statusBadgeText, 7.5, true) + 18, 16, badgeFill);
  addText(left + 21, 684, 7.5, statusBadgeText, true, '1 1 1');
  addText(left + 22 + estimateTextWidth(statusBadgeText, 7.5, true) + 18, 683.5, 9, statusDesc, true, '0.22 0.28 0.36');

  // Two-column Details Section (matching Preview Modal)
  addText(left, 646, 8, summary.netPaid > 0 ? 'RECEIVED FROM' : 'BILLED TO', true, '0.52 0.56 0.64');
  addLine(left, 640, 282, 640, '0.88 0.90 0.94', 0.8);
  addText(left, 623, 12, String(invoice.studentName || 'Student').slice(0, 34), true, '0.09 0.13 0.22');
  addText(left, 608, 8.5, `Student ID: ${invoice.studentId || '-'}`, false, '0.35 0.40 0.48');
  if (studentProgram) {
    addText(left, 595, 8.5, `Program: ${studentProgram}`, false, '0.35 0.40 0.48');
    addText(left, 582, 8.5, `Academic Year: ${summary.academicYear} | ${summary.term}`, false, '0.35 0.40 0.48');
  } else {
    addText(left, 595, 8.5, `Academic Year: ${summary.academicYear} | ${summary.term}`, false, '0.35 0.40 0.48');
  }

  addText(312, 646, 8, 'PAYMENT DETAILS', true, '0.52 0.56 0.64');
  addLine(312, 640, right, 640, '0.88 0.90 0.94', 0.8);
  addText(312, 623, 9.5, `Description: ${String(invoice.type || 'School Fee').slice(0, 32)}`, true, '0.10 0.14 0.25');
  addText(312, 608, 8.5, `Due Date: ${formatSchoolDate(invoice.dueDate)}`, false, '0.35 0.40 0.48');
  addText(312, 595, 8.5, `Mode: ${invoice.paymentMethod || summary.payments[0]?.method || '-'}`, false, '0.35 0.40 0.48');

  // Fee Breakdown Table (matching #003B7A table header + striped rows)
  let y = 542;
  addRect(left, y, width, 25, '0 0.231 0.478');
  addText(left + 12, y + 9, 8.5, 'DESCRIPTION', true, '1 1 1');
  addTextRight(right - 12, y + 9, 8.5, 'AMOUNT', true, '1 1 1');
  y -= 23;

  const entries: Array<[string, number]> =
    invoice.breakdown && Object.keys(invoice.breakdown).length > 0
      ? (Object.entries(invoice.breakdown) as Array<[string, number]>)
      : [[invoice.type || 'School Fee', summary.totalBilled]];

  entries.slice(0, 10).forEach(([key, val], idx) => {
    const label = key
      .replace(/^term(\d+)/i, 'Term $1')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\b\w/g, c => c.toUpperCase());
    const displayLabel = label.toLowerCase().includes('fee') ? label : `${label} Fee`;
    addRect(left, y, width, 23, idx % 2 === 0 ? '0.975 0.98 0.99' : '1 1 1', '0.90 0.92 0.95', 0.6);
    addText(left + 12, y + 8, 9.5, displayLabel.slice(0, 54), false, '0.18 0.22 0.30');
    addTextRight(right - 12, y + 8, 9.5, formatAmount(val), true, '0.10 0.14 0.25');
    y -= 23;
  });

  // Totals Summary Box (matching Preview Modal slate-50 box)
  const totalLines: Array<{ label: string; value: string; color: string; bold?: boolean }> = [
    { label: 'Total Billed', value: formatAmount(summary.totalBilled), color: '0.32 0.38 0.46' }
  ];
  if (summary.discount > 0) {
    totalLines.push({ label: 'Discount', value: `- ${formatAmount(summary.discount)}`, color: '0.09 0.50 0.22' });
  }
  totalLines.push({ label: 'Amount Paid', value: formatAmount(summary.totalPaid), color: '0.09 0.50 0.22', bold: true });
  if (summary.refunded > 0) {
    totalLines.push({ label: 'Refunded', value: formatAmount(summary.refunded), color: '0.45 0.20 0.72', bold: true });
  }

  const boxHeight = totalLines.length * 18 + 38;
  const boxTop = y + 23; // exact bottom edge of last fee row
  const boxBottom = boxTop - boxHeight;
  addRect(left, boxBottom, width, boxHeight, '0.97 0.98 0.99', '0.86 0.89 0.93', 0.8);

  let ty = boxTop - 15;
  for (const tl of totalLines) {
    addText(left + 14, ty, 9.5, tl.label, Boolean(tl.bold), tl.color);
    addTextRight(right - 14, ty, 9.5, tl.value, true, tl.color);
    ty -= 18;
  }
  addLine(left + 12, ty + 10, right - 12, ty + 10, '0.82 0.86 0.91', 0.9);
  addText(left + 14, ty - 6, 11.5, 'Remaining Balance', true, '0 0.231 0.478');
  addTextRight(right - 14, ty - 6, 12, formatAmount(summary.outstanding), true, '0 0.231 0.478');
  y = boxBottom - 22;

  // Transaction Ledger Table (if payments exist — identical to Preview Modal!)
  if (summary.payments.length > 0 && y > 185) {
    addText(left, y, 8, 'TRANSACTION LEDGER', true, '0.52 0.56 0.64');
    y -= 20;
    addRect(left, y, width, 19, '0.95 0.96 0.98', '0.86 0.89 0.93', 0.7);
    addText(left + 10, y + 6.5, 7.5, 'DATE & TIME', true, '0.35 0.40 0.48');
    addText(left + 140, y + 6.5, 7.5, 'REFERENCE', true, '0.35 0.40 0.48');
    addText(left + 295, y + 6.5, 7.5, 'METHOD', true, '0.35 0.40 0.48');
    addText(left + 365, y + 6.5, 7.5, 'STATUS', true, '0.35 0.40 0.48');
    addTextRight(right - 10, y + 6.5, 7.5, 'AMOUNT', true, '0.35 0.40 0.48');
    y -= 18;

    for (const tx of summary.payments.slice(0, 6)) {
      if (y < 155) break;
      addRect(left, y, width, 18, '1 1 1', '0.90 0.92 0.95', 0.5);
      addText(left + 10, y + 6, 7.5, formatSchoolDateTime(tx.paidAt), false, '0.25 0.30 0.38');
      addText(left + 140, y + 6, 7.2, String(tx.transactionRef || tx.id).slice(0, 26), false, '0.25 0.30 0.38');
      addText(left + 295, y + 6, 7.5, tx.method || '-', false, '0.25 0.30 0.38');
      addText(
        left + 365,
        y + 6,
        7.5,
        tx.status || '-',
        true,
        tx.status === 'Refunded' ? '0.45 0.20 0.72' : '0.09 0.50 0.22'
      );
      addTextRight(right - 10, y + 6, 7.5, formatAmount(tx.amount), true, '0.10 0.14 0.25');
      y -= 18;
    }
  }

  // Footer & Authorized Signatory (matching Preview Modal)
  const footerY = Math.max(66, Math.min(y - 34, 128));
  addLine(left, footerY + 52, right, footerY + 52, '0.88 0.90 0.94', 0.8);
  addText(left, footerY + 20, 8.5, 'Thank you for your trust in Junior Odyssey International School.', false, '0.42 0.46 0.52');
  addText(left, footerY + 7, 8, 'Contact: admin@joischools.com | +91 9940455580', false, '0.42 0.46 0.52');

  if (assets.signature) {
    addImage('ImgSig', right - 148, footerY + 14, 136, 34, assets.signature);
  } else {
    addText(right - 115, footerY + 20, 15, 'Authorized', false, '0 0.231 0.478', true);
  }
  addLine(right - 146, footerY + 10, right, footerY + 10, '0.50 0.55 0.62', 1);
  addTextRight(right - 16, footerY - 3, 7.5, 'AUTHORIZED SIGNATORY', true, '0.42 0.46 0.52');

  return { stream: cmds.join('\n'), images };
}

/** Synchronous PDF builder (used by Node tests and as fallback). */
export function buildInvoicePdfBytes(invoice: Invoice, studentProgram?: string): Uint8Array {
  const { stream, images } = renderInvoiceContent(invoice, studentProgram, {});
  return buildPdfFromParts(stream, images);
}

/** Async WYSIWYG PDF builder embedding the actual JOIS logo, subtle watermark, and authorized signature. */
export async function buildInvoicePdfBytesWithAssets(
  invoice: Invoice,
  options?: InvoicePdfOptions
): Promise<Uint8Array> {
  const logoSrc = options?.logoUrl || '/icon-192.png';
  const [logo, watermark, signature] = await Promise.all([
    loadImageAsJpeg(logoSrc, { maxWidth: 320, opacity: 1 }),
    loadImageAsJpeg(logoSrc, { maxWidth: 360, opacity: 0.06, grayscale: true }),
    options?.signatureDataUrl ? loadImageAsJpeg(options.signatureDataUrl, { maxWidth: 360, opacity: 1 }) : Promise.resolve(null)
  ]);

  const { stream, images } = renderInvoiceContent(invoice, options?.studentProgram, {
    logo,
    watermark,
    signature
  });
  return buildPdfFromParts(stream, images);
}

/** Download the exact same invoice/receipt PDF shown in the preview modal. */
export async function downloadInvoicePdf(
  invoice: Invoice,
  studentProgram?: string,
  options?: Omit<InvoicePdfOptions, 'studentProgram'>
): Promise<void> {
  const bytes = await buildInvoicePdfBytesWithAssets(invoice, { studentProgram, ...options });
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  if (blob.size === 0) throw new Error('Generated PDF is empty.');

  const url = URL.createObjectURL(blob);
  const summary = computeInvoiceSummary(invoice);
  const prefix = summary.status === 'Paid' ? 'JOIS_Receipt' : 'JOIS_Invoice';
  const safeId = String(invoice.id || 'document').replace(/[^a-zA-Z0-9_-]/g, '_');

  const link = document.createElement('a');
  link.href = url;
  link.download = `${prefix}_${safeId}.pdf`;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
