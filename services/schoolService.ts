import { authFetch, db, toCamelCase } from './persistence';
import { cryptoService } from './cryptoService';
import {
  ATTENDANCE_POLICY,
  buildAttendanceLogId,
  computeAttendanceBreakdown,
  normalizeAttendanceDate,
  normalizeSession
} from './attendanceService';
import { createIdempotencyKey, computeInvoiceSummary } from './financeService';
import {
  AttendanceRecord,
  AttendanceLog,
  Certificate,
  Notice,
  ChatMessage,
  UserRole,
  Attachment,
  ProgramType,
  Announcement,
  Homework
} from '../types';

/**
 * schoolService contains all high-level business logic.
 * Every function here is end-to-end linked to the persistence layer.
 */
export const schoolService = {

  // --- REAL-TIME E2EE MESSAGING ---
  async sendMessage(senderId: string, senderName: string, senderRole: UserRole, receiverId: string, text: string, attachments: Attachment[] = []) {
    const threadId = [senderId, receiverId].sort().join(':');
    const isPublic = receiverId === 'ALL' || receiverId.startsWith('GROUP_');
    const encryptedText = isPublic
      ? text
      : await cryptoService.encrypt(text, threadId);

    const encryptedAttachments = isPublic
      ? attachments
      : await Promise.all((attachments || []).map(async (att) => ({
          ...att,
          name: await cryptoService.encrypt(att.name, threadId),
          url: await cryptoService.encrypt(att.url, threadId),
          encrypted: true
        })));

    const message: ChatMessage = {
      id: `MSG-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      senderId,
      receiverId,
      senderName,
      senderRole,
      text: encryptedText,
      timestamp: new Date().toISOString(),
      isRead: false,
      type: isPublic ? 'Broadcast' : 'Private',
      attachments: encryptedAttachments
    };

    await db.create('chats', message);
    return message;
  },

  async sendBroadcast(senderId: string, senderName: string, senderRole: UserRole, text: string, priority: 'High' | 'Medium' | 'Low' = 'Medium', targetGroup: 'All' | ProgramType = 'All', attachments: Attachment[] = []) {
    const notice = await this.broadcastNotice({
      title: `Official Bulletin from ${senderRole}`,
      content: text,
      priority,
      sender: senderName,
      targetGroup,
      attachments
    });

    const receiverId = targetGroup === 'All' ? 'ALL' : `GROUP_${targetGroup}`;
    await this.sendMessage(senderId, senderName, senderRole, receiverId, text, attachments);
    return notice;
  },

  // --- ATTENDANCE & ROLL CALL ---
  async markAttendance(
    date: string,
    records: Record<string, 'Present' | 'Absent' | 'Late'>,
    options?: { session?: string; reason?: string; updatedBy?: string }
  ) {
    const cleanDate = normalizeAttendanceDate(date);
    const session = normalizeSession(options?.session || ATTENDANCE_POLICY.defaultSession);
    const statuses = Object.values(records);
    const presentCount = statuses.filter(s => s === 'Present').length;
    const absentCount = statuses.filter(s => s === 'Absent').length;
    const lateCount = statuses.filter(s => s === 'Late').length;

    const recordId = session === ATTENDANCE_POLICY.defaultSession
      ? `AR-${cleanDate}`
      : `AR-${cleanDate}-${session.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}`;

    const summaryRecord: AttendanceRecord = {
      id: recordId,
      date: cleanDate,
      session,
      present: presentCount,
      absent: absentCount,
      late: lateCount,
      status: 'Completed'
    };

    await db.create('attendanceRecords', summaryRecord);

    const [students, existingLogs] = await Promise.all([
      db.getAll('students'),
      db.getAll('attendanceLogs')
    ]);

    const nowIso = new Date().toISOString();
    for (const student of students) {
      const status = records[student.id];
      if (!status) continue;

      // Deterministic ID per (date, session, studentId) prevents accidental duplicates
      const log: AttendanceLog = {
        id: buildAttendanceLogId(cleanDate, student.id, session),
        date: cleanDate,
        session,
        studentId: student.id,
        status,
        updatedBy: options?.updatedBy,
        reason: options?.reason,
        updatedAt: nowIso
      };
      await db.create('attendanceLogs', log);

      // Recompute attendance percentage from deduplicated real logs (never defaults to 100%)
      const mergedLogs = [
        ...existingLogs.filter(l => !(
          l.studentId === student.id &&
          normalizeAttendanceDate(l.date) === cleanDate &&
          normalizeSession(l.session) === session
        )),
        log
      ];
      const breakdown = computeAttendanceBreakdown(mergedLogs, { studentId: student.id });
      await db.update('students', student.id, {
        attendance: breakdown.hasData ? breakdown.attendanceRate : null
      });
    }

    return summaryRecord;
  },

  // --- FINANCE & LEDGER ---
  async collectPayment(invoiceId: string, method: 'Cash' | 'Online' | 'Cheque' = 'Cash') {
    const invoices = await db.getAll('invoices');
    const target = invoices.find(i => i.id === invoiceId);
    if (!target) throw new Error('Invoice reference invalid');

    const summary = computeInvoiceSummary(target);
    if (summary.outstanding <= 0) {
      return { alreadyPaid: true };
    }
    return await db.recordInvoicePayment(invoiceId, {
      amount: summary.outstanding,
      method,
      idempotencyKey: createIdempotencyKey(invoiceId, summary.outstanding)
    });
  },

  // --- DOCUMENT VERIFICATION ---
  async updateDocumentStatus(docId: string, status: Certificate['status']) {
    const update: Partial<Certificate> = {
      status,
      issueDate: status === 'Issued' ? new Date().toISOString().split('T')[0] : undefined
    };
    await db.update('certificates', docId, update);
  },

  // --- ANNOUNCEMENTS ---
  async broadcastNotice(notice: Partial<Notice>) {
    const newNotice = {
      ...notice,
      id: `N-${Date.now()}`,
      date: new Date().toISOString().split('T')[0]
    } as Notice;
    await db.create('notices', newNotice);
    return newNotice;
  },

  // --- DATA ACCESS HELPERS ---
  async getAllChats() {
    return await db.getAll('chats');
  },

  async getAllNotices() {
    return await db.getAll('notices');
  },

  async getAll(collection: any) {
    return await db.getAll(collection);
  },

  // --- FILE UPLOAD ---
  async uploadAttachment(file: File) {
    const path = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.]/g, '_')}`;
    return await db.uploadFile('attachments', path, file);
  },

  // --- ANNOUNCEMENTS ---
  async createAnnouncement(announcement: Omit<Announcement, 'id' | 'createdAt' | 'updatedAt'>) {
    const newAnnouncement: any = {
      ...announcement,
      id: `ANC-${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      class_id: (announcement.classId === 'All' || !announcement.classId) ? null : String(announcement.classId).trim(),
      created_by: announcement.createdBy,
      read_by: [],
      likes: []
    };

    delete newAnnouncement.classId;

    await db.create('announcements', newAnnouncement);
    return { ...newAnnouncement, classId: announcement.classId, readBy: [] };
  },

  async getAnnouncements(userRole: UserRole, classId?: string | string[], userId?: string) {
    const all = await db.getAll('announcements');

    const mapped = all.map((a: any) => ({
      ...a,
      classId: a.class_id || a.classId || null,
      createdBy: a.created_by || a.createdBy,
      readBy: Array.isArray(a.read_by) ? a.read_by : (Array.isArray(a.readBy) ? a.readBy : []),
      likes: Array.isArray(a.likes) ? a.likes : []
    }));

    if (userRole === UserRole.FOUNDER || userRole === UserRole.ADMIN) {
      return mapped;
    }

    return mapped.filter((a: any) => {
      if (userId && a.createdBy === userId) return true;
      if (!a.classId || a.classId === 'All' || String(a.classId) === 'null') return true;
      if (!classId || (Array.isArray(classId) && classId.length === 0)) return false;

      const announcementClass = String(a.classId).trim();
      if (Array.isArray(classId)) {
        return classId.some(c => String(c).trim() === announcementClass);
      }

      return announcementClass === String(classId).trim();
    });
  },

  async deleteAnnouncement(id: string) {
    await db.delete('announcements', id);
  },

  async updateAnnouncement(id: string, updates: Partial<Announcement>) {
    const dbUpdates: any = { ...updates, updatedAt: new Date().toISOString() };
    if ('classId' in updates) {
      const cid = updates.classId;
      dbUpdates.class_id = (cid === 'All' || !cid) ? null : String(cid).trim();
      delete dbUpdates.classId;
    }
    await db.update('announcements', id, dbUpdates);
  },

  async markAnnouncementAsRead(id: string, userId: string) {
    if (!userId) return;
    const all = await db.getAll('announcements');
    const announcement = all.find(a => a.id === id);

    if (announcement) {
      const readBy = Array.isArray(announcement.readBy) ? announcement.readBy : [];
      if (!readBy.includes(userId)) {
        await db.update('announcements', id, { readBy: [...readBy, userId] });
      }
    }
  },

  async toggleAnnouncementLike(id: string, userId: string) {
    if (!userId) return [];
    const all = await db.getAll('announcements');
    const announcement = all.find(a => a.id === id);

    if (announcement) {
      const likes = Array.isArray(announcement.likes) ? announcement.likes : [];
      const newLikes = likes.includes(userId)
        ? likes.filter(uid => uid !== userId)
        : [...likes, userId];
      await db.update('announcements', id, { likes: newLikes });
      return newLikes;
    }
    return [];
  },

  // --- HOMEWORK ---
  async createHomework(homework: Omit<Homework, 'id'>) {
    const newHomework: Homework = {
      ...homework,
      id: `HW-${Date.now()}`,
      createdAt: new Date().toISOString(),
      status: homework.status || 'Ongoing'
    };
    await db.create('homework', newHomework);
    return newHomework;
  },

  async updateHomework(id: string, updates: Partial<Homework>) {
    await db.update('homework', id, updates);
  },

  async getHomework(role: UserRole, classId?: string | string[], studentId?: string | string[]) {
    const all = await db.getAll('homework') || [];

    if (role === UserRole.ADMIN || role === UserRole.FOUNDER) {
      return all;
    }

    if (role === UserRole.TEACHER) {
      if (!classId || (Array.isArray(classId) && classId.length === 0)) return all;
      return all.filter((h: any) => {
        if (!h.program || h.program === 'All') return true;
        if (Array.isArray(classId)) return classId.includes(h.program);
        return h.program === classId;
      });
    }

    return all.filter((h: any) => {
      if (h.studentId) {
        if (Array.isArray(studentId)) return studentId.includes(h.studentId);
        return h.studentId === studentId;
      }

      if (!h.program || h.program === 'All') return true;
      if (Array.isArray(classId)) return classId.includes(h.program);
      return h.program === classId;
    });
  },

  async deleteHomework(id: string) {
    await db.delete('homework', id);
  },

  // --- MESSAGING HELPERS ---
  async getMessagesForThread(participantA: string, participantB: string) {
    const rawMessages = await db.getChatMessages(participantA, participantB);
    const messages = rawMessages.map(toCamelCase) as ChatMessage[];
    const threadId = [participantA, participantB].sort().join(':');

    return await Promise.all(messages.map(async (msg) => {
      try {
        if (msg.type === 'Broadcast') return msg;
        const decryptedText = await cryptoService.decrypt(msg.text, threadId);
        const decryptedAttachments = Array.isArray(msg.attachments)
          ? await Promise.all(msg.attachments.map(async (att: any) => {
              if (!att) return att;
              const decName = att.name?.startsWith('ENC:') ? await cryptoService.decrypt(att.name, threadId) : att.name;
              const decUrl = att.url?.startsWith('ENC:') ? await cryptoService.decrypt(att.url, threadId) : att.url;
              return { ...att, name: decName, url: decUrl };
            }))
          : msg.attachments;
        return { ...msg, text: decryptedText, attachments: decryptedAttachments };
      } catch (e) {
        console.warn('Could not decrypt message, returning as is.', msg.id);
        return msg;
      }
    }));
  },

  async decryptPreview(text: string, participantA: string, participantB: string): Promise<string> {
    if (!text) return '';
    if (!text.startsWith('ENC:')) return text;
    const threadId = [participantA, participantB].sort().join(':');
    return await cryptoService.decrypt(text, threadId);
  },

  async getAllThreads(currentUserId?: string) {
    if (!currentUserId) return [];
    return await db.getChatThreads(currentUserId);
  },

  async markThreadAsRead(userId: string, partnerId: string) {
    if (!userId || !partnerId) return;
    await db.markChatThreadReadLocal(userId, partnerId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jois:chat-read', { detail: { userId, partnerId } }));
    }
    try {
      const res = await authFetch('/api/chats/read', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, partnerId })
      });
      if (res.status === 404 || res.status === 405) {
        await authFetch('/api/chats/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, partnerId })
        });
      }
    } catch {}
  }
};
