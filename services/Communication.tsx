import React, { useState, useEffect, useCallback } from 'react';
import { schoolService } from '../services/schoolService';
import { CreateAnnouncementModal } from './CreateAnnouncementModal';
import { ChatWindow } from './ChatWindow';
import { ChatSidebar } from './ChatSidebar';
import { NewChatModal } from './NewChatModal';
import { UserRole, Announcement } from '../types';
import { Megaphone, MessageSquare, Plus, Trash2, Edit, Heart } from 'lucide-react';
import { ToastType } from '../components/Toast';

interface CommunicationProps {
  role: UserRole;
  currentUser: any;
  showToast: (title: string, type?: ToastType, description?: string) => void;
}

export const Communication: React.FC<CommunicationProps> = ({ role, currentUser, showToast }) => {
  const [activeTab, setActiveTab] = useState<'announcements' | 'chats'>('announcements');
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [threads, setThreads] = useState<any[]>([]);
  const [activeRecipient, setActiveRecipient] = useState<{ id: string; name: string; role: UserRole | string; image?: string } | null>(null);
  const [userMap, setUserMap] = useState<Record<string, { name: string; role: string; image?: string }>>({});
  const [isCreateModalOpen, setOpen] = useState(false);
  const [isNewChatOpen, setIsNewChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [classTeacherMap, setClassTeacherMap] = useState<Record<string, string>>({});
  const [contacts, setContacts] = useState<any[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState(true);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const currentUserId = role === UserRole.PARENT
    ? (currentUser?.parentId || currentUser?.id || `${role}-USER`)
    : (currentUser?.id || `${role}-USER`);
  const currentUserName = role === UserRole.PARENT
    ? (currentUser?.fatherName || currentUser?.motherName || (currentUser?.name ? `${currentUser.name}'s Parent` : 'Parent'))
    : (currentUser?.name || currentUser?.firstName || role);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoadError(null);
      if (activeTab === 'announcements') setLoadingAnnouncements(true);
      else setLoadingThreads(true);
    }

    try {
      const allThreads = await schoolService.getAllThreads(currentUserId);
      const myThreads = (allThreads || []).filter((t: any) => Array.isArray(t?.participants) && t.participants.includes(currentUserId));
      const totalUnread = myThreads.reduce((sum: number, t: any) => sum + (t.unreadCount || 0), 0);
      setUnreadCount(totalUnread);

      if (activeTab === 'announcements') {
        const [data, staffList, studentsList] = await Promise.all([
          schoolService.getAnnouncements(role, undefined, currentUserId),
          (role === UserRole.ADMIN || role === UserRole.FOUNDER) ? schoolService.getAll('staff').catch(() => []) : Promise.resolve([]),
          role === UserRole.PARENT ? schoolService.getAll('students').catch(() => []) : Promise.resolve([])
        ]);

        if (role === UserRole.ADMIN || role === UserRole.FOUNDER) {
          const map: Record<string, string> = {};
          (staffList || []).forEach((s: any) => {
            const assignedClass = s.classAssigned || s.class_assigned;
            if (s.role === 'Teacher' && assignedClass) {
              map[assignedClass] = s.name;
            }
          });
          setClassTeacherMap(map);
        }

        const classSet = new Set<string>();
        if (role === UserRole.TEACHER) {
          const cls = currentUser?.classAssigned || currentUser?.class_assigned;
          if (cls) classSet.add(String(cls).trim().toLowerCase());
        } else if (role === UserRole.PARENT) {
          if (Array.isArray(currentUser?.children)) {
            currentUser.children.forEach((c: any) => {
              const p = c?.program || c?.classId;
              if (p) classSet.add(String(p).trim().toLowerCase());
            });
          }
          (studentsList || []).forEach((s: any) => {
            if (s?.program) classSet.add(String(s.program).trim().toLowerCase());
          });
          const fallbackProg = currentUser?.program || currentUser?.classId;
          if (fallbackProg) classSet.add(String(fallbackProg).trim().toLowerCase());
        }

        const filteredData = (data || []).filter((item: Announcement) => {
          if (role === UserRole.ADMIN || role === UserRole.FOUNDER) return true;
          if (item.createdBy && item.createdBy === currentUserId) return true;
          const target = item.classId ? String(item.classId).trim().toLowerCase() : '';
          if (!target || target === 'all' || target === 'null') return true;
          if (classSet.size === 0) return false;
          return classSet.has(target);
        });

        setAnnouncements(filteredData.sort((a, b) => {
          if (a.isPinned && !b.isPinned) return -1;
          if (!a.isPinned && b.isPinned) return 1;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }));
      } else {
        const [students, staff] = await Promise.all([
          schoolService.getAll('students'),
          schoolService.getAll('staff')
        ]);

        const map: Record<string, { name: string; role: string; image?: string }> = {};
        const allowedContacts: any[] = [];

        const addContact = (id: string, info: any) => {
          if (id && id !== currentUserId && !allowedContacts.find(c => c.id === id)) {
            allowedContacts.push({ id, ...info });
          }
        };

        (staff || []).forEach((s: any) => {
          map[s.id] = { name: s.name, role: s.role, image: s.image };
        });

        (students || []).forEach((s: any) => {
          map[s.id] = { name: s.name, role: 'Student', image: s.image };
          const pid = s.parentId || `PAR-${s.id}`;
          const pName = s.fatherName || s.motherName || `${s.name}'s Parent`;
          map[pid] = { name: pName, role: 'Parent', image: s.image };
        });

        if (!map['ADM-001']) {
          map['ADM-001'] = { name: 'School Office (Admin)', role: 'Admin' };
        }
        if (!map['FND-001']) {
          map['FND-001'] = { name: 'School Founder', role: 'Founder' };
        }

        if (role === UserRole.ADMIN || role === UserRole.FOUNDER) {
          addContact('ADM-001', map['ADM-001']);
          addContact('FND-001', map['FND-001']);
          (staff || []).forEach((s: any) => addContact(s.id, map[s.id]));
          (students || []).forEach((s: any) => {
            const pid = s.parentId || `PAR-${s.id}`;
            addContact(pid, map[pid]);
          });
        } else if (role === UserRole.TEACHER) {
          const teacherClass = currentUser?.classAssigned || currentUser?.class_assigned;
          addContact('ADM-001', map['ADM-001']);
          addContact('FND-001', map['FND-001']);
          (staff || []).forEach((s: any) => {
            if (s.role === 'Admin' || s.role === 'Principal' || s.role === 'Teacher') {
              addContact(s.id, map[s.id]);
            }
          });
          (students || []).forEach((s: any) => {
            if (!teacherClass || s.program === teacherClass) {
              const pid = s.parentId || `PAR-${s.id}`;
              addContact(pid, map[pid]);
            }
          });
        } else if (role === UserRole.PARENT) {
          addContact('ADM-001', map['ADM-001']);
          addContact('FND-001', map['FND-001']);
          const parentPrograms = new Set<string>(
            (students || []).map((s: any) => s.program).filter(Boolean)
          );
          if (currentUser?.program) parentPrograms.add(currentUser.program);

          (staff || []).forEach((s: any) => {
            if (s.role === 'Admin' || s.role === 'Principal') addContact(s.id, map[s.id]);
            if (s.role === 'Teacher') {
              const teacherProgram = s.classAssigned || s.class_assigned;
              if (parentPrograms.size === 0 || !teacherProgram || parentPrograms.has(teacherProgram)) {
                addContact(s.id, map[s.id]);
              }
            }
          });
        }

        map[currentUserId] = { name: currentUserName, role };
        // Update userMap & contacts BEFORE setting threads so names always render immediately
        setUserMap(map);
        setContacts(allowedContacts);
        setThreads(myThreads);
      }
    } catch (err: any) {
      if (!silent) {
        setLoadError(err?.message || 'Unable to load messages right now. Please try again.');
      }
    } finally {
      if (!silent) {
        setLoadingAnnouncements(false);
        setLoadingThreads(false);
      }
    }
  }, [role, activeTab, currentUser, currentUserId, currentUserName]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const clearThreadUnreadLocally = useCallback((partnerId: string) => {
    if (!partnerId) return;
    setThreads(prev => {
      const next = prev.map(t =>
        Array.isArray(t.participants) && t.participants.includes(partnerId)
          ? { ...t, unreadCount: 0 }
          : t
      );
      setUnreadCount(next.reduce((sum: number, t: any) => sum + (t.unreadCount || 0), 0));
      return next;
    });
  }, []);

  useEffect(() => {
    const handleRealtime = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const col = detail?.payload?.collection;
      if (col === 'chats' || col === 'announcements' || col === 'notices' || detail?.eventName === 'chat_read') {
        loadData({ silent: true });
      }
    };
    const handleLocalChatRead = (e: Event) => {
      const partnerId = (e as CustomEvent)?.detail?.partnerId;
      if (partnerId) {
        clearThreadUnreadLocally(partnerId);
      }
    };
    const handleOpenChat = (e: Event) => {
      const target = (e as CustomEvent)?.detail;
      if (target?.id) {
        setActiveTab('chats');
        setActiveRecipient({
          id: target.id,
          ...(userMap[target.id] || { name: target.name || target.id, role: target.role || 'User' })
        });
        clearThreadUnreadLocally(target.id);
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    window.addEventListener('jois:chat-read', handleLocalChatRead);
    window.addEventListener('jois:open-chat', handleOpenChat);
    return () => {
      window.removeEventListener('jois:realtime', handleRealtime);
      window.removeEventListener('jois:chat-read', handleLocalChatRead);
      window.removeEventListener('jois:open-chat', handleOpenChat);
    };
  }, [loadData, userMap, clearThreadUnreadLocally]);

  const handleMarkAsRead = async (announcement: Announcement) => {
    if (!announcement.readBy?.includes(currentUserId)) {
      await schoolService.markAnnouncementAsRead(announcement.id, currentUserId);
      setAnnouncements(prev => prev.map(a =>
        a.id === announcement.id ? { ...a, readBy: [...(a.readBy || []), currentUserId] } : a
      ));
    }
  };

  const handleLikeAnnouncement = async (id: string) => {
    try {
      const updatedLikes = await schoolService.toggleAnnouncementLike(id, currentUserId);
      setAnnouncements(prev => prev.map(a => a.id === id ? { ...a, likes: updatedLikes } : a));
    } catch (error) {
      console.error('Failed to like announcement:', error);
    }
  };

  const handlePostNotice = async (data: { title: string; message: string; classId: string | null; attachments: any[]; isPinned: boolean }) => {
    try {
      if (editingAnnouncement) {
        await schoolService.updateAnnouncement(editingAnnouncement.id, data);
        showToast('Announcement updated successfully', 'success');
      } else {
        await schoolService.createAnnouncement({
          title: data.title,
          message: data.message,
          createdBy: currentUserId,
          role,
          classId: data.classId,
          attachments: data.attachments,
          isPinned: data.isPinned
        });
        showToast('Announcement posted successfully', 'success');
      }
      await loadData({ silent: true });
      setEditingAnnouncement(null);
    } catch (error: any) {
      console.error('Failed to save announcement:', error);
      const msg = error?.message || 'Failed to save announcement';
      showToast('Failed to save announcement', 'error', msg);
      throw new Error(msg);
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    if (window.confirm('Are you sure you want to delete this announcement?')) {
      try {
        await schoolService.deleteAnnouncement(id);
        showToast('Announcement deleted successfully', 'success');
        loadData();
      } catch {
        showToast('Failed to delete announcement', 'error');
      }
    }
  };

  const handleThreadSelect = (threadId: string) => {
    const thread = threads.find(t => t.threadId === threadId);
    if (thread) {
      const otherId = thread.participants.find((p: string) => p !== currentUserId);
      if (otherId) {
        setActiveRecipient({ id: otherId, ...(userMap[otherId] || { name: otherId, role: 'User' }) });
        clearThreadUnreadLocally(otherId);
      }
    }
  };

  const selectedThreadId = activeRecipient ? [currentUserId, activeRecipient.id].sort().join(':') : null;

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col bg-slate-50 overflow-hidden">
      <div className={`bg-white border-b border-gray-200 px-2.5 py-2 sm:px-6 sm:py-3.5 flex-col md:flex-row justify-between items-center gap-2 md:gap-0 shrink-0 shadow-sm md:shadow-none ${activeTab === 'chats' && activeRecipient ? 'hidden md:flex' : 'flex'}`}>
        <div className="flex space-x-1 bg-slate-100 p-1 rounded-xl w-full md:w-auto min-w-0">
          <button
            onClick={() => setActiveTab('announcements')}
            className={`flex-1 md:flex-none justify-center flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all min-w-0 ${activeTab === 'announcements' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Megaphone className="w-4 h-4 shrink-0" /> <span className="truncate">Announcements</span>
          </button>
          <button
            onClick={() => setActiveTab('chats')}
            className={`flex-1 md:flex-none justify-center flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2.5 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all min-w-0 ${activeTab === 'chats' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" /> <span className="truncate">Messages</span>
            {unreadCount > 0 && (
              <span className="bg-red-500 text-white text-[10px] sm:text-xs font-bold px-1.5 sm:px-2 py-0.5 rounded-full shrink-0">{unreadCount}</span>
            )}
          </button>
        </div>

        {activeTab === 'announcements' && (role === UserRole.ADMIN || role === UserRole.FOUNDER || role === UserRole.TEACHER) && (
          <button
            onClick={() => { setEditingAnnouncement(null); setOpen(true); }}
            className="w-full md:w-auto flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold hover:bg-blue-700 transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" /> New Announcement
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
        {activeTab === 'announcements' ? (
          <div className="h-full overflow-y-auto p-4 md:p-6 bg-slate-50/50">
            <div className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 pb-24 md:pb-6">
              {loadError && !loadingAnnouncements && (
                <div className="col-span-full flex items-center justify-between gap-3 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                  <span>{loadError}</span>
                  <button type="button" onClick={() => loadData()} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white shrink-0">
                    Retry
                  </button>
                </div>
              )}
              {loadingAnnouncements ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <div key={idx} className="p-5 sm:p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4 animate-pulse">
                    <div className="flex justify-between">
                      <div className="h-5 w-24 bg-slate-200 rounded" />
                      <div className="h-4 w-16 bg-slate-100 rounded" />
                    </div>
                    <div className="h-5 w-3/4 bg-slate-200 rounded" />
                    <div className="space-y-2">
                      <div className="h-3.5 w-full bg-slate-100 rounded" />
                      <div className="h-3.5 w-5/6 bg-slate-100 rounded" />
                    </div>
                    <div className="pt-3 border-t border-slate-100 flex justify-between">
                      <div className="h-4 w-20 bg-slate-100 rounded" />
                      <div className="h-6 w-16 bg-slate-200 rounded-full" />
                    </div>
                  </div>
                ))
              ) : announcements.length === 0 ? (
                <div className="col-span-full text-center py-12 text-slate-400">
                  <Megaphone className="w-12 h-12 mx-auto mb-3 opacity-20" />
                  <p className="text-sm font-medium">No announcements yet</p>
                </div>
              ) : (
                announcements.map((item) => {
                  const isUnread = !item.readBy?.includes(currentUserId);
                  return (
                    <div
                      key={item.id}
                      onClick={() => handleMarkAsRead(item)}
                      className="pro-card p-5 sm:p-6 flex flex-col group cursor-pointer bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-lg transition-all"
                    >
                      <div className="flex justify-between items-start mb-3">
                        <span className="px-2.5 py-1 rounded bg-blue-50 text-blue-600 text-xs font-bold uppercase tracking-wider">{item.classId || 'All Classes'}</span>
                        <span className="text-xs text-slate-400 font-bold uppercase">{new Date(item.createdAt).toLocaleDateString()}</span>
                      </div>
                      <h4 className="text-base sm:text-lg font-bold text-slate-900 mb-2 group-hover:text-blue-600 transition-colors leading-snug">{item.title}</h4>
                      <p className="text-slate-600 text-xs sm:text-sm mb-6 flex-1 whitespace-pre-wrap leading-relaxed">{item.message}</p>

                      {item.attachments && item.attachments.length > 0 && (
                        <div className="mb-4 flex gap-2 overflow-x-auto">
                          {item.attachments.map((att, idx) => (
                            <a
                              key={idx}
                              href={att.url}
                              download={att.name}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              📎 {att.name}
                            </a>
                          ))}
                        </div>
                      )}

                      <div className="pt-3.5 border-t border-slate-100 flex justify-between items-center mt-auto">
                        <span className="text-xs font-bold text-slate-500 uppercase">By: {item.role}</span>
                        <div className="flex items-center gap-2">
                          {role !== UserRole.PARENT && (
                            <div className="flex items-center gap-1">
                              {item.createdBy === currentUserId && (
                                <button onClick={(e) => { e.stopPropagation(); setEditingAnnouncement(item); setOpen(true); }} className="text-slate-400 hover:text-blue-500 p-1.5 rounded-full hover:bg-blue-50" title="Edit"><Edit className="w-4 h-4" /></button>
                              )}
                              {((role === UserRole.ADMIN || role === UserRole.FOUNDER) || (item.createdBy === currentUserId)) && (
                                <button onClick={(e) => { e.stopPropagation(); handleDeleteAnnouncement(item.id); }} className="text-slate-400 hover:text-red-500 p-1.5 rounded-full hover:bg-red-50" title="Delete"><Trash2 className="w-4 h-4" /></button>
                              )}
                            </div>
                          )}
                          <button
                            onClick={(e) => { e.stopPropagation(); handleLikeAnnouncement(item.id); }}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 ${item.likes?.includes(currentUserId) ? 'bg-rose-50 text-rose-500 border border-rose-100' : 'bg-slate-50 text-slate-600 border border-slate-100'}`}
                          >
                            <Heart className={`w-3.5 h-3.5 ${item.likes?.includes(currentUserId) ? 'fill-current' : ''}`} />
                            <span>{item.likes?.length ?? 0}</span>
                          </button>
                          <span className={`text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded ${item.isPinned ? 'bg-blue-500 text-white' : isUnread ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-500'}`}>
                            {item.isPinned ? 'Pinned' : isUnread ? 'New' : 'Read'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="h-full min-h-0 min-w-0 flex overflow-hidden">
            <div className={`h-full min-h-0 min-w-0 overflow-hidden bg-white md:border-r border-slate-200 md:w-80 lg:w-96 shrink-0 ${activeRecipient ? 'hidden md:block' : 'w-full'}`}>
              <ChatSidebar
                currentUser={{ id: currentUserId, name: currentUserName, role }}
                threads={threads}
                loading={loadingThreads}
                selectedThreadId={selectedThreadId}
                onSelectThread={handleThreadSelect}
                userMap={userMap}
                onNewChat={() => setIsNewChatOpen(true)}
              />
            </div>
            <div className={`flex-1 min-w-0 min-h-0 overflow-hidden bg-slate-50/50 h-full ${activeRecipient ? 'flex flex-col' : 'hidden md:flex md:flex-col'}`}>
              {activeRecipient ? (
                <ChatWindow
                  currentUser={{ id: currentUserId, name: currentUserName, role }}
                  recipient={{ ...activeRecipient, role: activeRecipient.role as UserRole }}
                  onClose={() => setActiveRecipient(null)}
                  onMessageSent={() => loadData({ silent: true })}
                  showToast={showToast}
                />
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 p-6">
                  <MessageSquare className="w-16 h-16 mb-4 opacity-20 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-500">Select a conversation or start a New Chat</p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <CreateAnnouncementModal
        isOpen={isCreateModalOpen}
        onClose={() => { setOpen(false); setEditingAnnouncement(null); }}
        onSubmit={handlePostNotice}
        userRole={role}
        userClassId={currentUser?.classAssigned || currentUser?.class_assigned || currentUser?.program}
        initialData={editingAnnouncement}
        classTeacherMap={classTeacherMap}
      />

      <NewChatModal
        isOpen={isNewChatOpen}
        onClose={() => setIsNewChatOpen(false)}
        onSelectUser={(user) => { setActiveRecipient(user); setIsNewChatOpen(false); }}
        contacts={contacts}
      />
    </div>
  );
};
