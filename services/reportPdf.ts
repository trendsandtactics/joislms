/**
 * Real A4 PDF Generator & Safe Document Download/Preview Helper
 * Covers:
 * - Official School Certificates (Bonafide, Transfer, Character, Fee Receipt, etc.)
 * - Student Assessment / Progress Reports
 * - Safe Blob Download & Preview URL handling (never revokes Blob URL synchronously!)
 */

import type { AssessmentResult, Certificate, AttendanceLog, Student } from '../types';
import { formatSchoolDate } from './formatters.ts';
import { computeAttendanceBreakdown } from './attendanceService.ts';

function sanitizePdfText(input: unknown): string {
  const str = String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/–|—/g, '-')
    .replace(/•/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ');
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars = 76): string[] {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) current = w;
    else if (current.length + 1 + w.length <= maxChars) current += ` ${w}`;
    else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function compilePdfDocument(cmds: string[]): Uint8Array {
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

function pdfHelpers(cmds: string[]) {
  const addText = (x: number, y: number, size: number, text: string, bold = false, rgb = '0.10 0.14 0.25') => {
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
  const addLine = (x1: number, y1: number, x2: number, y2: number, strokeRgb = '0.84 0.88 0.92', width = 0.8) => {
    cmds.push(`q ${strokeRgb} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };
  return { addText, addRect, addLine };
}

/** Generate valid PDF bytes for an official school certificate. */
export function buildCertificatePdfBytes(cert: Certificate): Uint8Array {
  const cmds: string[] = [];
  const { addText, addRect, addLine } = pdfHelpers(cmds);

  // Double border frame
  addRect(26, 26, 543.28, 789.89, '1 1 1', '0 0.231 0.478');
  addRect(32, 32, 531.28, 777.89, '1 1 1', '0.70 0.78 0.88');

  // Header Band
  addRect(32, 710, 531.28, 99.89, '0 0.231 0.478');
  addText(56, 766, 18, 'JUNIOR ODYSSEY INTERNATIONAL SCHOOL', true, '1 1 1');
  addText(56, 748, 9.5, '1/13, MR Radha St, Pudupakkam OMR, Near Sipcot Siruseri', false, '0.82 0.89 0.98');
  addText(56, 732, 9.5, 'Email: admin@joischools.com  |  Phone: +91 9940455580', false, '0.82 0.89 0.98');

  // Title
  addText(56, 658, 16, `OFFICIAL ${String(cert.type || 'CERTIFICATE').toUpperCase()} CERTIFICATE`, true, '0 0.231 0.478');
  addLine(56, 646, 539, 646, '0 0.231 0.478', 1.4);

  addText(56, 618, 10, `Reference No: ${cert.id}`, true, '0.25 0.32 0.42');
  addText(370, 618, 10, `Issue Date: ${formatSchoolDate(cert.issueDate || cert.requestDate)}`, true, '0.25 0.32 0.42');
  addText(56, 600, 9.5, `Status: ${String(cert.status || 'Issued').toUpperCase()}`, true, '0.13 0.48 0.16');

  // Body paragraph
  const body1 = `This is to certify that ${cert.studentName} (Student ID: ${cert.studentId}) is a bonafide student of Junior Odyssey International School.`;
  let y = 540;
  for (const line of wrapText(body1, 70)) {
    addText(56, y, 12, line, false, '0.12 0.16 0.24');
    y -= 22;
  }

  y -= 14;
  addText(56, y, 11, 'Purpose / Remarks:', true, '0 0.231 0.478');
  y -= 20;
  for (const line of wrapText(cert.reason || 'Official school verification', 72)) {
    addText(56, y, 11, line, false, '0.22 0.28 0.36');
    y -= 19;
  }

  addText(56, 200, 9.5, 'Issued upon verified request. Contact the school office for authentication.', false, '0.45 0.50 0.58');
  addLine(368, 165, 535, 165, '0.35 0.40 0.48', 1);
  addText(384, 148, 9.5, 'AUTHORIZED SIGNATORY', true, '0.20 0.26 0.34');
  addText(378, 134, 8.5, 'Junior Odyssey International School', false, '0.45 0.50 0.58');

  return compilePdfDocument(cmds);
}

/** Generate valid PDF bytes for an Academic Assessment / Progress Report. */
export function buildProgressReportPdfBytes(
  results: AssessmentResult[],
  title: string,
  subtitle: string
): Uint8Array {
  const cmds: string[] = [];
  const { addText, addRect, addLine } = pdfHelpers(cmds);

  addRect(0, 742, 595.28, 100, '0 0.231 0.478');
  addText(42, 798, 17, 'JUNIOR ODYSSEY INTERNATIONAL SCHOOL', true, '1 1 1');
  addText(42, 780, 9.5, 'Academic Progress & Assessment Report', false, '0.82 0.89 0.98');
  addText(42, 764, 9, `Generated: ${formatSchoolDate(new Date())}`, false, '0.82 0.89 0.98');

  addText(42, 706, 14, title, true, '0 0.231 0.478');
  addText(42, 688, 9.5, subtitle, false, '0.35 0.42 0.50');

  let y = 656;
  addRect(42, y, 511.28, 24, '0 0.231 0.478');
  addText(50, y + 8, 8.5, 'STUDENT', true, '1 1 1');
  addText(185, y + 8, 8.5, 'TERM', true, '1 1 1');
  addText(245, y + 8, 8.5, 'SUBJECT', true, '1 1 1');
  addText(380, y + 8, 8.5, 'SCORE', true, '1 1 1');
  addText(450, y + 8, 8.5, 'PCT', true, '1 1 1');
  addText(495, y + 8, 8.5, 'GRADE', true, '1 1 1');
  y -= 22;

  if (!results || results.length === 0) {
    addRect(42, y, 511.28, 30, '0.98 0.99 1', '0.88 0.90 0.94');
    addText(56, y + 10, 10, 'No assessment records found for the selected filter.', false, '0.45 0.50 0.58');
  } else {
    results.slice(0, 22).forEach((r, idx) => {
      const pct = Math.min(100, Math.round((Number(r.score || 0) / Math.max(1, Number(r.maxScore || 100))) * 100));
      addRect(42, y, 511.28, 22, idx % 2 === 0 ? '0.98 0.99 1' : '1 1 1', '0.90 0.92 0.95');
      addText(50, y + 7, 8.5, String(r.studentName || '').slice(0, 24), true, '0.12 0.16 0.24');
      addText(185, y + 7, 8.5, String(r.term || ''), false, '0.28 0.34 0.42');
      addText(245, y + 7, 8.5, String(r.subject || '').slice(0, 24), false, '0.20 0.26 0.34');
      addText(380, y + 7, 8.5, `${r.score}/${r.maxScore}`, true, '0.12 0.16 0.24');
      addText(450, y + 7, 8.5, `${pct}%`, false, '0.20 0.26 0.34');
      addText(495, y + 7, 8.5, String(r.grade || '-'), true, '0.13 0.48 0.16');
      y -= 22;
    });
  }

  addLine(42, 78, 553.28, 78);
  addText(42, 62, 8.5, 'Computer-generated official report from JOIS LMS.', false, '0.45 0.50 0.58');

  return compilePdfDocument(cmds);
}

/** Generate valid PDF bytes for an Attendance Summary Report. */
export function buildAttendanceReportPdfBytes(
  students: Student[],
  logs: AttendanceLog[],
  title: string,
  subtitle: string,
  monthPrefix?: string
): Uint8Array {
  const cmds: string[] = [];
  const { addText, addRect, addLine } = pdfHelpers(cmds);

  addRect(0, 742, 595.28, 100, '0 0.231 0.478');
  addText(42, 798, 17, 'JUNIOR ODYSSEY INTERNATIONAL SCHOOL', true, '1 1 1');
  addText(42, 780, 9.5, 'Official Attendance Summary Report (Deduplicated)', false, '0.82 0.89 0.98');
  addText(42, 764, 9, `Generated: ${formatSchoolDate(new Date())}`, false, '0.82 0.89 0.98');

  addText(42, 706, 14, title, true, '0 0.231 0.478');
  addText(42, 688, 9.5, subtitle, false, '0.35 0.42 0.50');

  let y = 656;
  addRect(42, y, 511.28, 24, '0 0.231 0.478');
  addText(50, y + 8, 8.5, 'STUDENT', true, '1 1 1');
  addText(215, y + 8, 8.5, 'CLASS', true, '1 1 1');
  addText(315, y + 8, 8.5, 'SESSIONS', true, '1 1 1');
  addText(370, y + 8, 8.5, 'P / L / A', true, '1 1 1');
  addText(445, y + 8, 8.5, 'SPLIT', true, '1 1 1');
  addText(505, y + 8, 8.5, 'RATE', true, '1 1 1');
  y -= 22;

  students.slice(0, 22).forEach((s, idx) => {
    const bd = computeAttendanceBreakdown(logs, { studentId: s.id, monthPrefix });
    addRect(42, y, 511.28, 22, idx % 2 === 0 ? '0.98 0.99 1' : '1 1 1', '0.90 0.92 0.95');
    addText(50, y + 7, 8.5, String(s.name || '').slice(0, 26), true, '0.12 0.16 0.24');
    addText(215, y + 7, 8, String(s.program || '').slice(0, 16), false, '0.28 0.34 0.42');
    addText(325, y + 7, 8.5, String(bd.totalSessions), false, '0.20 0.26 0.34');
    addText(370, y + 7, 8, bd.hasData ? `${bd.presentCount} / ${bd.lateCount} / ${bd.absentCount}` : '-', false, '0.20 0.26 0.34');
    addText(445, y + 7, 7.5, bd.hasData ? `${bd.presentPct}/${bd.latePct}/${bd.absentPct}%` : '-', false, '0.28 0.34 0.42');
    addText(500, y + 7, 8, bd.hasData ? `${bd.attendanceRate}%` : 'No data', true, bd.hasData ? '0.13 0.48 0.16' : '0.45 0.50 0.58');
    y -= 22;
  });

  addLine(42, 78, 553.28, 78);
  addText(42, 62, 8, 'Policy: Present/Late/Absent are mutually exclusive (sum = 100%). Late counts toward attendance rate.', false, '0.45 0.50 0.58');

  return compilePdfDocument(cmds);
}

/**
 * Safely trigger a real file download from a Blob without premature URL revocation.
 * Throws if Blob creation fails or is empty so callers never show fake success toasts.
 */
export function triggerBlobDownload(blob: Blob, filename: string): string {
  if (!blob || blob.size === 0) {
    throw new Error('Generated document is empty.');
  }
  const safeName = String(filename || 'document.pdf').replace(/[<>:"/\\|?*]+/g, '_');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep Blob URL alive long enough for mobile Chrome / WebView download managers
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return url;
}

export function createPdfBlobUrl(bytes: Uint8Array): { blob: Blob; url: string } {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Generated PDF bytes are empty.');
  }
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  return { blob, url };
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  triggerBlobDownload(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}
