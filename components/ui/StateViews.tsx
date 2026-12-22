import React from 'react';
import {
  AlertTriangle,
  WifiOff,
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  RotateCcw,
  Ban,
  ShieldAlert,
  X
} from 'lucide-react';
import type { CanonicalInvoiceStatus, Student } from '../../types';
import { formatSchoolDateTime } from '../../services/formatters';

/* ─── Skeleton Loaders Matching Final Component Layouts ─────────────────── */

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`animate-pulse bg-slate-200/80 rounded-xl ${className}`} aria-hidden="true" />
);

export const DashboardSkeleton: React.FC<{ cards?: number }> = ({ cards = 4 }) => (
  <div className="p-4 sm:p-6 md:p-8 max-w-6xl mx-auto space-y-5 md:space-y-6" aria-busy="true" aria-label="Loading dashboard">
    <div className="rounded-3xl p-5 sm:p-6 bg-slate-200/70 animate-pulse h-36 sm:h-40" />
    <div className={`grid grid-cols-2 ${cards === 3 ? 'sm:grid-cols-3' : 'lg:grid-cols-4'} gap-3 sm:gap-4`}>
      {Array.from({ length: cards }).map((_, i) => (
        <div key={i} className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="w-10 h-10 rounded-xl" />
            <SkeletonBlock className="w-4 h-4 rounded-md" />
          </div>
          <SkeletonBlock className="w-20 h-3" />
          <SkeletonBlock className="w-24 h-7" />
          <SkeletonBlock className="w-28 h-3" />
        </div>
      ))}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 sm:gap-5">
      <div className="lg:col-span-3 bg-white rounded-2xl p-6 border border-slate-100 space-y-4">
        <SkeletonBlock className="w-44 h-5" />
        <SkeletonBlock className="w-full h-10" />
        <SkeletonBlock className="w-full h-10" />
        <SkeletonBlock className="w-full h-10" />
      </div>
      <div className="lg:col-span-2 bg-white rounded-2xl p-6 border border-slate-100 space-y-3">
        <SkeletonBlock className="w-36 h-5" />
        <SkeletonBlock className="w-full h-14" />
        <SkeletonBlock className="w-full h-14" />
        <SkeletonBlock className="w-full h-14" />
      </div>
    </div>
  </div>
);

export const FeesSkeleton: React.FC = () => (
  <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-6" aria-busy="true" aria-label="Loading fee records">
    <div className="bg-white p-6 md:p-8 rounded-2xl border border-slate-100 flex flex-col md:flex-row justify-between gap-4">
      <div className="space-y-2">
        <SkeletonBlock className="w-40 h-7" />
        <SkeletonBlock className="w-56 h-3" />
      </div>
      <div className="flex gap-6">
        <div className="space-y-2">
          <SkeletonBlock className="w-20 h-3" />
          <SkeletonBlock className="w-28 h-8" />
        </div>
        <div className="space-y-2">
          <SkeletonBlock className="w-24 h-3" />
          <SkeletonBlock className="w-32 h-9" />
        </div>
      </div>
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {[0, 1].map(i => (
        <div key={i} className="bg-white rounded-3xl p-6 border border-slate-100 space-y-5">
          <div className="flex justify-between">
            <SkeletonBlock className="w-12 h-12 rounded-2xl" />
            <div className="space-y-1.5">
              <SkeletonBlock className="w-16 h-3 ml-auto" />
              <SkeletonBlock className="w-24 h-4" />
            </div>
          </div>
          <div className="space-y-2">
            <SkeletonBlock className="w-44 h-6" />
            <SkeletonBlock className="w-32 h-3" />
          </div>
          <div className="pt-4 border-t border-slate-100 flex justify-between items-center">
            <SkeletonBlock className="w-28 h-8" />
            <SkeletonBlock className="w-28 h-11 rounded-2xl" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-100 space-y-3" aria-busy="true">
    <SkeletonBlock className="w-48 h-5 mb-4" />
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="flex items-center gap-3 py-2 border-b border-slate-50 last:border-0">
        <SkeletonBlock className="w-10 h-10 rounded-xl shrink-0" />
        <div className="flex-1 space-y-1.5">
          <SkeletonBlock className="w-40 h-4" />
          <SkeletonBlock className="w-24 h-3" />
        </div>
        <SkeletonBlock className="w-20 h-7 rounded-full" />
      </div>
    ))}
  </div>
);

/* ─── Status / Sync Banners ──────────────────────────────────────────────── */

export const DataStateBanner: React.FC<{
  isOffline?: boolean;
  isRefreshing?: boolean;
  error?: string | null;
  lastUpdated?: string | null;
  onRetry?: () => void;
}> = ({ isOffline, isRefreshing, error, lastUpdated, onRetry }) => {
  if (error) {
    return (
      <div role="alert" className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <AlertTriangle className="w-4.5 h-4.5 text-rose-600 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-black text-rose-800">Unable to load latest data</p>
            <p className="text-[11px] font-medium text-rose-600 truncate">{error}</p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        )}
      </div>
    );
  }

  if (isOffline) {
    return (
      <div role="status" className="bg-amber-50 border border-amber-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-800 text-xs font-bold">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Showing last verified snapshot{lastUpdated ? ` from ${formatSchoolDateTime(lastUpdated)}` : ''}.</span>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[11px] font-black uppercase tracking-wider"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  if (isRefreshing || lastUpdated) {
    return (
      <div className="flex items-center justify-end gap-2 text-[10px] font-bold text-slate-400">
        {isRefreshing ? (
          <span className="inline-flex items-center gap-1 text-blue-600">
            <Loader2 className="w-3 h-3 animate-spin" /> Refreshing…
          </span>
        ) : lastUpdated ? (
          <span>Updated {formatSchoolDateTime(lastUpdated)}</span>
        ) : null}
      </div>
    );
  }

  return null;
};

/* ─── Canonical Invoice Status Badge ─────────────────────────────────────── */

export const InvoiceStatusBadge: React.FC<{
  status: CanonicalInvoiceStatus;
  daysOverdue?: number;
}> = ({ status, daysOverdue = 0 }) => {
  const styles: Record<CanonicalInvoiceStatus, { cls: string; icon: React.ReactNode }> = {
    Paid: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <CheckCircle2 className="w-3 h-3" /> },
    Unpaid: { cls: 'bg-pink-50 text-pink-700 border-pink-200', icon: <Clock className="w-3 h-3" /> },
    'Partially Paid': { cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: <Clock className="w-3 h-3" /> },
    Overdue: { cls: 'bg-rose-600 text-white border-rose-700', icon: <ShieldAlert className="w-3 h-3" /> },
    Processing: { cls: 'bg-sky-50 text-sky-700 border-sky-200', icon: <Loader2 className="w-3 h-3 animate-spin" /> },
    Failed: { cls: 'bg-red-50 text-red-700 border-red-200', icon: <XCircle className="w-3 h-3" /> },
    Refunded: { cls: 'bg-violet-50 text-violet-700 border-violet-200', icon: <RotateCcw className="w-3 h-3" /> },
    Cancelled: { cls: 'bg-slate-100 text-slate-600 border-slate-200', icon: <Ban className="w-3 h-3" /> }
  };

  const cfg = styles[status] || styles.Unpaid;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border whitespace-nowrap ${cfg.cls}`}>
      {cfg.icon}
      <span>{status}</span>
      {status === 'Overdue' && daysOverdue > 0 && (
        <span className="ml-0.5 opacity-95">({daysOverdue}d)</span>
      )}
    </span>
  );
};

/* ─── Multi-Child Switcher for Parents ───────────────────────────────────── */

export const ChildSwitcher: React.FC<{
  childrenList: Student[];
  selectedChildId: string | null;
  onSelect: (studentId: string) => void;
  compact?: boolean;
}> = ({ childrenList, selectedChildId, onSelect, compact = false }) => {
  if (!Array.isArray(childrenList) || childrenList.length <= 1) return null;

  return (
    <div
      role="tablist"
      aria-label="Switch child"
      className={`flex items-center gap-2 overflow-x-auto no-scrollbar ${compact ? '' : 'p-1.5 bg-white border border-slate-200 rounded-2xl shadow-sm w-fit max-w-full'}`}
    >
      {childrenList.map(child => {
        const active = child.id === selectedChildId;
        return (
          <button
            key={child.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onSelect(child.id)}
            className={`min-h-[44px] flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-left transition-all shrink-0 ${
              active
                ? 'bg-blue-600 text-white shadow-sm'
                : compact
                  ? 'bg-white/15 hover:bg-white/25 text-white border border-white/20'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-100'
            }`}
          >
            <img
              src={child.image || `https://api.dicebear.com/7.x/avataaars/svg?seed=${child.id}`}
              alt=""
              className="w-6 h-6 rounded-full object-cover border border-white/40 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-xs font-black leading-tight truncate max-w-[140px]">{child.name}</p>
              <p className={`text-[9px] font-bold uppercase tracking-wider truncate ${active || compact ? 'text-blue-100' : 'text-slate-400'}`}>
                {child.program}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
};

/* ─── Reusable Confirmation Dialog ───────────────────────────────────────── */

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  busy = false,
  onConfirm,
  onCancel
}) => {
  if (!open) return null;
  return (
    <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-100 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${variant === 'danger' ? 'bg-rose-50 text-rose-600' : 'bg-blue-50 text-blue-600'}`}>
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">{title}</h3>
              <p className="text-xs font-medium text-slate-600 mt-1 leading-relaxed">{description}</p>
            </div>
          </div>
          <button type="button" onClick={onCancel} aria-label="Close dialog" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black uppercase tracking-wider"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] px-5 py-2.5 rounded-xl text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 disabled:opacity-50 ${
              variant === 'danger' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ─── React Error Boundary ───────────────────────────────────────────────── */

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  declare props: Readonly<ErrorBoundaryProps>;
  declare state: ErrorBoundaryState;
  declare setState: (next: Partial<ErrorBoundaryState>) => void;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error) {
    console.error('[ErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 md:p-12 max-w-lg mx-auto text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-slate-900">Something went wrong</h2>
          <p className="text-xs font-medium text-slate-500">{this.state.message}</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              this.props.onReset?.();
            }}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-wider inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" /> Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
