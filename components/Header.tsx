import React, { useState, useEffect, useRef, useMemo } from 'react';
import { UserRole, View, Student, Staff } from '../types';
import {
  Bell,
  Search,
  Menu,
  X,
  LogOut,
  Key,
  Save,
  Loader2,
  Eye,
  EyeOff,
  WifiOff,
  Megaphone,
  CalendarDays,
  ChevronRight,
  MessageSquare,
  GraduationCap,
  CalendarCheck,
  FileText,
  CreditCard,
  Bus,
  BellRing
} from 'lucide-react';
import { authFetch, db, getAuthToken } from '../services/persistence';
import { JOIS_LOCAL_LOGO } from '../data/mockData';
import { ToastType } from './Toast';
import {
  AlertPermissionState,
  getAlertPermissionState,
  hasSeededAlertsForUser,
  hasSeenAlert,
  initAlertTrackerForUser,
  isAlertsEnabled,
  markAlertsSeen,
  markServerNotificationsRead,
  playAlertChime,
  requestAlertPermission,
  setAlertsEnabled,
  syncAndroidBackgroundSession,
  triggerDeviceAlert
} from '../services/alertService';

interface NotificationItem {
  id: string;
  fingerprint?: string;
  title: string;
  subtitle: string;
  view: View;
  type: 'announcement' | 'leave' | 'academics' | 'attendance' | 'document' | 'chat' | 'finance' | 'transport';
  timestamp?: string;
  unread?: boolean;
  senderId?: string;
  senderName?: string;
  senderRole?: string;
}

interface HeaderProps {
  role: UserRole;
  baseRole: UserRole;
  currentView: View;
  allowedViews?: View[];
  setRole: (role: UserRole) => void;
  currentUser: any;
  onUpdateUser?: (updates: any) => void;
  onPermissionsUpdated?: (permissions: Record<UserRole, View[]>) => void;
  toggleMobileMenu: () => void;
  onLogout?: () => void;
  onNavigate?: (view: View) => void;
  showToast?: (title: string, type: ToastType, description?: string, onClick?: () => void, actionLabel?: string) => void;
  isOnline?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  role,
  baseRole,
  currentView,
  allowedViews,
  currentUser,
  onUpdateUser,
  onPermissionsUpdated,
  toggleMobileMenu,
  onLogout,
  onNavigate,
  showToast,
  isOnline = true
}) => {
  const [showProfile, setShowProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [searchData, setSearchData] = useState<{ students: Student[]; staff: Staff[] }>({ students: [], staff: [] });
  const searchRef = useRef<HTMLDivElement>(null);

  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => {
    try {
      const raw = localStorage.getItem(`JOIS_REALTIME_INBOX_V1_${currentUser?.id || 'default'}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 25) : [];
    } catch {
      return [];
    }
  });
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [alertPerm, setAlertPerm] = useState<AlertPermissionState>('prompt');
  const [pushBannerDismissed, setPushBannerDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('JOIS_PUSH_BANNER_DISMISSED') === 'true';
    } catch {
      return false;
    }
  });
  const notifRef = useRef<HTMLDivElement>(null);

  const getLocalReadSet = (userId?: string): Set<string> => {
    try {
      const raw = localStorage.getItem(`JOIS_READ_ALERTS_V1_${userId || currentUser?.id || 'default'}`);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
    } catch {
      return new Set();
    }
  };

  const persistLocalRead = (fps: string[], userId?: string) => {
    const valid = fps.filter((f): f is string => typeof f === 'string' && f.length > 0);
    if (valid.length === 0) return;
    const set = getLocalReadSet(userId);
    for (const fp of valid) set.add(fp);
    const trimmed = Array.from(set).slice(-300);
    try {
      localStorage.setItem(`JOIS_READ_ALERTS_V1_${userId || currentUser?.id || 'default'}`, JSON.stringify(trimmed));
    } catch {}
    markServerNotificationsRead(valid);
  };

  useEffect(() => {
    initAlertTrackerForUser(currentUser?.id);
    getAlertPermissionState().then(setAlertPerm).catch(() => {});
    try {
      const raw = localStorage.getItem(`JOIS_REALTIME_INBOX_V1_${currentUser?.id || 'default'}`);
      const parsed = raw ? JSON.parse(raw) : [];
      setNotifications(Array.isArray(parsed) ? parsed.slice(0, 25) : []);
    } catch {
      setNotifications([]);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    try {
      localStorage.setItem(`JOIS_REALTIME_INBOX_V1_${currentUser?.id || 'default'}`, JSON.stringify(notifications.slice(0, 25)));
    } catch {}
  }, [notifications, currentUser?.id]);

  const handleEnableAlerts = async () => {
    setAlertsEnabled(true);
    const next = await requestAlertPermission();
    setAlertPerm(next);
    if (next === 'granted') {
      if (currentUser) {
        await syncAndroidBackgroundSession(currentUser, role);
      }
      setPushBannerDismissed(true);
      showToast?.('Push & In-App Alerts Enabled', 'success', 'You will receive instant notifications for messages, announcements, leaves & academic updates.');
    } else if (next === 'denied') {
      showToast?.('Permission Blocked', 'info', 'Enable notifications for JOIS LMS in your browser or device Settings.');
    }
  };

  const dismissPushBanner = () => {
    setPushBannerDismissed(true);
    try {
      sessionStorage.setItem('JOIS_PUSH_BANNER_DISMISSED', 'true');
    } catch {}
  };

  useEffect(() => {
    const loadQuickData = async () => {
      try {
        const [students, staff] = await Promise.all([
          db.getAll('students').catch(() => []),
          db.getAll('staff').catch(() => [])
        ]);
        setSearchData({ students: students || [], staff: staff || [] });
      } catch {}
    };
    loadQuickData();
  }, [role]);

  // Real-Time SSE Notification Stream + Reliable Feed Polling (Android / Serverless)
  useEffect(() => {
    const token = getAuthToken();
    if (!token || !isOnline) {
      setIsLiveConnected(false);
      return;
    }

    let cancelled = false;
    let controller = new AbortController();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let feedTimer: ReturnType<typeof setInterval> | null = null;
    let sseConnected = false;
    let serverMode: 'realtime' | 'serverless' = 'realtime';

    const resolveView = (raw?: string): View => {
      const values = Object.values(View) as string[];
      if (raw && values.includes(raw)) return raw as View;
      return View.DASHBOARD;
    };

    const buildNoteFromPayload = (payload: any): NotificationItem => {
      const targetView = resolveView(payload.view);
      return {
        id: payload.id || payload.fingerprint || `live-${Date.now()}`,
        fingerprint: payload.fingerprint || payload.id,
        title: payload.category === 'chat' && !String(payload.title || '').startsWith('Message from ')
          ? `Message from ${payload.title}`
          : payload.title,
        subtitle: payload.subtitle || '',
        view: targetView,
        type: (payload.category || 'announcement') as NotificationItem['type'],
        timestamp: payload.timestamp,
        unread: true,
        senderId: payload.senderId,
        senderName: payload.senderName,
        senderRole: payload.senderRole
      };
    };

    const openNotificationTarget = (note: NotificationItem) => {
      const fp = note.fingerprint || note.id;
      setNotifications(prev => prev.map(item => (item.id === note.id || (fp && item.fingerprint === fp)) ? { ...item, unread: false } : item));
      if (fp) persistLocalRead([fp], currentUser?.id);
      if (!allowedViews || allowedViews.includes(note.view)) {
        onNavigate?.(note.view);
        if (note.type === 'chat' && note.senderId) {
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('jois:open-chat', {
              detail: { id: note.senderId, name: note.senderName || note.title, role: note.senderRole || 'User' }
            }));
          }, 50);
        }
      }
    };

    const deliverIncomingAlert = (payload: any, notifyDevice: boolean) => {
      if (!payload?.title) return;
      const fp = payload.fingerprint || payload.id;
      if (fp && hasSeenAlert(fp)) return;

      const newNote = buildNoteFromPayload(payload);
      setNotifications(prev => [newNote, ...prev.filter(n => n.id !== newNote.id && (!fp || n.fingerprint !== fp))].slice(0, 25));

      if (notifyDevice) {
        showToast?.(
          newNote.title,
          'info',
          newNote.subtitle,
          () => openNotificationTarget(newNote),
          'View'
        );
        playAlertChime();
        triggerDeviceAlert({
          id: newNote.id,
          fingerprint: fp,
          title: newNote.title,
          body: newNote.subtitle,
          category: newNote.type,
          view: newNote.view,
          senderId: newNote.senderId,
          senderName: newNote.senderName,
          senderRole: newNote.senderRole,
          timestamp: newNote.timestamp
        });
      } else if (fp) {
        markAlertsSeen([fp], currentUser?.id);
      }
    };

    const pollFeed = async () => {
      if (cancelled) return;
      try {
        const res = await authFetch('/api/notifications/feed?limit=25');
        if (!res.ok) return;
        const data = await res.json();
        if (data?.mode === 'serverless' || data?.mode === 'realtime') {
          serverMode = data.mode;
        }
        const items = Array.isArray(data?.items) ? data.items : [];
        const localReadSet = getLocalReadSet(currentUser?.id);
        const alreadySeeded = hasSeededAlertsForUser(currentUser?.id);

        if (!alreadySeeded) {
          // Record existing historical event fingerprints as baseline so only new real-time notifications appear
          const allFps = items.map((it: any) => it.fingerprint || it.id).filter(Boolean);
          markAlertsSeen(allFps, currentUser?.id);
          return;
        }

        // Sync read state for notifications already in the live inbox
        setNotifications(prev =>
          prev.map(n => {
            const fp = n.fingerprint || n.id;
            const feedItem = items.find((it: any) => (it.fingerprint || it.id) === fp);
            const isRead = Boolean(feedItem?.read) || (fp ? localReadSet.has(fp) : false);
            return isRead && n.unread ? { ...n, unread: false } : n;
          })
        );

        let detectedNew = false;
        for (const item of [...items].reverse()) {
          const fp = item.fingerprint || item.id;
          if (!fp || hasSeenAlert(fp)) continue;
          detectedNew = true;
          window.dispatchEvent(new CustomEvent('jois:realtime', { detail: { eventName: 'notification', payload: item } }));
          deliverIncomingAlert(item, true);
        }
        if (detectedNew) {
          getAlertPermissionState().then(setAlertPerm).catch(() => {});
        }
      } catch {}
    };

    const connectStream = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await authFetch('/api/notifications/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal
        });
        if (!res.ok || !res.body) {
          sseConnected = false;
          setIsLiveConnected(false);
          if (!cancelled) reconnectTimer = setTimeout(connectStream, 5000);
          return;
        }
        sseConnected = true;
        setIsLiveConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith(':')) continue;
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length === 0) continue;
            try {
              const payload = JSON.parse(dataLines.join('\n'));
              if (eventName === 'connected') {
                if (payload?.mode === 'serverless' || payload?.mode === 'realtime') {
                  serverMode = payload.mode;
                }
                continue;
              }
              window.dispatchEvent(new CustomEvent('jois:realtime', { detail: { eventName, payload } }));
              if (eventName === 'permissions_updated' && payload.permissions) {
                onPermissionsUpdated?.(payload.permissions);
                continue;
              }
              if (eventName === 'chat_read') {
                const partnerId = payload.receiverId || payload.partnerId;
                if (partnerId) {
                  setNotifications(prev =>
                    prev.map(n => (n.type === 'chat' && n.senderId === partnerId ? { ...n, unread: false } : n))
                  );
                }
                continue;
              }
              if (eventName === 'notification' && payload.title) {
                deliverIncomingAlert(payload, true);
              }
            } catch {}
          }
        }
      } catch {
        sseConnected = false;
        setIsLiveConnected(false);
      }

      if (!cancelled) {
        sseConnected = false;
        setIsLiveConnected(false);
        reconnectTimer = setTimeout(connectStream, 5000);
      }
    };

    pollFeed();
    connectStream();

    let tick = 0;
    feedTimer = setInterval(() => {
      tick += 1;
      // Fast 4s real-time sync on serverless / disconnected SSE; 20s safety poll when stateful SSE is live
      const fastPoll = !sseConnected || serverMode === 'serverless';
      if (fastPoll || tick % 5 === 0) {
        pollFeed();
      }
    }, 4000);

    const handleVisibilityOrOnline = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        pollFeed();
      }
    };
    const handlePushReceived = () => {
      pollFeed();
    };
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    window.addEventListener('online', handleVisibilityOrOnline);
    window.addEventListener('jois:push-received', handlePushReceived);

    return () => {
      cancelled = true;
      sseConnected = false;
      setIsLiveConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (feedTimer) clearInterval(feedTimer);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      window.removeEventListener('online', handleVisibilityOrOnline);
      window.removeEventListener('jois:push-received', handlePushReceived);
      controller.abort();
    };
  }, [currentUser?.id, role, isOnline]);

  useEffect(() => {
    const handleLocalChatRead = (e: Event) => {
      const partnerId = (e as CustomEvent)?.detail?.partnerId;
      if (!partnerId) return;
      setNotifications(prev =>
        prev.map(n => (n.type === 'chat' && n.senderId === partnerId ? { ...n, unread: false } : n))
      );
    };
    window.addEventListener('jois:chat-read', handleLocalChatRead);
    return () => window.removeEventListener('jois:chat-read', handleLocalChatRead);
  }, []);

  const unreadCount = useMemo(() => notifications.filter(n => n.unread).length, [notifications]);

  const markAllNotificationsRead = () => {
    const fps = notifications.map(n => n.fingerprint || n.id).filter((f): f is string => Boolean(f));
    persistLocalRead(fps, currentUser?.id);
    setNotifications(prev => prev.map(n => ({ ...n, unread: false })));
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: { id: string; label: string; sub: string; view: View }[] = [];
    const isAllowed = (v: View) => !allowedViews || allowedViews.includes(v);

    Object.values(View)
      .filter(v => isAllowed(v) && v.toLowerCase().includes(q))
      .forEach(v => results.push({ id: `view-${v}`, label: v, sub: 'Open Section', view: v }));

    if ((role === UserRole.ADMIN || role === UserRole.FOUNDER || role === UserRole.TEACHER) && isAllowed(View.STUDENTS)) {
      searchData.students
        .filter(s => s.name?.toLowerCase().includes(q) || s.id?.toLowerCase().includes(q))
        .slice(0, 4)
        .forEach(s => results.push({ id: `stu-${s.id}`, label: s.name, sub: `Student • ${s.program}`, view: View.STUDENTS }));
    }

    if ((role === UserRole.ADMIN || role === UserRole.FOUNDER) && isAllowed(View.STAFF)) {
      searchData.staff
        .filter(st => st.name?.toLowerCase().includes(q) || st.id?.toLowerCase().includes(q))
        .slice(0, 3)
        .forEach(st => results.push({ id: `stf-${st.id}`, label: st.name, sub: `Staff • ${st.role}`, view: View.STAFF }));
    }

    return results.slice(0, 8);
  }, [searchQuery, searchData, role, allowedViews]);

  const handleUpdatePassword = async () => {
    if (!newPassword || newPassword.length < 8) {
      showToast?.('Invalid Password', 'error', 'Password must be at least 8 characters.');
      return;
    }

    if (!currentUser?.id) {
      showToast?.('Account Error', 'error', 'No active user ID found for this session.');
      return;
    }

    setIsUpdating(true);
    try {
      const res = await authFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast?.('Update Failed', 'error', data.error || 'Could not update password.');
        return;
      }

      showToast?.('Password Updated', 'success', 'Your login password has been securely updated.');
      setCurrentPassword('');
      setNewPassword('');
    } catch {
      showToast?.('Update Failed', 'error', 'Could not update password.');
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-40 safe-top shrink-0">
      <div className="h-[2.5px] w-full jois-gradient-bar" />
      <div className="h-16 flex items-center justify-between px-3 sm:px-4 md:px-6 gap-2">
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <button
            onClick={toggleMobileMenu}
            aria-label="Toggle navigation menu"
            className="md:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-xl active:scale-95 shrink-0"
          >
            <Menu className="w-6 h-6" />
          </button>

          {/* Mobile Brand & Active View Title */}
          <div className="flex items-center gap-2.5 sm:hidden min-w-0">
            <img src={JOIS_LOCAL_LOGO} alt="JOIS" className="w-10 h-10 rounded-xl object-contain shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-black text-slate-900 leading-tight truncate">{currentView}</p>
              <p className="text-[11px] font-bold text-blue-600 uppercase tracking-wider mt-0.5 leading-none truncate">{role}</p>
            </div>
          </div>

          {/* Desktop/Tablet Search */}
          <div ref={searchRef} className="relative hidden sm:block w-64 md:w-80">
            <div className="flex items-center bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 focus-within:bg-white focus-within:border-blue-500 transition-all">
              <Search className="w-4 h-4 text-slate-400 mr-2 shrink-0" aria-hidden="true" />
              <input
                type="search"
                placeholder="Search views, students, staff..."
                aria-label="Global search"
                value={searchQuery}
                onFocus={() => setShowSearchDropdown(true)}
                onChange={(e) => { setSearchQuery(e.target.value); setShowSearchDropdown(true); }}
                className="bg-transparent border-none outline-none text-[13px] font-medium text-slate-900 w-full placeholder-slate-400 shadow-none"
              />
            </div>

            {showSearchDropdown && searchQuery.trim() && (
              <div className="absolute left-0 right-0 mt-2 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden z-50">
                {searchResults.length === 0 ? (
                  <div className="p-4 text-xs text-slate-400 text-center font-medium">No matches found</div>
                ) : (
                  searchResults.map(res => (
                    <button
                      key={res.id}
                      onClick={() => {
                        onNavigate?.(res.view);
                        setShowSearchDropdown(false);
                        setSearchQuery('');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between border-b border-slate-50 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{res.label}</p>
                        <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{res.sub}</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3">
          {!isOnline && (
            <span className="flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[9px] font-bold uppercase tracking-wider">
              <WifiOff className="w-3 h-3" /> Offline
            </span>
          )}

          {/* Mobile Search Toggle */}
          <button
            type="button"
            onClick={() => setMobileSearchOpen(prev => !prev)}
            aria-label="Search app"
            className="sm:hidden p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl"
          >
            {mobileSearchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>

          <div ref={notifRef} className="relative">
            <button
              onClick={() => setShowNotifications(prev => !prev)}
              aria-label="Notifications"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl relative"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 ? (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-rose-500 text-white text-[10px] font-black rounded-full border-2 border-white flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              ) : notifications.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-blue-500 rounded-full border-2 border-white"></span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 mt-2 w-72 sm:w-80 max-w-[92vw] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider">Notifications</span>
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase ${
                      isLiveConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${isLiveConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                      {isLiveConnected ? 'Live' : 'Sync'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-[10px] font-bold text-blue-600 hover:underline"
                      >
                        Mark read
                      </button>
                    )}
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const fps = notifications.map(n => n.fingerprint || n.id).filter((f): f is string => Boolean(f));
                          persistLocalRead(fps, currentUser?.id);
                          setNotifications([]);
                        }}
                        className="text-[10px] font-bold text-slate-400 hover:text-rose-500"
                      >
                        Clear
                      </button>
                    )}
                    <span className="text-[10px] font-bold text-slate-400">{notifications.length}</span>
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-50">
                  {alertPerm !== 'granted' && alertPerm !== 'unsupported' && (
                    <div className="p-3 bg-blue-50/80 border-b border-blue-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <BellRing className="w-4 h-4 text-blue-600 shrink-0" />
                        <p className="text-[11px] font-bold text-blue-900 truncate">
                          {alertPerm === 'denied' ? 'Notifications blocked in settings' : 'Enable phone alert popups'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleEnableAlerts}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider shrink-0 hover:bg-blue-700"
                      >
                        Enable
                      </button>
                    </div>
                  )}
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 font-medium">All caught up!</div>
                  ) : (
                    notifications.map(n => {
                      const iconBadge = (() => {
                        switch (n.type) {
                          case 'chat': return { cls: 'bg-indigo-50 text-indigo-600', icon: <MessageSquare className="w-4 h-4" /> };
                          case 'leave': return { cls: 'bg-amber-50 text-amber-600', icon: <CalendarDays className="w-4 h-4" /> };
                          case 'academics': return { cls: 'bg-emerald-50 text-emerald-600', icon: <GraduationCap className="w-4 h-4" /> };
                          case 'attendance': return { cls: 'bg-cyan-50 text-cyan-600', icon: <CalendarCheck className="w-4 h-4" /> };
                          case 'document': return { cls: 'bg-purple-50 text-purple-600', icon: <FileText className="w-4 h-4" /> };
                          case 'finance': return { cls: 'bg-rose-50 text-rose-600', icon: <CreditCard className="w-4 h-4" /> };
                          case 'transport': return { cls: 'bg-orange-50 text-orange-600', icon: <Bus className="w-4 h-4" /> };
                          default: return { cls: 'bg-blue-50 text-blue-600', icon: <Megaphone className="w-4 h-4" /> };
                        }
                      })();
                      return (
                        <button
                          key={n.id}
                          onClick={() => {
                            const fp = n.fingerprint || n.id;
                            if (fp) persistLocalRead([fp], currentUser?.id);
                            setNotifications(prev => prev.map(item => item.id === n.id ? { ...item, unread: false } : item));
                            if (!allowedViews || allowedViews.includes(n.view)) {
                              onNavigate?.(n.view);
                              if (n.type === 'chat' && n.senderId) {
                                setTimeout(() => {
                                  window.dispatchEvent(new CustomEvent('jois:open-chat', {
                                    detail: { id: n.senderId, name: n.senderName || n.title, role: n.senderRole || 'User' }
                                  }));
                                }, 50);
                              }
                            }
                            setShowNotifications(false);
                          }}
                          className={`w-full p-3.5 text-left hover:bg-slate-50 flex items-start gap-3 transition-colors ${n.unread ? 'bg-blue-50/40' : ''}`}
                        >
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconBadge.cls}`}>
                            {iconBadge.icon}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <p className="text-xs font-bold text-slate-900 truncate">{n.title}</p>
                              {n.unread && <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />}
                            </div>
                            <p className="text-[10px] font-medium text-slate-400 mt-0.5 truncate">{n.subtitle}</p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowProfile(true)}
            aria-label="Open account profile"
            className="flex items-center gap-2.5 pl-2 sm:pl-4 border-l border-slate-200 cursor-pointer group text-left"
          >
            <div className="text-right hidden sm:block">
              <p className="text-[13px] font-semibold text-slate-900 leading-none truncate max-w-[120px]">{currentUser?.name || currentUser?.firstName || 'User'}</p>
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider mt-1">{role}</p>
            </div>
            <img
              src={currentUser?.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${currentUser?.id || 'JOIS'}`}
              alt="User Avatar"
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-xl object-cover border border-slate-200"
            />
          </button>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Logout"
              title="Logout"
              className="md:hidden p-2 text-rose-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl active:scale-95 transition-colors"
            >
              <LogOut className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* In-App Push Notifications Opt-In Banner */}
      {alertPerm === 'prompt' && isAlertsEnabled() && !pushBannerDismissed && (
        <div className="px-3 sm:px-6 py-2 bg-blue-50 border-t border-blue-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BellRing className="w-4 h-4 text-blue-600 shrink-0" />
            <p className="text-[11px] sm:text-xs font-bold text-blue-900 truncate">
              Enable push notifications for instant messages, announcements &amp; school updates
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleEnableAlerts}
              className="px-3 py-1 rounded-lg bg-blue-600 text-white text-[10px] sm:text-[11px] font-black uppercase tracking-wider hover:bg-blue-700"
            >
              Enable
            </button>
            <button
              type="button"
              onClick={dismissPushBanner}
              aria-label="Dismiss push notifications prompt"
              className="p-1 text-blue-400 hover:text-blue-700 rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Expandable Mobile Search Bar */}
      {mobileSearchOpen && (
        <div className="sm:hidden px-3 pb-3 pt-1 border-t border-slate-100 bg-white">
          <div className="flex items-center bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <Search className="w-4 h-4 text-slate-400 mr-2 shrink-0" />
            <input
              type="search"
              autoFocus
              placeholder="Search sections, students, staff..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none outline-none text-sm font-medium text-slate-900 w-full placeholder-slate-400 shadow-none"
            />
          </div>
          {searchQuery.trim() && (
            <div className="mt-2 bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden max-h-60 overflow-y-auto">
              {searchResults.length === 0 ? (
                <div className="p-3 text-xs text-slate-400 text-center">No matches found</div>
              ) : (
                searchResults.map(res => (
                  <button
                    key={res.id}
                    onClick={() => {
                      onNavigate?.(res.view);
                      setMobileSearchOpen(false);
                      setSearchQuery('');
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between border-b border-slate-50 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{res.label}</p>
                      <p className="text-[10px] font-semibold text-slate-400 uppercase">{res.sub}</p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {showProfile && (
        <div role="dialog" aria-modal="true" aria-label="User Profile" className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-t-[2rem] sm:rounded-[2rem] p-6 md:p-8 max-w-lg w-full shadow-2xl relative overflow-hidden max-h-[90dvh] overflow-y-auto">
            <button onClick={() => setShowProfile(false)} aria-label="Close profile dialog" className="absolute top-5 right-5 p-2 text-slate-400 hover:text-slate-900 rounded-full transition-colors border border-slate-100">
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-6">
              <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
                <img
                  src={currentUser?.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${currentUser?.id || 'JOIS'}`}
                  alt={currentUser?.name || 'Profile'}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-4 border-slate-50 shadow-sm"
                />
                <div className="flex-1 min-w-0 pr-6">
                  <p className="text-[10px] font-black text-blue-600 uppercase tracking-[0.2em] mb-1">User Account</p>
                  <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-tight mb-1 truncate">{currentUser?.name || currentUser?.firstName}</h3>
                  <p className="text-[11px] text-slate-500 font-bold uppercase tracking-wider">
                    {baseRole} Level Access{currentUser?.phone ? ` • ${currentUser.phone}` : ''}
                  </p>
                </div>
              </div>

              <div className="space-y-4 p-4 sm:p-5 bg-slate-50 rounded-2xl border border-slate-100">
                <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] flex items-center gap-2">
                  <Key className="w-3.5 h-3.5" /> Security &amp; Update Password
                </h4>
                <div className="space-y-2">
                  <label htmlFor="profile-current-password" className="text-[9px] font-bold text-slate-400 uppercase ml-1">Current Password</label>
                  <input
                    id="profile-current-password"
                    type="password"
                    placeholder="Enter current password..."
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-blue-500"
                  />
                  <label htmlFor="profile-new-password" className="text-[9px] font-bold text-slate-400 uppercase ml-1 block pt-1">New Password</label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        id="profile-new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        placeholder="New password (min 8 chars)..."
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-blue-500 pr-10"
                      />
                      <button
                        type="button"
                        aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleUpdatePassword}
                      disabled={isUpdating}
                      className="bg-slate-900 text-white px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50"
                    >
                      {isUpdating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Update
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex gap-3">
                <button type="button" onClick={() => setShowProfile(false)} className="flex-1 bg-slate-100 text-slate-700 py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-slate-200 transition-all">Close</button>
                <button
                  type="button"
                  onClick={() => {
                    setShowProfile(false);
                    onLogout?.();
                  }}
                  className="flex-1 bg-rose-500 text-white py-3 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-lg shadow-rose-100 flex items-center justify-center gap-2 hover:bg-rose-600 transition-all active:scale-95"
                >
                  <LogOut className="w-4 h-4" /> Logout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
