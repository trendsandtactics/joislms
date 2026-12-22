import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { View } from '../types';
import { getAuthToken } from './persistence';

export type AlertPermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export type JoisAlertCategory =
  | 'chat'
  | 'announcement'
  | 'leave'
  | 'academics'
  | 'attendance'
  | 'document'
  | 'finance'
  | 'transport';

export interface AlertPayload {
  id: string;
  fingerprint?: string;
  title: string;
  body?: string;
  category?: JoisAlertCategory | string;
  view?: View | string;
  senderId?: string;
  senderName?: string;
  senderRole?: string;
  timestamp?: string;
}

export interface AlertTapAction {
  id?: string;
  view?: string;
  category?: string;
  senderId?: string;
  senderName?: string;
  senderRole?: string;
}

interface JoisAlertsPluginInterface {
  checkPermissions(): Promise<{ notifications: AlertPermissionState }>;
  requestPermissions(): Promise<{ notifications: AlertPermissionState }>;
  notify(options: {
    id: string;
    title: string;
    body: string;
    category: string;
    view: string;
    senderId?: string;
    senderName?: string;
    senderRole?: string;
  }): Promise<{ shown: boolean }>;
  configureBackgroundSync(options: {
    enabled: boolean;
    realtimeEnabled?: boolean;
    apiBaseUrl?: string;
    authToken?: string;
    userId?: string;
    role?: string;
  }): Promise<void>;
  setAppVisibility(options: { foreground: boolean }): Promise<void>;
  markSeenFingerprints(options: { fingerprints: string[] }): Promise<void>;
  getPendingLaunchAction(): Promise<{ action: AlertTapAction | null }>;
  addListener(
    eventName: 'alertTapped',
    listenerFunc: (action: AlertTapAction) => void
  ): Promise<PluginListenerHandle>;
}

const JoisAlerts = registerPlugin<JoisAlertsPluginInterface>('JoisAlerts');

const SEEN_STORAGE_PREFIX = 'JOIS_SEEN_ALERTS_V1_';
const INBOX_STORAGE_PREFIX = 'JOIS_REALTIME_INBOX_V1_';
const ALERTS_ENABLED_KEY = 'JOIS_ALERTS_ENABLED_V1';
const DEFAULT_ANDROID_API_BASE = 'https://joislms.vercel.app';
const MAX_SEEN_CACHE = 250;

export function getRealtimeInboxKey(userId?: string): string {
  return `${INBOX_STORAGE_PREFIX}${userId || activeUserKey || 'default'}`;
}

export function clearRealtimeInbox(userId?: string): void {
  try {
    if (userId) {
      localStorage.removeItem(`${INBOX_STORAGE_PREFIX}${userId}`);
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(INBOX_STORAGE_PREFIX)) {
          localStorage.removeItem(k);
        }
      }
    }
  } catch {}
}

export function resolveNotificationApiBaseUrl(): string {
  const envBase = ((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/$/, '');
  if (envBase) return envBase;
  if (isNativeAndroid()) return DEFAULT_ANDROID_API_BASE;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (origin && !/^https?:\/\/localhost(?::\d+)?$/i.test(origin)) {
    return origin;
  }
  return DEFAULT_ANDROID_API_BASE;
}

let memorySeenSet = new Set<string>();
let activeUserKey = '';

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isAlertsEnabled(): boolean {
  try {
    const val = localStorage.getItem(ALERTS_ENABLED_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

export function setAlertsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ALERTS_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {}
}

function getSeenStorageKey(userId?: string): string {
  return `${SEEN_STORAGE_PREFIX}${userId || activeUserKey || 'default'}`;
}

export function initAlertTrackerForUser(userId?: string): void {
  activeUserKey = userId || 'default';
  memorySeenSet = new Set<string>();
  try {
    const raw = localStorage.getItem(getSeenStorageKey(activeUserKey));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memorySeenSet = new Set(parsed.filter((x) => typeof x === 'string'));
      }
    }
  } catch {}
}

export function hasSeenAlert(fingerprint?: string): boolean {
  if (!fingerprint) return false;
  return memorySeenSet.has(fingerprint);
}

export function hasSeededAlertsForUser(userId?: string): boolean {
  try {
    const raw = localStorage.getItem(getSeenStorageKey(userId));
    return Boolean(raw);
  } catch {
    return memorySeenSet.size > 0;
  }
}

export function markAlertsSeen(fingerprints: string[], userId?: string): void {
  const valid = fingerprints.filter((f): f is string => typeof f === 'string' && f.length > 0);
  if (valid.length === 0) {
    // Ensure storage key exists even if feed was empty on first seed
    try {
      const key = getSeenStorageKey(userId);
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, JSON.stringify([]));
      }
    } catch {}
    return;
  }

  for (const fp of valid) {
    memorySeenSet.add(fp);
  }
  const trimmed = Array.from(memorySeenSet).slice(-MAX_SEEN_CACHE);
  memorySeenSet = new Set(trimmed);
  try {
    localStorage.setItem(getSeenStorageKey(userId), JSON.stringify(trimmed));
  } catch {}

  if (isNativeAndroid()) {
    JoisAlerts.markSeenFingerprints({ fingerprints: valid }).catch(() => {});
  }
}

export async function getAlertPermissionState(): Promise<AlertPermissionState> {
  if (isNativeAndroid()) {
    try {
      const res = await JoisAlerts.checkPermissions();
      return res?.notifications || 'prompt';
    } catch {
      return 'prompt';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  return 'prompt';
}

export async function requestAlertPermission(): Promise<AlertPermissionState> {
  if (isNativeAndroid()) {
    try {
      const current = await JoisAlerts.checkPermissions();
      if (current?.notifications === 'granted') return 'granted';
      const res = await JoisAlerts.requestPermissions();
      return res?.notifications || 'denied';
    } catch {
      return 'denied';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const perm = await Notification.requestPermission();
    return perm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function triggerDeviceAlert(alert: AlertPayload, options?: { force?: boolean }): Promise<boolean> {
  const key = alert.fingerprint || alert.id;
  if (!options?.force) {
    if (key && hasSeenAlert(key)) {
      return false;
    }
    if (key) {
      markAlertsSeen([key]);
    }
  }

  if (!isAlertsEnabled()) {
    return false;
  }

  const title = alert.title || 'JOIS LMS Update';
  const body = alert.body || 'Tap to open JOIS LMS';
  const category = String(alert.category || 'announcement');
  const view = String(alert.view || View.DASHBOARD);

  if (isNativeAndroid()) {
    try {
      const res = await JoisAlerts.notify({
        id: key || `alert-${Date.now()}`,
        title,
        body,
        category,
        view,
        senderId: alert.senderId,
        senderName: alert.senderName,
        senderRole: alert.senderRole
      });
      return Boolean(res?.shown);
    } catch {
      return false;
    }
  }

  if (
    typeof document !== 'undefined' &&
    (options?.force || document.hidden) &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted'
  ) {
    try {
      new Notification(title, {
        body,
        icon: '/icon-192.png'
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function sendTestAlert(): Promise<boolean> {
  return triggerDeviceAlert(
    {
      id: `test-${Date.now()}`,
      title: 'JOIS Alerts Active',
      body: 'You will receive instant alerts for messages, announcements, leave approvals, and academic updates.',
      category: 'announcement',
      view: View.DASHBOARD
    },
    { force: true }
  );
}

export async function syncAndroidBackgroundSession(user: any, role: string): Promise<void> {
  if (!isNativeAndroid()) return;
  const token = getAuthToken();
  if (!token || !user?.id) return;

  const apiBaseUrl = resolveNotificationApiBaseUrl();
  if (!apiBaseUrl) return;

  try {
    await JoisAlerts.configureBackgroundSync({
      enabled: isAlertsEnabled(),
      realtimeEnabled: true,
      apiBaseUrl,
      authToken: token,
      userId: String(user.id),
      role: String(role || '')
    });
  } catch {}
}

export async function setAndroidAppVisibility(foreground: boolean): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await JoisAlerts.setAppVisibility({ foreground });
  } catch {}
}

export async function clearAndroidBackgroundSession(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await JoisAlerts.configureBackgroundSync({ enabled: false });
  } catch {}
}

export async function listenForAlertTaps(
  onTap: (action: AlertTapAction) => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};

  let handle: PluginListenerHandle | null = null;
  let active = true;

  try {
    const pending = await JoisAlerts.getPendingLaunchAction();
    if (active && pending?.action) {
      onTap(pending.action);
    }
  } catch {}

  try {
    handle = await JoisAlerts.addListener('alertTapped', (action) => {
      if (active && action) {
        onTap(action);
      }
    });
  } catch {}

  return () => {
    active = false;
    handle?.remove().catch(() => {});
  };
}
