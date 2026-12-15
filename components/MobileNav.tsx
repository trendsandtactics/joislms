import React from 'react';
import { UserRole, View } from '../types';
import {
  LayoutDashboard,
  GraduationCap,
  CalendarCheck,
  MessageSquare,
  CreditCard,
  Bus,
  Menu
} from 'lucide-react';

interface MobileNavProps {
  currentView: View;
  role: UserRole;
  permissions: Record<UserRole, View[]>;
  onChangeView: (view: View) => void;
  onOpenMenu: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({
  currentView,
  role,
  permissions,
  onChangeView,
  onOpenMenu
}) => {
  const allowed = permissions[role] || [];

  const candidateTabs = [
    { view: View.DASHBOARD, label: 'Home', icon: LayoutDashboard },
    ...(role === UserRole.TRANSPORT
      ? [{ view: View.TRANSPORT, label: 'Buses', icon: Bus }]
      : [{ view: View.ATTENDANCE, label: 'Attend', icon: CalendarCheck }]),
    { view: View.ACADEMICS, label: 'Academic', icon: GraduationCap },
    { view: View.COMMUNICATION, label: 'Messages', icon: MessageSquare },
    { view: View.FEES, label: role === UserRole.PARENT ? 'Fees' : 'Finance', icon: CreditCard },
  ].filter(t => allowed.includes(t.view)).slice(0, 4);

  const isDrawerViewActive = !candidateTabs.some(t => t.view === currentView);

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="md:hidden shrink-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] flex items-center justify-around shadow-[0_-4px_20px_rgba(15,23,42,0.06)]"
    >
      {candidateTabs.map((item) => {
        const active = currentView === item.view;
        return (
          <button
            key={item.view}
            onClick={() => onChangeView(item.view)}
            aria-current={active ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center py-1 px-2.5 rounded-2xl min-w-[58px] transition-all active:scale-95 ${
              active ? 'text-blue-600' : 'text-slate-400 hover:text-slate-700'
            }`}
          >
            {active && (
              <span className="absolute -top-1.5 w-6 h-1 rounded-full bg-blue-600" />
            )}
            <div className={`p-1.5 rounded-xl transition-colors ${active ? 'bg-blue-50 text-blue-600' : ''}`}>
              <item.icon className="w-5 h-5" aria-hidden="true" />
            </div>
            <span className={`text-[10px] mt-0.5 leading-none ${active ? 'font-extrabold' : 'font-semibold'}`}>{item.label}</span>
          </button>
        );
      })}

      <button
        onClick={onOpenMenu}
        aria-label="Open all modules menu"
        className={`relative flex flex-col items-center justify-center py-1 px-2.5 rounded-2xl min-w-[58px] transition-all active:scale-95 ${
          isDrawerViewActive ? 'text-blue-600' : 'text-slate-400 hover:text-slate-700'
        }`}
      >
        {isDrawerViewActive && (
          <span className="absolute -top-1.5 w-6 h-1 rounded-full bg-blue-600" />
        )}
        <div className={`p-1.5 rounded-xl ${isDrawerViewActive ? 'bg-blue-50 text-blue-600' : ''}`}>
          <Menu className="w-5 h-5" aria-hidden="true" />
        </div>
        <span className={`text-[10px] mt-0.5 leading-none ${isDrawerViewActive ? 'font-extrabold' : 'font-semibold'}`}>More</span>
      </button>
    </nav>
  );
};
