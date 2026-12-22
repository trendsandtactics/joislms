/**
 * Indian locale & school timezone formatting helpers.
 * Currency: ₹15,000
 * Date:     13 Dec 2026
 * Time:     10:30 AM
 */

export const SCHOOL_TIMEZONE = 'Asia/Kolkata';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Convert rupees (number/string) to integer paise safely without floating-point drift. */
export function toPaise(rupees: number | string | null | undefined): number {
  if (rupees === null || rupees === undefined || rupees === '') return 0;
  const num = Number(rupees);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

/** Convert integer paise back to rupees number (exact to 2 decimals). */
export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

/** Format rupee amount in consistent Indian format: ₹15,000 (or ₹15,000.50 when paise != 0). */
export function formatINR(rupees: number | string | null | undefined, options?: { showDecimals?: boolean }): string {
  const paise = toPaise(rupees);
  const absPaise = Math.abs(paise);
  const sign = paise < 0 ? '-' : '';
  const hasFraction = absPaise % 100 !== 0;
  const showDecimals = options?.showDecimals ?? hasFraction;
  const val = fromPaise(absPaise);
  return `${sign}₹${val.toLocaleString('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0
  })}`;
}

/** Format paise integer directly as Indian currency string. */
export function formatPaiseAsINR(paise: number, options?: { showDecimals?: boolean }): string {
  return formatINR(fromPaise(paise), options);
}

/** Return YYYY-MM-DD in Asia/Kolkata timezone (never shifts backward due to UTC conversion). */
export function getSchoolDateString(input: Date | string | number = new Date()): string {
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
      timeZone: SCHOOL_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format date as "13 Dec 2026". */
export function formatSchoolDate(value?: string | Date | null): string {
  if (!value) return '—';
  if (typeof value === 'string') {
    const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m && !value.includes('T')) {
      const monthIdx = parseInt(m[2], 10) - 1;
      const day = parseInt(m[3], 10);
      if (monthIdx >= 0 && monthIdx < 12) {
        return `${String(day).padStart(2, '0')} ${MONTHS_SHORT[monthIdx]} ${m[1]}`;
      }
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: SCHOOL_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }).formatToParts(date);
    const d = parts.find(p => p.type === 'day')?.value;
    const mo = parts.find(p => p.type === 'month')?.value;
    const y = parts.find(p => p.type === 'year')?.value;
    if (d && mo && y) return `${d} ${mo} ${y}`;
  } catch {}
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Format time as "10:30 AM". */
export function formatSchoolTime(value?: string | Date | null): string {
  if (!value) return '—';
  const normalized = typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value)
    ? value.replace(' ', 'T')
    : value;
  const date = normalized instanceof Date ? normalized : new Date(normalized);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return date.toLocaleTimeString('en-US', {
      timeZone: SCHOOL_TIMEZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  }
}

/** Format datetime as "13 Dec 2026, 10:30 AM". */
export function formatSchoolDateTime(value?: string | Date | null): string {
  if (!value) return '—';
  const d = formatSchoolDate(value);
  const t = formatSchoolTime(value);
  if (d === '—' || t === '—') return d;
  return `${d}, ${t}`;
}

/** Whole calendar days from dateA to dateB (dateB - dateA) using YYYY-MM-DD strings. */
export function diffCalendarDays(dateA: string, dateB: string): number {
  const a = getSchoolDateString(dateA);
  const b = getSchoolDateString(dateB);
  if (!a || !b) return 0;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const utcA = Date.UTC(ay, am - 1, ad);
  const utcB = Date.UTC(by, bm - 1, bd);
  return Math.round((utcB - utcA) / 86400000);
}

/** Derive academic year label (e.g. "2026-27") assuming Indian school year starts in April. */
export function getAcademicYearForDate(value?: string | Date | null): string {
  const ds = getSchoolDateString(value || new Date());
  if (!ds) return '2026-27';
  const [y, m] = ds.split('-').map(Number);
  const startYear = m >= 4 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** Escape HTML for safe print/export rendering. */
export function escapeHtml(unsafe: unknown): string {
  return String(unsafe ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Format CSV cell safely against spreadsheet formula injection. */
export function csvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}
