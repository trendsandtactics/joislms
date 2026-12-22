import {
  Student,
  Staff,
  Invoice,
  LeaveRequest,
  Notice,
  ChatMessage,
  Certificate,
  AttendanceRecord,
  AttendanceLog,
  Announcement,
  Homework,
  TimetableEntry,
  AssessmentResult,
  BusRoute,
  Camera
} from '../types';
import { cryptoService } from './cryptoService';

/**
 * PersistenceService handles authenticated database interactions via Remote MySQL Backend API (/api/*)
 * with encrypted in-memory & localStorage caching cleared on logout.
 */

const DB_KEY = 'EDUNEXUS_DATABASE';
const TOKEN_KEY = 'JOIS_AUTH_TOKEN';
const SESSION_KEY = 'JOIS_AUTH_SESSION';
const API_BASE = ((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/$/, '');

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

const MAX_FILE_SIZE_BYTES = 7 * 1024 * 1024; // 7MB

export const apiUrl = (path: string) => `${API_BASE}${path}`;

let inMemoryToken: string | null = null;

export function getAuthToken(): string | null {
  if (inMemoryToken) return inMemoryToken;
  try {
    const t = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
    if (t) {
      inMemoryToken = t;
      return t;
    }
  } catch {}
  return null;
}

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {}
}

export function clearAllClientData() {
  setAuthToken(null);
  cryptoService.clearSessionKey();
  try {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem(SESSION_KEY);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('JOIS_REALTIME_INBOX_V1_')) {
        localStorage.removeItem(k);
      }
    }
    sessionStorage.clear();
  } catch {}
}

export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: 'include'
  });

  if (response.status === 401 && !path.startsWith('/api/auth/login')) {
    const errBody = await response.clone().json().catch(() => null);
    clearAllClientData();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('jois:unauthorized', {
          detail: { reason: errBody?.error, code: errBody?.code }
        })
      );
    }
  }

  return response;
}

export interface DatabaseSchema {
  students: Student[];
  staff: Staff[];
  invoices: Invoice[];
  leaveRequests: LeaveRequest[];
  notices: Notice[];
  chats: ChatMessage[];
  certificates: Certificate[];
  attendanceRecords: AttendanceRecord[];
  attendanceLogs: AttendanceLog[];
  announcements: Announcement[];
  homework: Homework[];
  timetable: TimetableEntry[];
  results: AssessmentResult[];
  buses: BusRoute[];
  cameras: Camera[];
}

const EMPTY_DB: DatabaseSchema = {
  students: [],
  staff: [],
  invoices: [],
  leaveRequests: [],
  notices: [],
  chats: [],
  certificates: [],
  attendanceRecords: [],
  attendanceLogs: [],
  announcements: [],
  homework: [],
  timetable: [],
  results: [],
  buses: [],
  cameras: []
};

function stripSensitiveFieldsFromDb(db: DatabaseSchema): DatabaseSchema {
  const sanitized = { ...db };
  if (Array.isArray(sanitized.students)) {
    sanitized.students = sanitized.students.map((s: any) => {
      const { password, ...rest } = s || {};
      return rest;
    });
  }
  if (Array.isArray(sanitized.staff)) {
    sanitized.staff = sanitized.staff.map((s: any) => {
      const { password, ...rest } = s || {};
      return rest;
    });
  }
  return sanitized;
}

export const toCamelCase = (obj: any): any => {
  if (!obj || typeof obj !== 'object' || obj instanceof Date) return obj;
  if (Array.isArray(obj)) return obj.map(toCamelCase);

  const camelObj: any = {};
  for (const key in obj) {
    const camelKey = key.replace(/(_\w)/g, m => m[1].toUpperCase());
    let value = obj[key];

    if (typeof value === 'string' && (value.startsWith('{') || value.startsWith('['))) {
      try {
        value = JSON.parse(value);
      } catch (e) {}
    }

    if (value !== null && typeof value === 'object') {
      value = toCamelCase(value);
    }
    camelObj[camelKey] = value;
  }
  return camelObj;
};

class PersistenceService {
  private memoryCache: DatabaseSchema | null = null;

  clearCache() {
    this.memoryCache = null;
    try {
      localStorage.removeItem(DB_KEY);
    } catch {}
  }

  private async getLocalDB(): Promise<DatabaseSchema> {
    if (this.memoryCache) return this.memoryCache;
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return { ...EMPTY_DB };
      if (raw.startsWith('ENC_CACHE:v1:')) {
        const decrypted = await cryptoService.decryptCache(raw);
        if (!decrypted) return { ...EMPTY_DB };
        const parsed = { ...EMPTY_DB, ...JSON.parse(decrypted) };
        this.memoryCache = parsed;
        return parsed;
      }
      // Remove legacy plaintext cache immediately for privacy
      localStorage.removeItem(DB_KEY);
      return { ...EMPTY_DB };
    } catch {
      return { ...EMPTY_DB };
    }
  }

  private async saveLocalDB(db: DatabaseSchema) {
    const safeDb = stripSensitiveFieldsFromDb(db);
    this.memoryCache = safeDb;
    const json = JSON.stringify(safeDb);
    const encrypted = await cryptoService.encryptCache(json);
    if (!encrypted) return; // Never persist plaintext PII if encryption key is absent

    try {
      localStorage.setItem(DB_KEY, encrypted);
    } catch (e) {
      if (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
        try {
          const stripped = JSON.parse(json);
          ['students', 'staff'].forEach((col) => {
            if (Array.isArray(stripped[col])) {
              stripped[col] = stripped[col].map((item: any) => {
                if (item && item.image && typeof item.image === 'string' && item.image.length > 40000) {
                  return { ...item, image: '' };
                }
                return item;
              });
            }
          });
          const encStripped = await cryptoService.encryptCache(JSON.stringify(stripped));
          if (encStripped) localStorage.setItem(DB_KEY, encStripped);
        } catch (inner) {
          console.error('Unable to persist encrypted cache:', inner);
        }
      }
    }
  }

  async uploadFile(_bucket: string, _path: string, file: Blob | File): Promise<string> {
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new Error('File exceeds maximum allowed size of 7MB.');
    }
    const mime = (file.type || '').toLowerCase();
    if (mime && !ALLOWED_UPLOAD_MIMES.has(mime)) {
      throw new Error(`Unsupported or unsafe file type (${mime}).`);
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });

    // Server-side MIME & size verification
    const res = await authFetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileDataUrl: dataUrl })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'File validation failed');
    }
    const data = await res.json();
    return data.url || dataUrl;
  }

  async getAllStrict<K extends keyof DatabaseSchema>(collection: K): Promise<DatabaseSchema[K]> {
    if (!getAuthToken()) {
      throw new Error('Authentication required');
    }
    const res = await authFetch(`/api/${collection}`);
    if (res.status === 401) {
      throw new Error('Session expired. Please sign in again.');
    }
    if (res.status === 403) {
      return [] as any;
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error || `Failed to load ${String(collection)} (HTTP ${res.status})`);
    }
    const mysqlData = await res.json();
    if (!Array.isArray(mysqlData)) {
      throw new Error(`Invalid response format for ${String(collection)}`);
    }

    const freshLocal = ((await this.getLocalDB())[collection] || []) as any[];
    const remoteIds = new Set(mysqlData.map((item: any) => item.id));
    const localPending = freshLocal.filter((item: any) =>
      item && item.id && item._pendingSync && !remoteIds.has(item.id)
    );
    const merged = [...mysqlData, ...localPending];

    const dbLocal = await this.getLocalDB();
    dbLocal[collection] = merged as any;
    await this.saveLocalDB(dbLocal);
    return merged as any;
  }

  async getAll<K extends keyof DatabaseSchema>(collection: K): Promise<DatabaseSchema[K]> {
    if (!getAuthToken()) return [] as any;
    const local = ((await this.getLocalDB())[collection] || []) as any[];
    try {
      const res = await authFetch(`/api/${collection}`);
      if (res.status === 401 || res.status === 403) {
        return [] as any;
      }
      if (res.ok) {
        const mysqlData = await res.json();
        if (Array.isArray(mysqlData)) {
          const freshLocal = ((await this.getLocalDB())[collection] || []) as any[];
          const remoteIds = new Set(mysqlData.map((item: any) => item.id));

          const localPending = freshLocal.filter((item: any) =>
            item && item.id && item._pendingSync && !remoteIds.has(item.id)
          );

          for (const item of localPending) {
            const { _pendingSync, ...cleanItem } = item;
            authFetch(`/api/${collection}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cleanItem)
            }).catch(e => console.warn(`Background sync error for ${collection}:`, e));
          }

          const merged = [...mysqlData];
          for (const pItem of localPending) {
            const idx = merged.findIndex((m: any) => m.id === pItem.id);
            if (idx === -1) {
              merged.push(pItem);
            } else if (pItem._pendingSync) {
              merged[idx] = { ...merged[idx], ...pItem };
            }
          }

          const dbLocal = await this.getLocalDB();
          dbLocal[collection] = merged as any;
          await this.saveLocalDB(dbLocal);
          return merged as any;
        }
      }
    } catch (err) {
      console.warn(`API fetch failed for [${collection}], using encrypted local cache.`, err);
    }

    return (Array.isArray(local) ? local : []) as any;
  }

  async create<K extends keyof DatabaseSchema>(collection: K, item: any): Promise<void> {
    const itemForLocal = { ...item, _pendingSync: true };
    if (collection === 'students' || collection === 'staff') {
      delete itemForLocal.password;
    }

    const dbLocal = await this.getLocalDB();
    const list = (dbLocal[collection] || []) as any[];
    dbLocal[collection] = [...list.filter((i: any) => i.id !== item.id), itemForLocal] as any;
    await this.saveLocalDB(dbLocal);

    try {
      const res = await authFetch(`/api/${collection}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        // Remove rejected item from local cache on 4xx/5xx server rejection so it doesn't ghost
        const rollbackLocal = await this.getLocalDB();
        const rollbackList = (rollbackLocal[collection] || []) as any[];
        rollbackLocal[collection] = rollbackList.filter((i: any) => i.id !== item.id) as any;
        await this.saveLocalDB(rollbackLocal);
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const freshLocal = await this.getLocalDB();
      const freshList = (freshLocal[collection] || []) as any[];
      freshLocal[collection] = freshList.map((i: any) =>
        i.id === item.id ? { ...i, _pendingSync: false } : i
      ) as any;
      await this.saveLocalDB(freshLocal);
    } catch (err: any) {
      console.warn(`API create warning [${collection}]:`, err.message || err);
      throw err;
    }
  }

  async update<K extends keyof DatabaseSchema>(collection: K, id: string, updates: any): Promise<void> {
    const localUpdates = { ...updates };
    if (collection === 'students' || collection === 'staff') {
      delete localUpdates.password;
    }

    const dbLocal = await this.getLocalDB();
    const list = (dbLocal[collection] || []) as any[];
    const index = list.findIndex((item: any) => item.id === id);
    if (index !== -1) {
      list[index] = { ...list[index], ...localUpdates, _pendingSync: true };
      dbLocal[collection] = list as any;
      await this.saveLocalDB(dbLocal);
    }

    try {
      const { _pendingSync, ...cleanUpdates } = updates;
      const res = await authFetch(`/api/${collection}/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanUpdates)
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const freshLocal = await this.getLocalDB();
      const freshList = (freshLocal[collection] || []) as any[];
      freshLocal[collection] = freshList.map((i: any) =>
        i.id === id ? { ...i, _pendingSync: false } : i
      ) as any;
      await this.saveLocalDB(freshLocal);
    } catch (err: any) {
      console.warn(`API update warning [${collection}]:`, err.message || err);
      throw err;
    }
  }

  async delete<K extends keyof DatabaseSchema>(collection: K, id: string): Promise<void> {
    const dbLocal = await this.getLocalDB();
    const list = (dbLocal[collection] || []) as any[];
    dbLocal[collection] = list.filter((item: any) => item.id !== id) as any;
    await this.saveLocalDB(dbLocal);

    const res = await authFetch(`/api/${collection}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
  }

  async getChatMessages(participantA: string, participantB: string): Promise<ChatMessage[]> {
    try {
      const res = await authFetch(`/api/chats/thread?participantA=${encodeURIComponent(participantA)}&participantB=${encodeURIComponent(participantB)}`);
      if (res.status === 401 || res.status === 403) return [];
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) return data;
      }
    } catch (err) {
      console.warn('Failed to fetch chat messages from API, falling back to encrypted local cache:', err);
    }
    const allChats = await this.getAll('chats');
    return allChats
      .filter(c =>
        (c.senderId === participantA && c.receiverId === participantB) ||
        (c.senderId === participantB && c.receiverId === participantA)
      )
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  async getChatThreads(userId: string): Promise<any[]> {
    if (!userId) return [];
    try {
      const res = await authFetch(`/api/chats/threads/${encodeURIComponent(userId)}`);
      if (res.status === 401 || res.status === 403) return [];
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.every(t => Array.isArray(t?.participants))) {
          return data;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch chat threads from API, building from encrypted cache:', err);
    }

    const allChats = await this.getAll('chats');
    const threadsMap = new Map<string, any>();
    const sorted = [...allChats].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    for (const msg of sorted) {
      if (msg.senderId !== userId && msg.receiverId !== userId) continue;
      const partnerId = msg.senderId === userId ? msg.receiverId : msg.senderId;
      if (!partnerId || partnerId === 'ALL' || partnerId.startsWith('GROUP_')) continue;
      const threadId = [userId, partnerId].sort().join(':');
      if (!threadsMap.has(threadId)) {
        threadsMap.set(threadId, {
          threadId,
          participants: [userId, partnerId],
          lastMessage: msg,
          unreadCount: 0
        });
      }
      const thread = threadsMap.get(threadId);
      thread.lastMessage = msg;
      if (msg.receiverId === userId && !msg.isRead) {
        thread.unreadCount += 1;
      }
    }
    return Array.from(threadsMap.values());
  }

  async markChatThreadReadLocal(userId: string, partnerId: string): Promise<void> {
    if (!userId || !partnerId) return;
    try {
      const dbLocal = await this.getLocalDB();
      const chats = (dbLocal.chats || []) as any[];
      let changed = false;
      const updated = chats.map((m: any) => {
        if (m && m.senderId === partnerId && m.receiverId === userId && !m.isRead) {
          changed = true;
          return { ...m, isRead: true };
        }
        return m;
      });
      if (changed) {
        dbLocal.chats = updated as any;
        await this.saveLocalDB(dbLocal);
      }
    } catch {}
  }

  subscribe<K extends keyof DatabaseSchema>(
    collection: K,
    onInsert?: (payload: any) => void,
    _onUpdate?: (payload: any) => void,
    _onDelete?: (payload: any) => void
  ) {
    const interval = setInterval(async () => {
      const data = await this.getAll(collection);
      if (onInsert && Array.isArray(data) && data.length > 0) {
        onInsert(data[data.length - 1]);
      }
    }, 10000);

    return {
      unsubscribe: () => clearInterval(interval)
    };
  }

  getThreadChannel(_threadId: string) {
    return {
      on: (_event: string, _opts: any, _callback: any) => {},
      send: (_payload: any) => {},
      unsubscribe: () => {}
    };
  }

  async checkHealth(): Promise<{ mysqlConnected: boolean; database?: string; error?: string }> {
    try {
      const res = await authFetch('/api/health');
      if (res.ok) {
        const data = await res.json();
        return {
          mysqlConnected: Boolean(data.dbConnected),
          database: data.database,
          error: !data.dbConnected ? (data.error || data.errorCode) : undefined
        };
      }
      return { mysqlConnected: false, error: `HTTP ${res.status}` };
    } catch (err: any) {
      return { mysqlConnected: false, error: err.message || 'Server unreachable' };
    }
  }

  isConnected(): boolean {
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }

  async recordInvoicePayment(
    invoiceId: string,
    payload: {
      amount: number;
      method: 'Cash' | 'Online' | 'Cheque' | 'UPI' | 'Card' | 'NetBanking';
      idempotencyKey: string;
      transactionRef?: string;
      notes?: string;
    }
  ): Promise<any> {
    const res = await authFetch(`/api/invoices/${encodeURIComponent(invoiceId)}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Payment failed (HTTP ${res.status})`);
    }
    return data;
  }

  async refundInvoice(invoiceId: string, payload: { amount: number; reason: string }): Promise<any> {
    const res = await authFetch(`/api/invoices/${encodeURIComponent(invoiceId)}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Refund failed (HTTP ${res.status})`);
    }
    return data;
  }

  async getFinanceReconciliation(): Promise<any> {
    const res = await authFetch('/api/finance/reconciliation');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async getAttendanceReconciliation(): Promise<any> {
    const res = await authFetch('/api/attendance/reconciliation');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async getAuditLogs(limit = 30): Promise<any[]> {
    const res = await authFetch(`/api/audit-logs?limit=${encodeURIComponent(String(limit))}`);
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.items) ? data.items : [];
  }
}

export const db = new PersistenceService();
