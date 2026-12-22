import React, { useState, useEffect } from 'react';
import { UserRole, ChatMessage } from '../types';
import { Search, Plus, Check, CheckCheck, Lock, FileText, BellRing } from 'lucide-react';
import { schoolService } from './schoolService';

interface ChatThread {
  threadId: string;
  participants: string[];
  lastMessage: ChatMessage;
  messageCount?: number;
  unreadCount?: number;
}

interface ChatSidebarProps {
  currentUser: { id: string; name: string; role: UserRole };
  threads: ChatThread[];
  loading?: boolean;
  selectedThreadId: string | null;
  onSelectThread: (threadId: string) => void;
  userMap: Record<string, { name: string; role: string; image?: string }>;
  onNewChat: () => void;
}

function formatThreadTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return 'Yesterday';
  }
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function stripReplyEnvelope(text: string): string {
  if (text.startsWith('__REPLY__:')) {
    const splitIdx = text.indexOf('::');
    if (splitIdx !== -1) return text.slice(splitIdx + 2);
  }
  return text;
}

export const ChatSidebar: React.FC<ChatSidebarProps> = ({
  currentUser,
  threads,
  loading = false,
  selectedThreadId,
  onSelectThread,
  userMap,
  onNewChat
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [decryptedPreviews, setDecryptedPreviews] = useState<Record<string, string>>({});
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    let active = true;
    const decryptAll = async () => {
      const result: Record<string, string> = {};
      for (const thread of threads) {
        const otherId = thread.participants.find(p => p !== currentUser.id) || thread.participants[0];
        if (thread.lastMessage?.text) {
          const dec = await schoolService.decryptPreview(thread.lastMessage.text, currentUser.id, otherId);
          result[thread.threadId] = stripReplyEnvelope(dec);
        }
      }
      if (active) setDecryptedPreviews(result);
    };
    decryptAll();
    return () => { active = false; };
  }, [threads, currentUser.id]);

  const sortedThreads = [...threads].sort((a, b) => {
    const ta = new Date(a.lastMessage?.timestamp || 0).getTime();
    const tb = new Date(b.lastMessage?.timestamp || 0).getTime();
    return tb - ta;
  });

  const filteredThreads = sortedThreads.filter(thread => {
    if (filterMode === 'unread' && !(thread.unreadCount && thread.unreadCount > 0)) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const otherId = thread.participants.find(p => p !== currentUser.id) || thread.participants[0];
    const otherUser = userMap[otherId] || { name: otherId, role: '' };
    const preview = decryptedPreviews[thread.threadId] || thread.lastMessage?.text || '';
    return otherUser.name.toLowerCase().includes(q) || otherUser.role.toLowerCase().includes(q) || preview.toLowerCase().includes(q);
  });

  const totalUnreadThreads = threads.filter(t => (t.unreadCount || 0) > 0).length;

  const enableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
    } catch {}
  };

  return (
    <div className="w-full min-w-0 min-h-0 bg-white flex flex-col h-full overflow-hidden">
      {/* WhatsApp-style Top Header */}
      <div className="px-3.5 py-3 bg-[#075E54] text-white flex items-center justify-between gap-2 shrink-0 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center font-bold text-base shrink-0">
            {currentUser.name?.[0] || 'U'}
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold leading-tight truncate">Chats</h3>
            <p className="text-xs text-emerald-100 flex items-center gap-1 mt-0.5">
              <Lock className="w-3 h-3 shrink-0" /> End-to-End Encrypted
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={enableBrowserNotifications}
              title="Enable desktop alert notifications"
              aria-label="Enable desktop notifications"
              className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors"
            >
              <BellRing className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onNewChat}
            className="px-3.5 py-1.5 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" /> New
          </button>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="p-3 border-b border-slate-100 space-y-2.5 bg-slate-50/70 shrink-0">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search or start new chat..."
            aria-label="Search conversations"
            className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#075E54]"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
              filterMode === 'all' ? 'bg-[#D9FDD3] text-[#075E54]' : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            All ({threads.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('unread')}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
              filterMode === 'unread' ? 'bg-[#D9FDD3] text-[#075E54]' : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            Unread ({totalUnreadThreads})
          </button>
        </div>
      </div>

      {/* Thread List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {loading ? (
          Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="px-3.5 py-3.5 flex items-center gap-3 animate-pulse bg-white">
              <div className="w-10 h-10 rounded-full bg-slate-200 shrink-0" />
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex justify-between gap-2">
                  <div className="h-3.5 w-32 bg-slate-200 rounded" />
                  <div className="h-3 w-10 bg-slate-100 rounded" />
                </div>
                <div className="h-3 w-4/5 bg-slate-100 rounded" />
              </div>
            </div>
          ))
        ) : filteredThreads.map(thread => {
          const otherId = thread.participants.find(p => p !== currentUser.id) || thread.participants[0];
          const otherUser = userMap[otherId] || { name: otherId || 'School Contact', role: 'User' };
          const isSelected = selectedThreadId === thread.threadId;
          const isSentByMe = thread.lastMessage?.senderId === currentUser.id;
          const hasAttachment = Array.isArray(thread.lastMessage?.attachments) && thread.lastMessage.attachments.length > 0;
          const previewText = decryptedPreviews[thread.threadId] ?? (thread.lastMessage?.text?.startsWith('ENC:') ? 'Encrypted message' : thread.lastMessage?.text || '');
          const unread = thread.unreadCount || 0;

          return (
            <button
              key={thread.threadId}
              type="button"
              onClick={() => onSelectThread(thread.threadId)}
              className={`w-full text-left px-3 py-3 sm:px-4 sm:py-3.5 flex items-center gap-2.5 sm:gap-3 transition-colors min-w-0 ${
                isSelected ? 'bg-[#F0F2F5]' : 'hover:bg-slate-50 bg-white'
              }`}
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-emerald-100 text-[#075E54] flex items-center justify-center font-bold text-sm sm:text-base overflow-hidden shrink-0 border border-slate-200">
                {otherUser.image ? (
                  <img src={otherUser.image} alt={otherUser.name} className="w-full h-full object-cover" />
                ) : (
                  otherUser.name[0]?.toUpperCase() || 'U'
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-center gap-1.5 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h4 className="font-bold text-sm text-slate-900 truncate">{otherUser.name}</h4>
                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                      {otherUser.role}
                    </span>
                  </div>
                  <span className={`text-[11px] shrink-0 font-medium ${unread > 0 ? 'text-[#25D366]' : 'text-slate-400'}`}>
                    {formatThreadTime(thread.lastMessage?.timestamp)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 mt-1 min-w-0">
                  <p className="text-xs sm:text-sm text-slate-500 truncate flex items-center gap-1 min-w-0">
                    {isSentByMe && (
                      thread.lastMessage?.isRead ? (
                        <CheckCheck className="w-4 h-4 text-sky-500 shrink-0" />
                      ) : (
                        <Check className="w-4 h-4 text-slate-400 shrink-0" />
                      )
                    )}
                    {hasAttachment && <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />}
                    <span className="truncate">{previewText || 'PDF / Attachment'}</span>
                  </p>
                  {unread > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#25D366] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}

        {!loading && filteredThreads.length === 0 && (
          <div className="p-8 text-center text-slate-400 text-sm">
            {searchQuery || filterMode === 'unread' ? 'No matching conversations.' : 'No conversations yet. Click "+ New" to chat with a Teacher, Parent, or Admin.'}
          </div>
        )}
      </div>
    </div>
  );
};
