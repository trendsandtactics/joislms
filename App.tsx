import React, { useState, useCallback, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MobileNav } from './components/MobileNav';
import { Dashboard } from './views/Dashboard';
import { Transport } from './views/Transport';
import { Safety } from './views/Safety';
import { Academics } from './views/Academics';
import { Students } from './views/Students';
import { Fees } from './views/Fees';
import { Attendance } from './views/Attendance';
import { Documents } from './views/Documents';
import { Communication } from './services/Communication';
import { Staff } from './views/Staff';
import { Settings } from './views/Settings';
import { Leave } from './views/Leave';
import { Login } from './views/Login';
import { Toast, ToastMessage, ToastType } from './components/Toast';
import { UserRole, View, ProgramType } from './types';
import { authFetch, clearAllClientData, db, getAuthToken } from './services/persistence';
import { cryptoService } from './services/cryptoService';
import {
  clearAndroidBackgroundSession,
  ensureWebPushSubscription,
  initAlertTrackerForUser,
  isNativeAndroid,
  listenForAlertTaps,
  requestAlertPermission,
  syncAndroidBackgroundSession,
  unsubscribeWebPush
} from './services/alertService';

const PERMISSIONS_KEY = 'JOIS_ROLE_PERMISSIONS_V2';

const DEFAULT_PERMISSIONS: Record<UserRole, View[]> = {
  [UserRole.ADMIN]: [
    View.DASHBOARD, View.STUDENTS, View.STAFF, View.ACADEMICS,
    View.ATTENDANCE, View.LEAVE, View.FEES, View.DOCUMENTS,
    View.TRANSPORT, View.SAFETY, View.COMMUNICATION, View.SETTINGS
  ],
  [UserRole.FOUNDER]: [
    View.DASHBOARD, View.STUDENTS, View.STAFF, View.ACADEMICS,
    View.ATTENDANCE, View.LEAVE, View.FEES, View.DOCUMENTS,
    View.TRANSPORT, View.SAFETY, View.COMMUNICATION, View.SETTINGS
  ],
  [UserRole.TEACHER]: [
    View.DASHBOARD, View.STUDENTS, View.ACADEMICS, View.ATTENDANCE,
    View.LEAVE, View.DOCUMENTS, View.COMMUNICATION, View.SETTINGS
  ],
  [UserRole.PARENT]: [
    View.DASHBOARD, View.ACADEMICS, View.ATTENDANCE, View.LEAVE,
    View.FEES, View.DOCUMENTS, View.COMMUNICATION, View.SETTINGS
  ],
  [UserRole.TRANSPORT]: [
    View.DASHBOARD, View.TRANSPORT, View.SAFETY, View.SETTINGS
  ]
};

function sanitizePermissionsMap(raw: any): Record<UserRole, View[]> {
  const validViews = new Set<string>(Object.values(View));
  const cleaned = {} as Record<UserRole, View[]>;
  for (const r of Object.values(UserRole)) {
    const source = Array.isArray(raw?.[r]) ? raw[r] : DEFAULT_PERMISSIONS[r];
    const filtered = Array.from(new Set(source.filter((v: any) => typeof v === 'string' && validViews.has(v)))) as View[];
    if ((r === UserRole.ADMIN || r === UserRole.FOUNDER) && !filtered.includes(View.SETTINGS)) {
      filtered.push(View.SETTINGS);
    }
    cleaned[r] = filtered;
  }
  return cleaned;
}

function sanitizeClientUser(rawUser: any, userRole: UserRole): any {
  const safeUser = rawUser ? { ...rawUser } : {};
  delete safeUser.password;
  if (
    safeUser.id === 'ADM-001' ||
    ((userRole === UserRole.ADMIN || safeUser.role === 'Admin') &&
      (/^sathya/i.test(String(safeUser.name || '')) || /^sathya/i.test(String(safeUser.firstName || ''))))
  ) {
    safeUser.name = 'Admin';
    safeUser.firstName = 'Admin';
    safeUser.lastName = '';
  }
  return safeUser;
}

function App() {
  const [role, setRole] = useState<UserRole>(UserRole.ADMIN);
  const [baseRole, setBaseRole] = useState<UserRole>(UserRole.ADMIN);
  const [user, setUser] = useState<any>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [sessionError, setSessionError] = useState('');
  const [currentView, setCurrentView] = useState<View>(View.DASHBOARD);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [permissions, setPermissions] = useState<Record<UserRole, View[]>>(() => {
    try {
      const saved = localStorage.getItem(PERMISSIONS_KEY);
      if (saved) {
        return sanitizePermissionsMap({ ...DEFAULT_PERMISSIONS, ...JSON.parse(saved) });
      }
    } catch {}
    return DEFAULT_PERMISSIONS;
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sharedFilter, setSharedFilter] = useState<'All' | ProgramType>('All');
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PERMISSIONS_KEY, JSON.stringify(permissions));
    } catch {}
  }, [permissions]);

  const syncPermissionsFromServer = useCallback(async () => {
    try {
      const res = await authFetch('/api/permissions');
      if (res.ok) {
        const data = await res.json();
        if (data?.permissions) {
          setPermissions(sanitizePermissionsMap(data.permissions));
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    const restoreSession = async () => {
      const savedSession = localStorage.getItem('JOIS_AUTH_SESSION');
      const token = getAuthToken();
      if (!savedSession || !token) {
        clearAllClientData();
        return;
      }
      try {
        const { user: savedUser, role: savedRole, baseRole: savedBase } = JSON.parse(savedSession);
        const res = await authFetch('/api/auth/me');
        if (!res.ok) {
          clearAllClientData();
          return;
        }
        const me = await res.json();
        if (me.e2eeKey) {
          cryptoService.setSessionKey(me.e2eeKey);
        }
        const verifiedRole = (me.role as UserRole) || savedRole;
        const safeUser = sanitizeClientUser(savedUser ? { ...savedUser, ...(me.user || {}) } : me.user, verifiedRole);
        const nextBaseRole = (savedBase && (verifiedRole === UserRole.ADMIN || verifiedRole === UserRole.FOUNDER)) ? savedBase : verifiedRole;
        try {
          localStorage.setItem('JOIS_AUTH_SESSION', JSON.stringify({ user: safeUser, role: verifiedRole, baseRole: nextBaseRole }));
        } catch {}
        setUser(safeUser);
        setRole(verifiedRole);
        setBaseRole(nextBaseRole);
        initAlertTrackerForUser(safeUser?.id);
        setIsAuthenticated(true);
        syncPermissionsFromServer();
        syncAndroidBackgroundSession(safeUser, verifiedRole);
        if (isNativeAndroid()) {
          requestAlertPermission().catch(() => {});
        } else {
          ensureWebPushSubscription().catch(() => {});
        }
      } catch {
        clearAllClientData();
      }
    };
    restoreSession();

    const handleUnauthorized = (event: Event) => {
      const reason = (event as CustomEvent)?.detail?.reason;
      if (reason && reason !== 'Authentication required') {
        setSessionError(reason);
      }
      clearAndroidBackgroundSession();
      setIsAuthenticated(false);
      setUser(null);
      setCurrentView(View.DASHBOARD);
      db.clearCache();
    };
    window.addEventListener('jois:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('jois:unauthorized', handleUnauthorized);
  }, [syncPermissionsFromServer]);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };

    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('keydown', handleEsc);

    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const showToast = useCallback((
    title: string,
    type: ToastType = 'success',
    description?: string,
    onClick?: () => void,
    actionLabel?: string
  ) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev, { id, title, type, description, onClick, actionLabel }]);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const handleLoginSuccess = (loggedInUser: any, userRole: UserRole) => {
    const safeUser = sanitizeClientUser(loggedInUser, userRole);
    setUser(safeUser);
    setRole(userRole);
    setBaseRole(userRole);
    setSessionError('');
    setCurrentView(View.DASHBOARD);
    initAlertTrackerForUser(safeUser?.id);
    setIsAuthenticated(true);
    localStorage.setItem('JOIS_AUTH_SESSION', JSON.stringify({ user: safeUser, role: userRole, baseRole: userRole }));
    syncPermissionsFromServer();
    syncAndroidBackgroundSession(safeUser, userRole);
    if (isNativeAndroid()) {
      requestAlertPermission().catch(() => {});
    } else {
      ensureWebPushSubscription().catch(() => {});
    }
    showToast(`Welcome back, ${safeUser.name || safeUser.firstName}`, 'success');
  };

  const handleSavePermissions = useCallback(async (nextPermissions: Record<UserRole, View[]>) => {
    const sanitized = sanitizePermissionsMap(nextPermissions);
    const body = JSON.stringify({ permissions: sanitized });
    let res = await authFetch('/api/permissions', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body
    });
    if (res.status === 404 || res.status === 405) {
      res = await authFetch('/api/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const isMissingPermissionsRoute =
        res.status === 404 ||
        (res.status === 400 && errData?.error === 'Unknown collection');
      if (isMissingPermissionsRoute) {
        throw new Error('Running backend server is outdated and missing /api/permissions. Stop the old Node process on port 5000 and restart (npm run dev / npm run server).');
      }
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    const data = await res.json();
    const saved = sanitizePermissionsMap(data?.permissions || sanitized);
    setPermissions(saved);
  }, []);

  const handleLogout = async () => {
    await unsubscribeWebPush().catch(() => {});
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    clearAndroidBackgroundSession();
    setIsAuthenticated(false);
    setUser(null);
    setCurrentView(View.DASHBOARD);
    db.clearCache();
    clearAllClientData();
    showToast('Logged out safely & local cache cleared', 'info');
  };

  const handleInstallApp = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      showToast('App Installed', 'success', 'JOIS LMS has been added to your device.');
    }
    setDeferredInstallPrompt(null);
  };

  // Handle PWA Shortcuts, Share Target, Protocol Handlers, and Service Worker Sync
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    const actionParam = params.get('action');

    const viewMap: Record<string, View> = {
      dashboard: View.DASHBOARD,
      home: View.DASHBOARD,
      students: View.STUDENTS,
      academics: View.ACADEMICS,
      attendance: View.ATTENDANCE,
      transport: View.TRANSPORT,
      'bus tracking': View.TRANSPORT,
      safety: View.SAFETY,
      security: View.SAFETY,
      fees: View.FEES,
      finance: View.FEES,
      documents: View.DOCUMENTS,
      communication: View.COMMUNICATION,
      messages: View.COMMUNICATION,
      staff: View.STAFF,
      settings: View.SETTINGS,
      leave: View.LEAVE,
      'leave requests': View.LEAVE
    };

    if (viewParam && viewMap[viewParam.toLowerCase()]) {
      setCurrentView(viewMap[viewParam.toLowerCase()]);
    }
    const senderIdParam = params.get('senderId');
    const categoryParam = params.get('category');
    if (categoryParam === 'chat' && senderIdParam) {
      setCurrentView(View.COMMUNICATION);
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('jois:open-chat', {
          detail: {
            id: senderIdParam,
            name: params.get('senderName') || 'User',
            role: params.get('senderRole') || 'User'
          }
        }));
      }, 250);
    }

    if (actionParam === 'share-target') {
      const title = params.get('title') || '';
      const text = params.get('text') || '';
      const url = params.get('url') || '';
      showToast('Shared Content Received', 'info', [title, text, url].filter(Boolean).join(' '));
      setCurrentView(View.COMMUNICATION);
    } else if (actionParam === 'new_note') {
      showToast('New Note', 'info', 'Opening Communication for quick note creation');
      setCurrentView(View.COMMUNICATION);
    }

    if ('launchQueue' in window && typeof (window as any).launchQueue?.setConsumer === 'function') {
      (window as any).launchQueue.setConsumer(async (launchParams: any) => {
        if (launchParams.files && launchParams.files.length > 0) {
          const fileHandle = launchParams.files[0];
          const file = await fileHandle.getFile();
          showToast('File Opened via PWA', 'info', `Opened file: ${file.name}`);
        }
      });
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (!event.data) return;
      if (event.data.type === 'SYNC_COMPLETED') {
        showToast('Background Sync Complete', 'success', `Synced task: ${event.data.tag}`);
      } else if (event.data.type === 'PUSH_RECEIVED') {
        window.dispatchEvent(new CustomEvent('jois:push-received', { detail: event.data.payload }));
      } else if (event.data.type === 'NOTIFICATION_CLICKED') {
        const payload = event.data.payload || {};
        const validViews = Object.values(View) as string[];
        const targetView = payload.view && validViews.includes(payload.view)
          ? (payload.view as View)
          : View.DASHBOARD;
        setCurrentView(targetView);
        setIsMobileMenuOpen(false);
        if (payload.category === 'chat' && payload.senderId) {
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('jois:open-chat', {
              detail: {
                id: payload.senderId,
                name: payload.senderName || 'User',
                role: payload.senderRole || 'User'
              }
            }));
          }, 120);
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      };
    }
  }, [showToast]);

  // Handle tapping native Android notifications to open exact section or chat thread
  useEffect(() => {
    if (!isAuthenticated) return;
    let cleanup: (() => void) | undefined;
    listenForAlertTaps((action) => {
      const validViews = Object.values(View) as string[];
      const targetView = action.view && validViews.includes(action.view) ? (action.view as View) : View.DASHBOARD;
      const allowed = permissions[role] || DEFAULT_PERMISSIONS[role] || [View.DASHBOARD];
      if (allowed.includes(targetView)) {
        setCurrentView(targetView);
        setIsMobileMenuOpen(false);
        if (action.category === 'chat' && action.senderId) {
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('jois:open-chat', {
                detail: {
                  id: action.senderId,
                  name: action.senderName || 'User',
                  role: action.senderRole || 'User'
                }
              })
            );
          }, 120);
        }
      }
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [isAuthenticated, role, permissions]);

  const handleRoleChange = (newRole: UserRole) => {
    if (baseRole !== UserRole.ADMIN && baseRole !== UserRole.FOUNDER) {
      showToast('Access Denied', 'error', 'Role switching is restricted to Administrators and Founders.');
      return;
    }
    setRole(newRole);
    if (!permissions[newRole]?.includes(currentView)) {
      setCurrentView(View.DASHBOARD);
    }
    showToast(`Switched to ${newRole} View`, 'info');
  };

  const handleUserUpdate = (updates: any) => {
    setUser((prev: any) => {
      const next = { ...prev, ...updates };
      delete next.password;
      try {
        const saved = localStorage.getItem('JOIS_AUTH_SESSION');
        if (saved) {
          const parsed = JSON.parse(saved);
          parsed.user = next;
          localStorage.setItem('JOIS_AUTH_SESSION', JSON.stringify(parsed));
        }
      } catch {}
      return next;
    });
  };

  const navigateToStudents = (program: 'All' | ProgramType) => {
    setSharedFilter(program);
    setCurrentView(View.STUDENTS);
    setIsMobileMenuOpen(false);
  };

  const renderView = () => {
    const allowedViews = permissions[role] || DEFAULT_PERMISSIONS[role] || [View.DASHBOARD];
    const effectiveView = allowedViews.includes(currentView) ? currentView : (allowedViews[0] || View.DASHBOARD);
    const commonProps = { role, showToast, currentUser: user };
    switch (effectiveView) {
      case View.DASHBOARD: return <Dashboard {...commonProps} onNavigate={setCurrentView} onFilterNavigate={navigateToStudents} />;
      case View.STUDENTS: return <Students {...commonProps} initialFilter={sharedFilter} />;
      case View.STAFF: return <Staff {...commonProps} />;
      case View.TRANSPORT: return <Transport role={role} showToast={showToast} />;
      case View.SAFETY: return <Safety role={role} showToast={showToast} />;
      case View.ACADEMICS: return <Academics {...commonProps} />;
      case View.FEES: return <Fees {...commonProps} />;
      case View.DOCUMENTS: return <Documents {...commonProps} />;
      case View.ATTENDANCE: return <Attendance {...commonProps} />;
      case View.LEAVE: return <Leave {...commonProps} />;
      case View.COMMUNICATION: return <Communication role={role} currentUser={user} showToast={showToast} />;
      case View.SETTINGS: return (
        <Settings
          {...commonProps}
          permissions={permissions}
          setPermissions={setPermissions}
          onSavePermissions={handleSavePermissions}
          defaultPermissions={DEFAULT_PERMISSIONS}
          onUpdateUser={handleUserUpdate}
          canInstallApp={Boolean(deferredInstallPrompt)}
          onInstallApp={handleInstallApp}
        />
      );
      default: return <Dashboard {...commonProps} onNavigate={setCurrentView} onFilterNavigate={navigateToStudents} />;
    }
  };

  if (!isAuthenticated) {
    return (
      <>
        <Toast toasts={toasts} removeToast={removeToast} />
        <Login onLogin={handleLoginSuccess} sessionError={sessionError} onClearSessionError={() => setSessionError('')} />
      </>
    );
  }

  return (
    <div className="flex h-[100dvh] w-full bg-slate-50 font-sans text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900 overflow-hidden relative">
      <Toast toasts={toasts} removeToast={removeToast} />

      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-[60] backdrop-blur-sm transition-opacity duration-300 md:hidden animate-in fade-in"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className={`fixed inset-y-0 left-0 z-[70] w-64 transform transition-transform duration-300 ease-in-out md:relative md:translate-x-0 ${
        isMobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
      }`}>
        <Sidebar
          currentView={currentView}
          role={role}
          permissions={permissions}
          onChangeView={(view) => {
            if (view !== View.STUDENTS) setSharedFilter('All');
            setCurrentView(view);
            setIsMobileMenuOpen(false);
          }}
          onClose={() => setIsMobileMenuOpen(false)}
          onLogout={handleLogout}
        />
      </div>

      <div className="flex-1 flex flex-col min-w-0 bg-white relative h-full">
        <Header
          role={role}
          baseRole={baseRole}
          currentView={currentView}
          allowedViews={permissions[role] || DEFAULT_PERMISSIONS[role]}
          setRole={handleRoleChange}
          currentUser={user}
          onUpdateUser={handleUserUpdate}
          onPermissionsUpdated={(nextPerms) => setPermissions(sanitizePermissionsMap(nextPerms))}
          toggleMobileMenu={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          onLogout={handleLogout}
          onNavigate={(view) => {
            setCurrentView(view);
            setIsMobileMenuOpen(false);
          }}
          showToast={showToast}
          isOnline={isOnline}
        />

        <main className="flex-1 overflow-y-auto relative bg-slate-50 scroll-smooth no-scrollbar">
          <div className="w-full h-full">
            {renderView()}
          </div>
        </main>

        <MobileNav
          currentView={currentView}
          role={role}
          permissions={permissions}
          onChangeView={(view) => {
            if (view !== View.STUDENTS) setSharedFilter('All');
            setCurrentView(view);
          }}
          onOpenMenu={() => setIsMobileMenuOpen(true)}
        />
      </div>
    </div>
  );
}

export default App;
