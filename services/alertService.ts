import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { View } from '../types';
import { authFetch, getAuthToken } from './persistence';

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
    realtimeService?: boolean;
    apiBaseUrl?: string;
    authToken?: string;
    userId?: string;
    role?: string;
  }): Promise<void>;
  markSeenFingerprints(options: { fingerprints: string[] }): Promise<void>;
  getPendingLaunchAction(): Promise<{ action: AlertTapAction | null }>;
  addListener(
    eventName: 'alertTapped',
    listenerFunc: (action: AlertTapAction) => void
  ): Promise<PluginListenerHandle>;
}

const JoisAlerts = registerPlugin<JoisAlertsPluginInterface>('JoisAlerts');

const SEEN_STORAGE_PREFIX = 'JOIS_SEEN_ALERTS_V1_';
const ALERTS_ENABLED_KEY = 'JOIS_ALERTS_ENABLED_V1';
const REALTIME_BG_KEY = 'JOIS_REALTIME_BG_V1';
const MAX_SEEN_CACHE = 250;

let memorySeenSet = new Set<string>();
let activeUserKey = '';

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isWebPushSupported(): boolean {
  if (isNativeAndroid()) return false;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function ensureWebPushSubscription(): Promise<boolean> {
  if (!isWebPushSupported() || !isAlertsEnabled()) return false;
  if (!getAuthToken()) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const registration = await navigator.serviceWorker.ready;
    if (!registration?.pushManager) return false;

    const keyRes = await authFetch('/api/push/vapid-public-key');
    if (!keyRes.ok) return false;
    const keyData = await keyRes.json().catch(() => null);
    const publicKey = keyData?.publicKey;
    if (!publicKey || typeof publicKey !== 'string') return false;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource
      });
    }

    const subJson = subscription.toJSON();
    if (!subJson?.endpoint || !subJson?.keys?.p256dh || !subJson?.keys?.auth) {
      return false;
    }

    const saveRes = await authFetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: subJson,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : ''
      })
    });
    return saveRes.ok;
  } catch {
    return false;
  }
}

export async function unsubscribeWebPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return;
    if (getAuthToken()) {
      await authFetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint })
      }).catch(() => {});
    }
    await subscription.unsubscribe().catch(() => {});
  } catch {}
}

export async function markServerNotificationsRead(fingerprints: string[]): Promise<void> {
  const valid = fingerprints.filter((f): f is string => typeof f === 'string' && f.length > 0);
  if (valid.length === 0 || !getAuthToken()) return;
  try {
    await authFetch('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprints: valid })
    });
  } catch {}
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

export function isRealtimeBackgroundEnabled(): boolean {
  try {
    const val = localStorage.getItem(REALTIME_BG_KEY);
    return val !== 'false';
  } catch {
    return true;
  }
}

export function setRealtimeBackgroundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(REALTIME_BG_KEY, enabled ? 'true' : 'false');
  } catch {}
}

let sharedAudioCtx: AudioContext | null = null;
export function playAlertChime(): void {
  if (!isAlertsEnabled() || typeof window === 'undefined') return;
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    const now = sharedAudioCtx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      if (!sharedAudioCtx) return;
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.07, now + idx * 0.09 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.16);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.17);
    });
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
  if (Notification.permission === 'granted') {
    await ensureWebPushSubscription().catch(() => false);
    return 'granted';
  }
  if (Notification.permission === 'denied') return 'denied';
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      await ensureWebPushSubscription().catch(() => false);
      return 'granted';
    }
    return 'denied';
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
      const reg = typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration().catch(() => undefined)
        : undefined;
      if (reg && typeof reg.showNotification === 'function') {
        const params = new URLSearchParams({ view, category });
        if (alert.senderId) params.set('senderId', alert.senderId);
        if (alert.senderName) params.set('senderName', alert.senderName);
        if (alert.senderRole) params.set('senderRole', alert.senderRole);
        await reg.showNotification(title, {
          body,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          tag: key || `jois-${Date.now()}`,
          data: {
            url: `/?${params.toString()}`,
            view,
            category,
            senderId: alert.senderId,
            senderName: alert.senderName,
            senderRole: alert.senderRole
          }
        });
        return true;
      }
      new Notification(title, {
        body,
        icon: '/icon-192.png',
        tag: key || undefined
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

export async function sendTestAlert(): Promise<boolean> {
  if (isWebPushSupported() && Notification.permission === 'granted' && isAlertsEnabled()) {
    const subscribed = await ensureWebPushSubscription().catch(() => false);
    if (subscribed) {
      try {
        const res = await authFetch('/api/push/test', { method: 'POST' });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data && data.sent > 0) {
            return true;
          }
        }
      } catch {}
    }
  }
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

  const envBase = ((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/$/, '');
  const apiBaseUrl = envBase || (typeof window !== 'undefined' ? window.location.origin : '');
  if (!apiBaseUrl) return;

  try {
    await JoisAlerts.configureBackgroundSync({
      enabled: isAlertsEnabled(),
      realtimeService: isRealtimeBackgroundEnabled(),
      apiBaseUrl,
      authToken: token,
      userId: String(user.id),
      role: String(role || '')
    });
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
