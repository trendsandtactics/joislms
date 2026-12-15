import React, { useState, useRef, useEffect } from 'react';
import { X, Send, Loader2, Paperclip, Image as ImageIcon, Trash2, Edit, Calendar, User } from 'lucide-react';
import { UserRole, ProgramType, Attachment, Student } from '../types';
import { schoolService } from './schoolService';

interface CreateHomeworkModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: { title: string; description: string; subject: string; dueDate: string; program: string; attachments: Attachment[]; studentId?: string | null; status?: 'Ongoing' | 'Closed' }) => Promise<void>;
  userRole: UserRole;
  userClassId?: string;
  initialData?: any;
}

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];
const SUBJECTS = ['Mathematics', 'Science', 'English', 'Art', 'Music', 'Physical Education', 'General Knowledge'];

export const CreateHomeworkModal: React.FC<CreateHomeworkModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  userRole,
  userClassId,
  initialData
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subject, setSubject] = useState(SUBJECTS[0]);
  const [dueDate, setDueDate] = useState('');
  const [program, setProgram] = useState<string>('Little Seeds');
  const [status, setStatus] = useState<'Ongoing' | 'Closed'>('Ongoing');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAdminOrFounder = userRole === UserRole.ADMIN || userRole === UserRole.FOUNDER;
  const hasLockedTeacherClass = !isAdminOrFounder && Boolean(userClassId);

  useEffect(() => {
    if (isOpen) {
      schoolService.getAll('students').then((data) => setStudents(data || []));
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      if (initialData) {
        setTitle(initialData.title || '');
        setDescription(initialData.description || '');
        setSubject(initialData.subject || SUBJECTS[0]);
        setDueDate(initialData.dueDate || '');
        setProgram(hasLockedTeacherClass ? (userClassId as string) : (initialData.program || 'Little Seeds'));
        setStatus(initialData.status === 'Closed' ? 'Closed' : 'Ongoing');
        setAttachments(initialData.attachments || []);
        setSelectedStudent(initialData.studentId || '');
      } else {
        setTitle('');
        setDescription('');
        setSubject(SUBJECTS[0]);
        setDueDate('');
        setStatus('Ongoing');
        setAttachments([]);
        setProgram(hasLockedTeacherClass ? (userClassId as string) : 'Little Seeds');
        setSelectedStudent('');
      }
    }
  }, [isOpen, initialData, hasLockedTeacherClass, userClassId]);

  if (!isOpen) return null;

  const effectiveProgram = hasLockedTeacherClass ? (userClassId as string) : program;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setIsUploading(true);
      setErrorMsg(null);
      try {
        const url = await schoolService.uploadAttachment(file);
        const newAttachment: Attachment = {
          name: file.name,
          url: url,
          type: file.type.startsWith('image/') ? 'image' : 'document',
          size: `${(file.size / 1024).toFixed(1)} KB`
        };
        setAttachments(prev => [...prev, newAttachment]);
      } catch (error: any) {
        setErrorMsg(error?.message || 'Failed to upload attachment.');
      } finally {
        setIsUploading(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        subject,
        dueDate,
        program: effectiveProgram,
        attachments,
        studentId: selectedStudent || null,
        status
      });
      onClose();
    } catch (error: any) {
      setErrorMsg(error?.message || 'Failed to save homework assignment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter students based on active program
  const availableStudents = students.filter(s => s.program === effectiveProgram);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-[2rem] w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh] border border-white/20">
        <div className="px-8 py-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <div>
            <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight">{initialData ? 'Edit Homework' : 'Assign Homework'}</h3>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">{initialData ? 'Update assignment details' : 'Create new assignment'}</p>
          </div>
          <button type="button" onClick={onClose} className="w-10 h-10 bg-white text-slate-400 hover:text-slate-900 rounded-xl flex items-center justify-center border border-slate-200 transition-all shadow-sm">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-8 space-y-6 overflow-y-auto custom-scrollbar">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-600">
              {errorMsg}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Class</label>
              {!hasLockedTeacherClass ? (
                <select
                  value={program}
                  onChange={(e) => {
                    const nextProgram = e.target.value;
                    setProgram(nextProgram);
                    setSelectedStudent('');
                  }}
                  className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-blue-500"
                >
                  {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              ) : (
                <div className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl text-xs font-bold text-slate-600 cursor-not-allowed">{userClassId}</div>
              )}
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Subject</label>
              <select value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-blue-500">
                {SUBJECTS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Assign to Specific Student (Optional)</label>
            <select value={selectedStudent} onChange={(e) => setSelectedStudent(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-blue-500">
              <option value="">Entire Class</option>
              {availableStudents.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Assignment Title</label>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 5 Exercises" required className="w-full px-5 py-4 bg-white border-2 border-slate-100 rounded-2xl text-sm font-bold text-slate-900 outline-none focus:border-blue-500 transition-all" />
          </div>

          <div className="space-y-2">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Instructions</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detailed instructions..." required className="w-full px-5 py-4 bg-white border-2 border-slate-100 rounded-2xl text-sm font-medium text-slate-700 outline-none focus:border-blue-500 transition-all min-h-[100px] resize-none" />
          </div>

          <div className={initialData ? 'grid grid-cols-2 gap-4' : ''}>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Due Date</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required className="w-full px-5 py-4 bg-white border-2 border-slate-100 rounded-2xl text-sm font-bold text-slate-900 outline-none focus:border-blue-500" />
            </div>
            {initialData && (
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value as 'Ongoing' | 'Closed')} className="w-full px-4 py-4 bg-white border-2 border-slate-100 rounded-2xl text-sm font-bold text-slate-900 outline-none focus:border-blue-500">
                  <option value="Ongoing">Ongoing</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Attachments</label>
              <button type="button" onClick={() => !isUploading && fileInputRef.current?.click()} disabled={isUploading} className="text-[10px] font-black text-blue-600 uppercase tracking-widest hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-2">
                {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />} {isUploading ? 'Uploading...' : 'Add File'}
              </button>
              <input type="file" ref={fileInputRef} className="hidden" onChange={handleFileChange} accept="image/*,.pdf,.doc,.docx" />
            </div>
            {attachments.length > 0 && (
              <div className="grid grid-cols-1 gap-2">
                {attachments.map((file, idx) => (
                  <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 border border-slate-100 rounded-xl">
                    <div className="flex items-center gap-3 overflow-hidden">
                      <div className="w-8 h-8 bg-white rounded-lg flex items-center justify-center border border-slate-100 text-slate-400">
                        {file.type === 'image' ? <ImageIcon className="w-4 h-4" /> : <Paperclip className="w-4 h-4" />}
                      </div>
                      <p className="text-xs font-bold text-slate-700 truncate">{file.name}</p>
                    </div>
                    <button type="button" onClick={() => setAttachments(prev => prev.filter((_, i) => i !== idx))} className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-rose-500 rounded-lg">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4">
            <button type="submit" disabled={isSubmitting || isUploading} className="w-full bg-blue-600 text-white py-5 rounded-2xl font-black uppercase tracking-widest hover:bg-blue-700 shadow-xl shadow-blue-100 flex items-center justify-center gap-3 active:scale-95 transition-all disabled:opacity-70">
              {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <><Send className="w-4 h-4" /> {initialData ? 'Update Assignment' : 'Assign Homework'}</>}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};