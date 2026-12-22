import React, { useEffect } from 'react';
import { CheckCircle, AlertCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  onClick?: () => void;
  actionLabel?: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  removeToast: (id: string) => void;
}

export const Toast: React.FC<ToastProps> = ({ toasts, removeToast }) => {
  return (
    <div className="fixed top-[calc(env(safe-area-inset-top,0px)+1rem)] left-1/2 -translate-x-1/2 z-[160] flex flex-col items-center gap-2.5 w-full max-w-md px-3 pointer-events-none">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onRemove={() => removeToast(toast.id)} />
      ))}
    </div>
  );
};

const ToastItem: React.FC<{ toast: ToastMessage; onRemove: () => void }> = ({ toast, onRemove }) => {
  useEffect(() => {
    const timer = setTimeout(onRemove, toast.onClick ? 5500 : 4000);
    return () => clearTimeout(timer);
  }, [onRemove, toast.onClick]);

  const icons = {
    success: <CheckCircle className="w-5 h-5 text-emerald-500" />,
    error: <AlertCircle className="w-5 h-5 text-rose-500" />,
    info: <Info className="w-5 h-5 text-blue-500" />,
  };

  const colors = {
    success: 'border-emerald-200 bg-emerald-50/95',
    error: 'border-rose-200 bg-rose-50/95',
    info: 'border-blue-200 bg-blue-50/95',
  };

  const handleActivate = () => {
    if (toast.onClick) {
      toast.onClick();
      onRemove();
    }
  };

  return (
    <div
      role={toast.onClick ? 'button' : 'status'}
      tabIndex={toast.onClick ? 0 : undefined}
      onClick={toast.onClick ? handleActivate : undefined}
      onKeyDown={toast.onClick ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleActivate();
        }
      } : undefined}
      className={`pointer-events-auto flex items-start gap-3 px-4 py-3.5 rounded-2xl border shadow-2xl backdrop-blur-md animate-in slide-in-from-top-4 fade-in duration-300 w-full ${colors[toast.type]} ${
        toast.onClick ? 'cursor-pointer active:scale-[0.98] transition-transform' : ''
      }`}
    >
      <div className="shrink-0 mt-0.5">
        {icons[toast.type]}
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="text-xs sm:text-sm font-black text-slate-900 leading-snug tracking-tight break-words">{toast.title}</h4>
        {toast.description && <p className="text-xs text-slate-600 font-medium mt-0.5 break-words">{toast.description}</p>}
        {toast.onClick && (
          <p className="text-[10px] font-black text-blue-700 uppercase tracking-wider mt-1">
            {toast.actionLabel || 'Tap to open'}
          </p>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className="shrink-0 p-1.5 -mr-1 -mt-0.5 rounded-full hover:bg-black/5 transition-colors text-slate-400 hover:text-slate-600"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
