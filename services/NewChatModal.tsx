import React, { useState, useMemo } from 'react';
import { X, Search, User } from 'lucide-react';

interface Contact {
  id: string;
  name: string;
  role: string;
  image?: string;
}

interface NewChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectUser: (user: Contact) => void;
  contacts: Contact[];
}

export const NewChatModal: React.FC<NewChatModalProps> = ({ isOpen, onClose, onSelectUser, contacts }) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'All' | 'Admin' | 'Teacher' | 'Parent'>('All');

  const filteredContacts = useMemo(() => {
    return contacts.filter(c => {
      const r = (c.role || '').toLowerCase();
      const matchesRole =
        roleFilter === 'All' ||
        (roleFilter === 'Admin' && (r.includes('admin') || r.includes('founder') || r.includes('principal'))) ||
        (roleFilter === 'Teacher' && r.includes('teacher')) ||
        (roleFilter === 'Parent' && r.includes('parent'));
      if (!matchesRole) return false;
      if (!search.trim()) return true;
      const lowerSearch = search.toLowerCase();
      return c.name.toLowerCase().includes(lowerSearch) || c.role.toLowerCase().includes(lowerSearch);
    });
  }, [contacts, search, roleFilter]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <h3 className="font-bold text-slate-900 text-base sm:text-lg">New Encrypted Message</h3>
          <button onClick={onClose} className="p-2 hover:bg-slate-200 rounded-full transition-colors">
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-100 space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search people..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 bg-slate-100 border-transparent focus:bg-white border focus:border-blue-500 rounded-xl text-sm font-medium focus:outline-none transition-all"
              autoFocus
            />
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {(['All', 'Admin', 'Teacher', 'Parent'] as const).map(rf => (
              <button
                key={rf}
                type="button"
                onClick={() => setRoleFilter(rf)}
                className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${
                  roleFilter === rf ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {rf}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 custom-scrollbar">
          {filteredContacts.length === 0 ? (
            <div className="text-center py-8 text-slate-400 text-sm font-medium">No users found</div>
          ) : (
            filteredContacts.map(contact => (
              <button
                key={contact.id}
                onClick={() => onSelectUser(contact)}
                className="w-full flex items-center gap-3.5 p-3 hover:bg-blue-50 rounded-xl transition-colors text-left group"
              >
                <div className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center overflow-hidden border border-slate-200 group-hover:border-blue-200 shrink-0">
                  {contact.image ? (
                    <img src={contact.image} alt={contact.name} className="w-full h-full object-cover" />
                  ) : (
                    <User className="w-5 h-5 text-slate-500" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-slate-900 text-sm sm:text-base">{contact.name}</div>
                  <div className="text-xs text-slate-500 font-semibold">{contact.role}</div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};