import React, { useState, useEffect, useMemo } from 'react';
import { UserRole, View } from '../types';
import { Shield, Save, PenTool, Upload, Smartphone, Database, CheckCircle2, AlertCircle, RefreshCw, RotateCcw, Loader2, CheckSquare, BellRing } from 'lucide-react';
import { db } from '../services/persistence';
import { ToastType } from '../components/Toast';
import {
  AlertPermissionState,
  clearAndroidBackgroundSession,
  getAlertPermissionState,
  isAlertsEnabled,
  isNativeAndroid,
  isRealtimeBackgroundEnabled,
  requestAlertPermission,
  sendTestAlert,
  setAlertsEnabled,
  setRealtimeBackgroundEnabled,
  syncAndroidBackgroundSession,
  unsubscribeWebPush
} from '../services/alertService';

const FEATURE_LABELS: Partial<Record<View, string>> = {
  [View.DASHBOARD]: 'Home',
  [View.STUDENTS]: 'Student List',
  [View.STAFF]: 'Teacher List',
  [View.ACADEMICS]: 'Academic Hub',
  [View.ATTENDANCE]: 'Attendance',
  [View.LEAVE]: 'Leave Management',
  [View.FEES]: 'Finance / Fees',
  [View.DOCUMENTS]: 'Documents',
  [View.TRANSPORT]: 'Bus Tracking',
  [View.SAFETY]: 'Cameras',
  [View.COMMUNICATION]: 'Messages'
};

const FEATURE_DESCRIPTIONS: Partial<Record<View, string>> = {
  [View.DASHBOARD]: 'Overview dashboard & quick stats',
  [View.STUDENTS]: 'Student directory, enrollment & profiles',
  [View.STAFF]: 'Staff & teacher management',
  [View.ACADEMICS]: 'Weekly calendar, homework & assessments',
  [View.ATTENDANCE]: 'Daily roll call, calendar & history',
  [View.LEAVE]: 'Leave applications & approvals',
  [View.FEES]: 'Fee invoices, payment history & PDF receipts',
  [View.DOCUMENTS]: 'Certificates & school letters',
  [View.TRANSPORT]: 'Bus routes & live tracking',
  [View.SAFETY]: 'Live classroom & campus CCTV cameras',
  [View.COMMUNICATION]: 'Announcements & encrypted chat messages'
};

interface SettingsProps {
  role: UserRole;
  permissions: Record<UserRole, View[]>;
  setPermissions: React.Dispatch<React.SetStateAction<Record<UserRole, View[]>>>;
  onSavePermissions?: (nextPermissions: Record<UserRole, View[]>) => Promise<void>;
  defaultPermissions?: Record<UserRole, View[]>;
  currentUser?: any;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  onUpdateUser?: (updates: any) => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
}

export const Settings: React.FC<SettingsProps> = ({
  role,
  permissions,
  setPermissions,
  onSavePermissions,
  defaultPermissions,
  currentUser,
  showToast,
  onUpdateUser,
  canInstallApp,
  onInstallApp
}) => {
  const views = Object.values(View).filter(v => v !== View.SETTINGS);
  const roles = [UserRole.ADMIN, UserRole.FOUNDER, UserRole.TEACHER, UserRole.PARENT, UserRole.TRANSPORT];

  const [signaturePreview, setSignaturePreview] = useState<string | undefined>(currentUser?.signature);
  const [selectedRoleTab, setSelectedRoleTab] = useState<UserRole>(UserRole.TEACHER);
  const [health, setHealth] = useState<{ checking: boolean; mysqlConnected?: boolean; database?: string; error?: string }>({ checking: false });
  const [draftPermissions, setDraftPermissions] = useState<Record<UserRole, View[]>>(permissions);
  const [savingPermissions, setSavingPermissions] = useState(false);
  const [alertsOn, setAlertsOn] = useState<boolean>(() => isAlertsEnabled());
  const [realtimeBgOn, setRealtimeBgOn] = useState<boolean>(() => isRealtimeBackgroundEnabled());
  const [alertPerm, setAlertPerm] = useState<AlertPermissionState>('prompt');
  const [testingAlert, setTestingAlert] = useState(false);

  useEffect(() => {
    getAlertPermissionState().then(setAlertPerm).catch(() => {});
  }, []);

  const handleToggleAlerts = async () => {
    const next = !alertsOn;
    setAlertsOn(next);
    setAlertsEnabled(next);
    if (next) {
      const perm = await requestAlertPermission();
      setAlertPerm(perm);
      if (currentUser) {
        await syncAndroidBackgroundSession(currentUser, role);
      }
      showToast?.('Push & In-App Alerts Enabled', 'success', 'Alerts are active for messages, announcements, leaves, and academics.');
    } else {
      await unsubscribeWebPush();
      await clearAndroidBackgroundSession();
      showToast?.('Push Alerts Paused', 'info', 'Push notifications paused on this device.');
    }
  };

  const handleToggleRealtimeBg = async () => {
    const next = !realtimeBgOn;
    setRealtimeBgOn(next);
    setRealtimeBackgroundEnabled(next);
    if (currentUser) {
      await syncAndroidBackgroundSession(currentUser, role);
    }
    showToast?.(
      next ? 'Real-Time Background Sync On' : 'Background Sync Standard Mode',
      'info',
      next ? 'Android will keep a live alert listener active in background.' : 'Switched to periodic 15-minute background sync.'
    );
  };

  const handleRequestAlertPermission = async () => {
    const perm = await requestAlertPermission();
    setAlertPerm(perm);
    if (perm === 'granted') {
      if (currentUser) {
        await syncAndroidBackgroundSession(currentUser, role);
      }
      showToast?.('Permission Granted', 'success', 'Real-time notifications are now enabled.');
    } else {
      showToast?.('Permission Required', 'info', 'Please allow notifications for JOIS LMS in Android App Info -> Notifications.');
    }
  };

  const handleSendTestAlert = async () => {
    setTestingAlert(true);
    try {
      if (alertPerm !== 'granted') {
        const perm = await requestAlertPermission();
        setAlertPerm(perm);
      }
      const shown = await sendTestAlert();
      if (shown) {
        showToast?.('Test Alert Sent', 'success', 'Check your notification shade for the JOIS LMS alert.');
      } else {
        showToast?.('In-App Alert Active', 'info', isNativeAndroid() ? 'Allow notifications in Android settings to show system popups.' : 'In-app toast alerts are active; allow browser notifications for background alerts.');
      }
    } finally {
      setTestingAlert(false);
    }
  };

  useEffect(() => {
    setSignaturePreview(currentUser?.signature);
  }, [currentUser]);

  useEffect(() => {
    setDraftPermissions(permissions);
  }, [permissions]);

  const hasUnsavedChanges = useMemo(() => {
    return roles.some(r => {
      const a = [...(draftPermissions[r] || [])].sort().join('|');
      const b = [...(permissions[r] || [])].sort().join('|');
      return a !== b;
    });
  }, [draftPermissions, permissions]);

  const checkDbHealth = async () => {
    setHealth({ checking: true });
    const res = await db.checkHealth();
    setHealth({ checking: false, ...res });
    showToast?.(
      res.mysqlConnected ? 'Backend Connected' : 'Offline / Fallback Mode',
      res.mysqlConnected ? 'success' : 'info',
      res.mysqlConnected ? `Connected to ${res.database}` : (res.error || 'Using local cache until server/MySQL is reachable')
    );
  };

  useEffect(() => {
    db.checkHealth().then(res => setHealth({ checking: false, ...res }));
  }, []);

  const togglePermission = (targetRole: UserRole, view: View) => {
    setDraftPermissions(prev => {
      const currentRolePermissions = prev[targetRole] || [];
      const hasPermission = currentRolePermissions.includes(view);
      const newRolePermissions = hasPermission
        ? currentRolePermissions.filter(v => v !== view)
        : [...currentRolePermissions, view];

      return { ...prev, [targetRole]: newRolePermissions };
    });
  };

  const handleEnableAllForRole = (targetRole: UserRole) => {
    setDraftPermissions(prev => ({
      ...prev,
      [targetRole]: [...views, View.SETTINGS]
    }));
  };

  const handleResetDefaults = () => {
    if (!defaultPermissions) return;
    setDraftPermissions(defaultPermissions);
    showToast?.('Defaults Restored', 'info', 'Click "Save Allocations" to persist default role permissions.');
  };

  const handleSavePermissions = async () => {
    setSavingPermissions(true);
    try {
      if (onSavePermissions) {
        await onSavePermissions(draftPermissions);
      } else {
        setPermissions(draftPermissions);
      }
      showToast?.('Permissions Saved', 'success', 'Feature allocations for each user role have been saved.');
    } catch (err: any) {
      showToast?.('Save Failed', 'error', err?.message || 'Unable to save role feature allocations.');
    } finally {
      setSavingPermissions(false);
    }
  };

  const handleSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setSignaturePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const saveSignature = async () => {
    if (signaturePreview && currentUser) {
      try {
        if (currentUser.id) {
          const table = role === UserRole.PARENT ? 'students' : 'staff';
          await db.update(table, currentUser.id, { signature: signaturePreview });
        }
        onUpdateUser?.({ signature: signaturePreview });
        showToast?.('Signature Saved', 'success', 'Your signature has been updated.');
      } catch (e) {
        showToast?.('Error', 'error', 'Failed to save signature.');
      }
    }
  };

  return (
    <div className="p-4 md:p-6 h-full overflow-y-auto pb-24 max-w-6xl mx-auto w-full">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">System Settings</h2>
          <p className="text-slate-500 text-sm">Manage account details, app installation, and system access.</p>
        </div>
        {(role === UserRole.ADMIN || role === UserRole.FOUNDER) && (
          <div className="bg-blue-50 text-blue-700 px-4 py-2 rounded-lg text-sm font-semibold flex items-center gap-2">
            <Shield className="w-4 h-4" /> Admin Controls
          </div>
        )}
      </div>

      <div className="space-y-6">
        {/* Platform & Sync Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-100">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-sm">Database Sync Status</h3>
                <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                  {health.mysqlConnected ? (
                    <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Connected ({health.database})</>
                  ) : (
                    <><AlertCircle className="w-3.5 h-3.5 text-amber-500" /> Local Offline Cache Active</>
                  )}
                </p>
                {!health.mysqlConnected && health.error && (
                  <p className="text-[11px] text-amber-700 mt-1">{health.error}</p>
                )}
              </div>
            </div>
            <button onClick={checkDbHealth} disabled={health.checking} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${health.checking ? 'animate-spin' : ''}`} /> Check
            </button>
          </div>

          <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-slate-50 border border-slate-100">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-sm">Install App on Device</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Works on Android, iOS, Windows, macOS & ChromeOS.
                </p>
              </div>
            </div>
            {canInstallApp ? (
              <button onClick={onInstallApp} className="px-3.5 py-2 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 shrink-0">
                Install
              </button>
            ) : (
              <a href="/privacy-policy.html" target="_blank" rel="noreferrer" className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 shrink-0">
                Privacy Policy
              </a>
            )}
          </div>

          {/* Mobile & Push Alerts Card */}
          <div className="md:col-span-2 flex flex-col gap-3 p-4 rounded-xl bg-blue-50/60 border border-blue-100">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-slate-800 text-sm">Push &amp; In-App Notifications</h3>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      !alertsOn
                        ? 'bg-slate-200 text-slate-600'
                        : alertPerm === 'granted'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}>
                      {!alertsOn ? 'Paused' : alertPerm === 'granted' ? 'Push Active' : alertPerm === 'denied' ? 'Blocked' : 'Permission Needed'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Instant alerts for new messages, announcements, leave approvals, homework, timetable, results, attendance, documents & bus updates.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {alertPerm !== 'granted' && alertPerm !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={handleRequestAlertPermission}
                    className="px-3.5 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold hover:bg-blue-700"
                  >
                    Allow Alerts
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSendTestAlert}
                  disabled={testingAlert}
                  className="px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 disabled:opacity-50"
                >
                  {testingAlert ? 'Sending...' : 'Test Alert'}
                </button>
                <button
                  type="button"
                  aria-label="Toggle device alerts"
                  aria-pressed={alertsOn}
                  onClick={handleToggleAlerts}
                  className={`relative w-12 h-6 rounded-full transition-colors duration-200 ${alertsOn ? 'bg-blue-600' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full shadow-sm transition-transform duration-200 ${alertsOn ? 'translate-x-6' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>

            {isNativeAndroid() && alertsOn && (
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-blue-100/80">
                <div>
                  <p className="text-xs font-bold text-slate-700">Live Background Listener</p>
                  <p className="text-[11px] text-slate-500">Keeps Android connected in background for instant notifications even when minimized.</p>
                </div>
                <button
                  type="button"
                  aria-label="Toggle live background listener"
                  aria-pressed={realtimeBgOn}
                  onClick={handleToggleRealtimeBg}
                  className={`relative w-12 h-6 rounded-full shrink-0 transition-colors duration-200 ${realtimeBgOn ? 'bg-emerald-600' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full shadow-sm transition-transform duration-200 ${realtimeBgOn ? 'translate-x-6' : 'translate-x-0'}`} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Digital Signature */}
        {(role === UserRole.TEACHER || role === UserRole.ADMIN || role === UserRole.FOUNDER || role === UserRole.TRANSPORT) && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex justify-between items-center flex-wrap gap-4">
              <div>
                <h3 className="font-bold text-slate-800 text-lg flex items-center gap-2">
                  <PenTool className="w-5 h-5 text-purple-500" /> Digital Signature
                </h3>
                <p className="text-sm text-slate-500">Upload your signature for official school documents and fee receipts.</p>
              </div>
              {signaturePreview && signaturePreview !== currentUser?.signature && (
                <button onClick={saveSignature} className="bg-purple-600 text-white px-4 py-2 rounded-lg text-sm font-bold shadow-sm hover:bg-purple-700 transition-colors flex items-center gap-2">
                  <Save className="w-4 h-4" /> Save Signature
                </button>
              )}
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
              <div className="border-2 border-dashed border-slate-200 rounded-xl p-8 flex flex-col items-center justify-center text-center hover:bg-slate-50 transition-colors cursor-pointer relative group h-56">
                <input type="file" accept="image/*" onChange={handleSignatureUpload} className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10" />
                <div className="w-14 h-14 bg-purple-50 rounded-full flex items-center justify-center text-purple-500 mb-3">
                  <Upload className="w-7 h-7" />
                </div>
                <h4 className="font-bold text-slate-700 text-base">New Signature</h4>
                <p className="text-xs text-slate-400 mt-1">Click to upload PNG or JPG</p>
              </div>

              <div className="bg-slate-50 rounded-xl p-6 border border-slate-200 flex flex-col items-center justify-center h-56 relative">
                <div className="absolute top-4 left-4 text-xs font-bold text-slate-400 uppercase tracking-wider">Preview</div>
                {signaturePreview ? (
                  <img src={signaturePreview} alt="Signature Preview" className="max-w-full max-h-36 object-contain mix-blend-multiply" />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-400">
                    <PenTool className="w-10 h-10 mb-2 opacity-20" />
                    <p className="italic text-sm">No signature uploaded.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Role Permissions / Feature Allocation */}
        {(role === UserRole.ADMIN || role === UserRole.FOUNDER) && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h3 className="font-bold text-slate-800 text-lg">Role Feature Allocation</h3>
                  {hasUnsavedChanges ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-200">
                      Unsaved Changes
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Saved
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-500 mt-0.5">Allocate specific features and sections to each user role, then save to apply across all accounts.</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {defaultPermissions && (
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    disabled={savingPermissions}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSavePermissions}
                  disabled={savingPermissions || !hasUnsavedChanges}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-sm transition-all"
                >
                  {savingPermissions ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {savingPermissions ? 'Saving...' : 'Save Allocations'}
                </button>
              </div>
            </div>

            {/* Mobile / Single-Role Focused View */}
            <div className="md:hidden p-4 space-y-4">
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {roles.map(r => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelectedRoleTab(r)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${selectedRoleTab === r ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600'}`}
                  >
                    {r} ({(draftPermissions[r] || []).filter(v => v !== View.SETTINGS).length})
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-slate-500">Features for {selectedRoleTab}</span>
                <button
                  type="button"
                  onClick={() => handleEnableAllForRole(selectedRoleTab)}
                  className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"
                >
                  <CheckSquare className="w-3.5 h-3.5" /> Enable All
                </button>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden">
                {views.map(view => {
                  const isEnabled = (draftPermissions[selectedRoleTab] || []).includes(view);
                  return (
                    <div key={view} className="p-3.5 flex items-center justify-between gap-3 bg-white">
                      <div className="min-w-0">
                        <span className="text-sm font-semibold text-slate-800 block">{FEATURE_LABELS[view] || view}</span>
                        {FEATURE_DESCRIPTIONS[view] && (
                          <span className="text-[11px] text-slate-400 block truncate">{FEATURE_DESCRIPTIONS[view]}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label={`Toggle ${view} for ${selectedRoleTab}`}
                        aria-pressed={isEnabled}
                        onClick={() => togglePermission(selectedRoleTab, view)}
                        className={`relative w-12 h-6 rounded-full shrink-0 transition-colors duration-200 ${isEnabled ? 'bg-blue-600' : 'bg-slate-200'}`}
                      >
                        <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full shadow-sm transition-transform duration-200 ${isEnabled ? 'translate-x-6' : 'translate-x-0'}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Desktop Full Role-Feature Matrix */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="p-4 font-bold text-slate-700 text-sm">Feature / Section</th>
                    {roles.map(r => (
                      <th key={r} className="p-4 font-bold text-slate-700 text-sm text-center whitespace-nowrap">
                        <div>{r}</div>
                        <button
                          type="button"
                          onClick={() => handleEnableAllForRole(r)}
                          className="text-[10px] font-bold text-blue-600 hover:underline mt-0.5"
                        >
                          Enable All ({(draftPermissions[r] || []).filter(v => v !== View.SETTINGS).length}/{views.length})
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {views.map(view => (
                    <tr key={view} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-4">
                        <div className="font-semibold text-slate-800 text-sm">{FEATURE_LABELS[view] || view}</div>
                        {FEATURE_DESCRIPTIONS[view] && (
                          <div className="text-xs text-slate-400">{FEATURE_DESCRIPTIONS[view]}</div>
                        )}
                      </td>
                      {roles.map(r => {
                        const isEnabled = (draftPermissions[r] || []).includes(view);
                        return (
                          <td key={`${r}-${view}`} className="p-4 text-center">
                            <button
                              type="button"
                              aria-label={`Toggle ${view} for ${r}`}
                              aria-pressed={isEnabled}
                              onClick={() => togglePermission(r, view)}
                              className={`relative w-12 h-6 rounded-full transition-colors duration-200 ${isEnabled ? 'bg-blue-600' : 'bg-slate-200'}`}
                            >
                              <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full shadow-sm transition-transform duration-200 ${isEnabled ? 'translate-x-6' : 'translate-x-0'}`} />
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
