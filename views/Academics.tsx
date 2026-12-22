import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Clock, Plus, Trash2, GraduationCap, Calendar, CalendarDays,
  FileText, Filter, BarChart3, Edit, X, Save, Loader2, CheckCircle2,
  Printer, Award, MapPin, User, LayoutGrid, List, Lock, Download, Eye, ExternalLink, Info
} from 'lucide-react';
import { UserRole, Homework, ProgramType, TimetableEntry, AssessmentResult, Student, DayOfWeek } from '../types';
import { schoolService } from '../services/schoolService';
import { db } from '../services/persistence';
import { CreateHomeworkModal } from '../services/CreateHomeworkModal';
import { ToastType } from '../components/Toast';
import { getLinkedChildrenForParent } from '../services/financeService';
import { buildProgressReportPdfBytes, createPdfBlobUrl, downloadPdfBytes } from '../services/reportPdf';
import { formatTimingRestrictionMessage } from '../services/timingConfig';
import { ChildSwitcher } from '../components/ui/StateViews';

const PROGRAMS: ProgramType[] = ['Little Seeds', 'Curiosity Cubs', 'Odyssey Owls', 'Future Makers'];
const SUBJECTS = ['Mathematics', 'Science', 'English', 'Art', 'Music', 'Physical Education', 'General Knowledge'];
const TERMS: Array<'Term 1' | 'Term 2' | 'Term 3'> = ['Term 1', 'Term 2', 'Term 3'];
const DAYS_OF_WEEK: DayOfWeek[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAY_LABEL: Record<DayOfWeek, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat'
};

const JOIS_COLORS = {
  pink: '#FF2D78',
  yellow: '#FFC107',
  green: '#72BF44',
  blue: '#369FFF',
  navy: '#1A2340',
  slate: '#64748B',
  bg: '#F9FBFC'
};

const ROW_THEMES = [
  { accent: JOIS_COLORS.blue, light: '#EFF8FF', border: '#D3E9FF' },
  { accent: JOIS_COLORS.yellow, light: '#FFFBEA', border: '#FFE080' },
  { accent: JOIS_COLORS.pink, light: '#FFF5F8', border: '#FFD3E3' },
  { accent: JOIS_COLORS.green, light: '#F8FDF5', border: '#E2F3D8' },
];

const DEFAULT_TIMETABLE: TimetableEntry[] = [
  {
    id: 'TT-1',
    dayOfWeek: 'Monday',
    time: '09:00 AM – 09:45 AM',
    subject: 'Morning Circle & Phonics',
    desc: 'Warm greetings, calendar time, rhymes, and guided phonics warm-up.',
    status: 'Current',
    program: 'All',
    room: 'Main Assembly & Classrooms',
    teacherName: 'Class Faculty'
  },
  {
    id: 'TT-2',
    dayOfWeek: 'Monday',
    time: '10:45 AM – 11:15 AM',
    subject: 'Sensory Play & Numeracy',
    desc: 'Hands-on Montessori counting beads and sorting activities.',
    status: 'Upcoming',
    program: 'Little Seeds',
    room: 'Room 101 • Seeds Studio',
    teacherName: 'Seeds Educator'
  },
  {
    id: 'TT-3',
    dayOfWeek: 'Tuesday',
    time: '09:30 AM – 10:15 AM',
    subject: 'Discovery Science Lab',
    desc: 'Nature observation, sink-or-float experiments, and wonder journaling.',
    status: 'Upcoming',
    program: 'Curiosity Cubs',
    room: 'Room 104 • Discovery Lab',
    teacherName: 'Cubs Educator'
  },
  {
    id: 'TT-4',
    dayOfWeek: 'Wednesday',
    time: '10:00 AM – 10:45 AM',
    subject: 'Storytelling & Reading Circle',
    desc: 'Interactive picture-book reading, comprehension, and roleplay.',
    status: 'Upcoming',
    program: 'Odyssey Owls',
    room: 'Library Corner',
    teacherName: 'Owls Educator'
  },
  {
    id: 'TT-5',
    dayOfWeek: 'Thursday',
    time: '11:00 AM – 11:45 AM',
    subject: 'Creative Logic & Makerspace',
    desc: 'Pattern puzzles, building blocks, and early STEM challenges.',
    status: 'Upcoming',
    program: 'Future Makers',
    room: 'Makerspace Studio',
    teacherName: 'Makers Educator'
  },
  {
    id: 'TT-6',
    dayOfWeek: 'Friday',
    time: '09:30 AM – 10:30 AM',
    subject: 'Art, Music & Movement',
    desc: 'Finger painting, rhythm instruments, and outdoor parachute games.',
    status: 'Upcoming',
    program: 'All',
    room: 'Creative Arts Pavilion',
    teacherName: 'Arts & Music Team'
  }
];

function computeGrade(score: number, maxScore: number): string {
  const pct = maxScore > 0 ? (score / maxScore) * 100 : 0;
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 70) return 'B+';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  return 'Needs Support';
}

function normalizeDay(day?: string): DayOfWeek {
  if (day && DAYS_OF_WEEK.includes(day as DayOfWeek)) {
    return day as DayOfWeek;
  }
  return 'Monday';
}

function getTodayDayOfWeek(): DayOfWeek {
  const idx = new Date().getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  if (idx >= 1 && idx <= 6) return DAYS_OF_WEEK[idx - 1];
  return 'Monday';
}

interface AcademicsProps {
  role?: UserRole;
  currentUser?: any;
  showToast?: (title: string, type: ToastType, description?: string) => void;
  selectedChildId?: string | null;
  onSelectChild?: (studentId: string) => void;
}

export const Academics: React.FC<AcademicsProps> = ({ role, currentUser, showToast, selectedChildId, onSelectChild }) => {
  const [reportPreviewUrl, setReportPreviewUrl] = useState<string | null>(null);
  const [reportPreviewTitle, setReportPreviewTitle] = useState('');
  const [activeTab, setActiveTab] = useState<'timetable' | 'homework' | 'results'>('timetable');
  const [filterProgram, setFilterProgram] = useState<'All' | ProgramType>('All');
  const [calendarViewMode, setCalendarViewMode] = useState<'weekly' | 'list'>('weekly');
  const [selectedDay, setSelectedDay] = useState<'All' | DayOfWeek>('All');

  const [homeworkList, setHomeworkList] = useState<Homework[]>([]);
  const [timetableItems, setTimetableItems] = useState<TimetableEntry[]>([]);
  const [persistedTimetableIds, setPersistedTimetableIds] = useState<Set<string>>(new Set());
  const [dismissedDefaultIds, setDismissedDefaultIds] = useState<Set<string>>(new Set());
  const [resultsList, setResultsList] = useState<AssessmentResult[]>([]);
  const [students, setStudents] = useState<Student[]>([]);

  // Homework modal state (Create & Edit)
  const [isHomeworkModalOpen, setIsHomeworkModalOpen] = useState(false);
  const [editingHomework, setEditingHomework] = useState<Homework | null>(null);

  // Timetable / Weekly Calendar modal state (Create & Edit)
  const [showTimetableModal, setShowTimetableModal] = useState(false);
  const [editingSlot, setEditingSlot] = useState<TimetableEntry | null>(null);
  const [slotForm, setSlotForm] = useState<{
    dayOfWeek: DayOfWeek;
    time: string;
    subject: string;
    desc: string;
    program: ProgramType | 'All';
    status: 'Current' | 'Upcoming' | 'Past';
    room: string;
    teacherName: string;
  }>({
    dayOfWeek: 'Monday',
    time: '',
    subject: '',
    desc: '',
    program: 'All',
    status: 'Upcoming',
    room: '',
    teacherName: ''
  });
  const [savingSlot, setSavingSlot] = useState(false);

  // Results modal state (Create & Edit)
  const [showResultModal, setShowResultModal] = useState(false);
  const [editingResult, setEditingResult] = useState<AssessmentResult | null>(null);
  const [resultTermFilter, setResultTermFilter] = useState<'All' | 'Term 1' | 'Term 2' | 'Term 3'>('All');
  const [resultForm, setResultForm] = useState<{
    studentId: string;
    term: 'Term 1' | 'Term 2' | 'Term 3';
    subject: string;
    score: string;
    maxScore: string;
    remarks: string;
  }>({
    studentId: '',
    term: 'Term 1',
    subject: SUBJECTS[0],
    score: '90',
    maxScore: '100',
    remarks: 'Great progress and active participation.'
  });
  const [savingResult, setSavingResult] = useState(false);

  const isAdminOrFounder = role === UserRole.ADMIN || role === UserRole.FOUNDER;
  const isTeacher = role === UserRole.TEACHER;
  const isParent = role === UserRole.PARENT;
  const canEdit = isAdminOrFounder || isTeacher;
  const teacherClass = (isTeacher && currentUser?.classAssigned) ? (currentUser.classAssigned as ProgramType) : undefined;
  const todayDay = useMemo(() => getTodayDayOfWeek(), []);

  // Resolve parent's strictly linked children (never leaks unrelated students!)
  const parentChildren = useMemo(() => {
    if (!isParent) return [];
    return getLinkedChildrenForParent(currentUser, students);
  }, [isParent, students, currentUser]);

  const activeParentChild = useMemo(() => {
    if (!isParent) return null;
    return parentChildren.find(c => c.id === selectedChildId) || parentChildren[0] || null;
  }, [isParent, parentChildren, selectedChildId]);

  const parentChildIds = useMemo(() => {
    const ids = new Set<string>();
    if (isParent && activeParentChild?.id) {
      ids.add(activeParentChild.id);
    }
    return ids;
  }, [isParent, activeParentChild]);

  const parentPrograms = useMemo(() => {
    if (!isParent) return [];
    if (activeParentChild?.program) return [activeParentChild.program];
    return Array.from(new Set<ProgramType>(parentChildren.map(c => c.program).filter(Boolean)));
  }, [isParent, activeParentChild, parentChildren]);

  // Enforce allocated program filter for Teacher & child program for single-child Parent
  useEffect(() => {
    if (isTeacher && teacherClass) {
      setFilterProgram(teacherClass);
    } else if (isParent) {
      if (parentPrograms.length === 1) {
        setFilterProgram(parentPrograms[0]);
      } else {
        setFilterProgram('All');
      }
    } else if (isAdminOrFounder) {
      setFilterProgram('All');
    }
  }, [isTeacher, teacherClass, isParent, isAdminOrFounder, parentPrograms]);

  const canModifySlot = useCallback((slot: TimetableEntry) => {
    if (isAdminOrFounder) return true;
    if (isTeacher) {
      if (!teacherClass) return true;
      return slot.program === teacherClass;
    }
    return false;
  }, [isAdminOrFounder, isTeacher, teacherClass]);

  const canModifyHomework = useCallback((hw: Homework) => {
    if (isAdminOrFounder) return true;
    if (isTeacher) {
      if (!teacherClass) return true;
      return hw.program === teacherClass;
    }
    return false;
  }, [isAdminOrFounder, isTeacher, teacherClass]);

  const canModifyResult = useCallback((res: AssessmentResult) => {
    if (isAdminOrFounder) return true;
    if (isTeacher) {
      if (!teacherClass) return true;
      return res.program === teacherClass;
    }
    return false;
  }, [isAdminOrFounder, isTeacher, teacherClass]);

  const loadStudents = useCallback(async () => {
    const allStudents = await db.getAll('students');
    setStudents(allStudents || []);
    return allStudents || [];
  }, []);

  const loadTimetable = useCallback(async () => {
    const data = await db.getAll('timetable');
    if (data && data.length > 0) {
      const normalized = data.map((item: TimetableEntry) => ({
        ...item,
        dayOfWeek: normalizeDay(item.dayOfWeek)
      }));
      setPersistedTimetableIds(new Set(normalized.map((i: TimetableEntry) => i.id)));
      setTimetableItems(normalized);
    } else {
      setPersistedTimetableIds(new Set());
      setTimetableItems(DEFAULT_TIMETABLE.filter(d => !dismissedDefaultIds.has(d.id)));
    }
  }, [dismissedDefaultIds]);

  const loadHomework = useCallback(async (loadedStudents?: Student[]) => {
    let userClassId: string | string[] | undefined;
    let userStudentId: string | string[] | undefined;

    if (isTeacher) {
      userClassId = teacherClass;
    } else if (isParent) {
      const childList = loadedStudents || students;
      if (childList.length > 0) {
        userClassId = Array.from(new Set(childList.map(c => c.program).filter(Boolean)));
        userStudentId = childList.map(c => c.id).filter(Boolean);
      } else if (currentUser) {
        userClassId = currentUser.program ? [currentUser.program] : [];
        userStudentId = currentUser.id ? [currentUser.id] : [];
      }
    }

    const data = await schoolService.getHomework(role || UserRole.PARENT, userClassId, userStudentId);
    setHomeworkList([...data].sort((a: any, b: any) => new Date(b.createdAt || b.dueDate).getTime() - new Date(a.createdAt || a.dueDate).getTime()));
  }, [isTeacher, teacherClass, isParent, students, currentUser, role]);

  const loadResults = useCallback(async (loadedStudents?: Student[]) => {
    const [allResults, allStudents] = await Promise.all([
      db.getAll('results'),
      loadedStudents ? Promise.resolve(loadedStudents) : db.getAll('students')
    ]);
    if (!loadedStudents) setStudents(allStudents || []);

    if (isParent) {
      const linked = getLinkedChildrenForParent(currentUser, allStudents || []);
      const active = linked.find(c => c.id === selectedChildId) || linked[0] || null;
      setResultsList(active ? (allResults || []).filter(r => r.studentId === active.id) : []);
    } else if (isTeacher && teacherClass) {
      setResultsList((allResults || []).filter(r => r.program === teacherClass));
    } else {
      setResultsList(allResults || []);
    }
  }, [isParent, isTeacher, teacherClass, currentUser, selectedChildId]);

  useEffect(() => {
    let active = true;
    const loadAllAcademicData = async () => {
      const loadedStudents = await loadStudents();
      if (!active) return;
      await Promise.all([
        loadTimetable(),
        loadHomework(loadedStudents),
        loadResults(loadedStudents)
      ]);
    };
    loadAllAcademicData();

    const handleRealtime = (e: Event) => {
      const col = (e as CustomEvent)?.detail?.payload?.collection;
      if (col === 'homework') {
        loadHomework();
      } else if (col === 'timetable') {
        loadTimetable();
      } else if (col === 'results') {
        loadResults();
      } else if (col === 'students') {
        loadAllAcademicData();
      }
    };
    window.addEventListener('jois:realtime', handleRealtime);
    return () => {
      active = false;
      window.removeEventListener('jois:realtime', handleRealtime);
    };
  }, [role, currentUser?.id, currentUser?.classAssigned]);

  // --- TIMETABLE / WEEKLY CALENDAR CRUD ---
  const openCreateSlotModal = (presetDay?: DayOfWeek) => {
    setEditingSlot(null);
    setSlotForm({
      dayOfWeek: presetDay || (selectedDay !== 'All' ? selectedDay : todayDay),
      time: '',
      subject: '',
      desc: '',
      program: teacherClass || (filterProgram !== 'All' ? filterProgram : 'All'),
      status: 'Upcoming',
      room: '',
      teacherName: isTeacher ? (currentUser?.name || 'Class Teacher') : ''
    });
    setShowTimetableModal(true);
  };

  const openEditSlotModal = (slot: TimetableEntry) => {
    if (!canModifySlot(slot)) return;
    setEditingSlot(slot);
    setSlotForm({
      dayOfWeek: normalizeDay(slot.dayOfWeek),
      time: slot.time || '',
      subject: slot.subject || '',
      desc: slot.desc || '',
      program: teacherClass || slot.program || 'All',
      status: slot.status || 'Upcoming',
      room: slot.room || '',
      teacherName: slot.teacherName || ''
    });
    setShowTimetableModal(true);
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSlot(true);
    try {
      const payload = {
        ...slotForm,
        program: teacherClass || slotForm.program,
        time: slotForm.time.trim(),
        subject: slotForm.subject.trim(),
        desc: slotForm.desc.trim(),
        room: slotForm.room.trim(),
        teacherName: slotForm.teacherName.trim()
      };

      if (editingSlot) {
        if (persistedTimetableIds.has(editingSlot.id)) {
          await db.update('timetable', editingSlot.id, payload);
        } else {
          // Virtual default slot not yet persisted in DB -> create it so update persists
          await db.create('timetable', { id: editingSlot.id, ...payload });
        }
        showToast?.('Schedule Updated', 'success', `${payload.subject} (${payload.dayOfWeek}) updated.`);
      } else {
        const newSlot: TimetableEntry = {
          id: `TT-${Date.now()}`,
          ...payload
        };
        // Seed defaults for Admin/Founder when DB is fresh so existing schedule stays intact
        if (isAdminOrFounder && persistedTimetableIds.size === 0) {
          const activeDefaults = DEFAULT_TIMETABLE.filter(d => !dismissedDefaultIds.has(d.id));
          for (const d of activeDefaults) {
            await db.create('timetable', d);
          }
        }
        await db.create('timetable', newSlot);
        showToast?.('Schedule Added', 'success', `${payload.subject} added for ${payload.dayOfWeek}.`);
      }

      setShowTimetableModal(false);
      setEditingSlot(null);
      await loadTimetable();
    } catch (err: any) {
      showToast?.('Schedule Save Failed', 'error', err?.message || 'Unable to save schedule slot.');
    } finally {
      setSavingSlot(false);
    }
  };

  const handleDeleteSlot = async (slot: TimetableEntry) => {
    if (!canModifySlot(slot)) return;
    if (!window.confirm(`Remove "${slot.subject}" from the weekly calendar?`)) return;
    try {
      if (persistedTimetableIds.has(slot.id)) {
        await db.delete('timetable', slot.id);
      } else {
        setDismissedDefaultIds(prev => new Set(prev).add(slot.id));
      }
      setTimetableItems(prev => prev.filter(t => t.id !== slot.id));
      showToast?.('Slot Removed', 'info', `${slot.subject} removed.`);
    } catch (err: any) {
      showToast?.('Delete Failed', 'error', err?.message || 'Unable to remove schedule slot.');
    }
  };

  // --- HOMEWORK CRUD ---
  const openCreateHomeworkModal = () => {
    setEditingHomework(null);
    setIsHomeworkModalOpen(true);
  };

  const openEditHomeworkModal = (hw: Homework) => {
    if (!canModifyHomework(hw)) return;
    setEditingHomework(hw);
    setIsHomeworkModalOpen(true);
  };

  const handlePostHomework = async (data: any) => {
    try {
      if (editingHomework) {
        await schoolService.updateHomework(editingHomework.id, {
          ...data,
          program: teacherClass || data.program
        });
        showToast?.('Homework Updated', 'success', data.title);
      } else {
        await schoolService.createHomework({
          ...data,
          program: teacherClass || data.program,
          assignedBy: currentUser?.name || 'Teacher',
          status: data.status || 'Ongoing'
        });
        showToast?.('Homework Assigned', 'success', data.title);
      }
      setEditingHomework(null);
      await loadHomework();
    } catch (err: any) {
      showToast?.('Homework Save Failed', 'error', err?.message || 'Could not save homework.');
      throw err;
    }
  };

  const handleToggleHomeworkStatus = async (hw: Homework) => {
    if (!canModifyHomework(hw)) return;
    const nextStatus = hw.status === 'Closed' ? 'Ongoing' : 'Closed';
    try {
      await schoolService.updateHomework(hw.id, { status: nextStatus });
      showToast?.('Status Updated', 'info', `Marked as ${nextStatus}`);
      await loadHomework();
    } catch (err: any) {
      showToast?.('Update Failed', 'error', err?.message || 'Could not update homework status.');
    }
  };

  const handleDeleteHomework = async (hw: Homework) => {
    if (!canModifyHomework(hw)) return;
    if (!window.confirm(`Delete assignment "${hw.title}"?`)) return;
    try {
      await schoolService.deleteHomework(hw.id);
      showToast?.('Homework Deleted', 'info', hw.title);
      await loadHomework();
    } catch (err: any) {
      showToast?.('Delete Failed', 'error', err?.message || 'Could not delete homework.');
    }
  };

  // --- RESULTS CRUD ---
  const editableStudents = useMemo(() => {
    if (isTeacher && teacherClass) {
      return students.filter(s => s.program === teacherClass);
    }
    return students;
  }, [students, isTeacher, teacherClass]);

  const openCreateResultModal = () => {
    setEditingResult(null);
    setResultForm({
      studentId: '',
      term: resultTermFilter !== 'All' ? resultTermFilter : 'Term 1',
      subject: SUBJECTS[0],
      score: '90',
      maxScore: '100',
      remarks: 'Great progress and active participation.'
    });
    setShowResultModal(true);
  };

  const openEditResultModal = (res: AssessmentResult) => {
    if (!canModifyResult(res)) return;
    setEditingResult(res);
    setResultForm({
      studentId: res.studentId,
      term: res.term,
      subject: res.subject,
      score: String(res.score),
      maxScore: String(res.maxScore),
      remarks: res.remarks || ''
    });
    setShowResultModal(true);
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = editableStudents.find(s => s.id === resultForm.studentId) || students.find(s => s.id === resultForm.studentId);
    if (!stu) {
      showToast?.('Select Student', 'error', 'Please select a valid student first.');
      return;
    }
    if (isTeacher && teacherClass && stu.program !== teacherClass) {
      showToast?.('Access Restricted', 'error', `You can only record assessments for ${teacherClass}.`);
      return;
    }

    const scoreNum = Math.max(0, Number(resultForm.score) || 0);
    const maxNum = Math.max(1, Number(resultForm.maxScore) || 100);
    if (scoreNum > maxNum) {
      showToast?.('Invalid Score', 'error', 'Score cannot exceed Max Score.');
      return;
    }

    setSavingResult(true);
    try {
      const grade = computeGrade(scoreNum, maxNum);
      const recordedAt = new Date().toISOString().split('T')[0];

      if (editingResult) {
        await db.update('results', editingResult.id, {
          studentId: stu.id,
          studentName: stu.name,
          program: stu.program,
          term: resultForm.term,
          subject: resultForm.subject,
          score: scoreNum,
          maxScore: maxNum,
          grade,
          remarks: resultForm.remarks.trim(),
          recordedAt
        });
        showToast?.('Assessment Updated', 'success', `${stu.name} • ${resultForm.subject} (${grade})`);
      } else {
        const entry: AssessmentResult = {
          id: `RES-${Date.now()}`,
          studentId: stu.id,
          studentName: stu.name,
          program: stu.program,
          term: resultForm.term,
          subject: resultForm.subject,
          score: scoreNum,
          maxScore: maxNum,
          grade,
          remarks: resultForm.remarks.trim(),
          recordedAt
        };
        await db.create('results', entry);
        showToast?.('Assessment Recorded', 'success', `${stu.name} • ${entry.subject} (${entry.grade})`);
      }
      setShowResultModal(false);
      setEditingResult(null);
      await loadResults();
    } catch (err: any) {
      showToast?.('Save Failed', 'error', err?.message || 'Unable to save assessment record.');
    } finally {
      setSavingResult(false);
    }
  };

  const handleDeleteResult = async (res: AssessmentResult) => {
    if (!canModifyResult(res)) return;
    if (!window.confirm(`Delete ${res.subject} assessment for ${res.studentName}?`)) return;
    try {
      await db.delete('results', res.id);
      setResultsList(prev => prev.filter(r => r.id !== res.id));
      showToast?.('Record Deleted', 'info');
    } catch (err: any) {
      showToast?.('Delete Failed', 'error', err?.message || 'Unable to delete assessment record.');
    }
  };

  // --- SCOPED FILTERING ---
  const filteredTimetable = useMemo(() => {
    return timetableItems.filter(item => {
      if (isParent) {
        const matchesChild = item.program === 'All' || parentPrograms.includes(item.program as ProgramType);
        if (!matchesChild) return false;
      }
      const matchesProg = filterProgram === 'All' || item.program === 'All' || item.program === filterProgram;
      const itemDay = normalizeDay(item.dayOfWeek);
      const matchesDay = selectedDay === 'All' || itemDay === selectedDay;
      return matchesProg && matchesDay;
    });
  }, [timetableItems, isParent, parentPrograms, filterProgram, selectedDay]);

  const timetableByDay = useMemo(() => {
    const map: Record<DayOfWeek, TimetableEntry[]> = {
      Monday: [], Tuesday: [], Wednesday: [], Thursday: [], Friday: [], Saturday: []
    };
    for (const item of filteredTimetable) {
      const d = normalizeDay(item.dayOfWeek);
      map[d].push(item);
    }
    return map;
  }, [filteredTimetable]);

  const filteredHomework = useMemo(() => {
    return homeworkList.filter(hw => {
      if (isParent) {
        if (hw.studentId && !parentChildIds.has(hw.studentId)) return false;
        if (!hw.studentId && hw.program && hw.program !== 'All' && !parentPrograms.includes(hw.program as ProgramType)) return false;
      }
      if (isTeacher && teacherClass && hw.program && hw.program !== 'All' && hw.program !== teacherClass) {
        return false;
      }
      return filterProgram === 'All' || !hw.program || hw.program === 'All' || hw.program === filterProgram;
    });
  }, [homeworkList, isParent, parentChildIds, parentPrograms, isTeacher, teacherClass, filterProgram]);

  const filteredResults = useMemo(() => {
    return resultsList.filter(r => {
      if (isParent && !parentChildIds.has(r.studentId)) return false;
      if (isTeacher && teacherClass && r.program !== teacherClass) return false;
      const matchesProg = filterProgram === 'All' || r.program === filterProgram;
      const matchesTerm = resultTermFilter === 'All' || r.term === resultTermFilter;
      return matchesProg && matchesTerm;
    });
  }, [resultsList, isParent, parentChildIds, isTeacher, teacherClass, filterProgram, resultTermFilter]);

  const studentNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of students) map[s.id] = s.name;
    return map;
  }, [students]);

  const TABS = [
    { key: 'timetable', label: 'Weekly Calendar', color: JOIS_COLORS.blue },
    { key: 'homework', label: 'Homework', color: JOIS_COLORS.pink },
    { key: 'results', label: 'Results', color: JOIS_COLORS.green }
  ] as const;

  const previewScore = Math.max(0, Number(resultForm.score) || 0);
  const previewMax = Math.max(1, Number(resultForm.maxScore) || 100);
  const previewPct = Math.min(100, Math.round((previewScore / previewMax) * 100));
  const previewGrade = computeGrade(previewScore, previewMax);

  return (
    <div className="w-full flex flex-col min-h-full pb-12" style={{ background: JOIS_COLORS.bg }}>
      {/* Header */}
      <div className="bg-white px-4 md:px-8 pt-6 pb-5 shadow-sm border-b border-slate-100">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 max-w-7xl mx-auto w-full">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 md:w-14 md:h-14 rounded-2xl flex items-center justify-center shadow-lg shrink-0" style={{ background: JOIS_COLORS.blue }}>
              <GraduationCap className="w-7 h-7 md:w-8 md:h-8 text-white" />
            </div>
            <div>
              <h2 className="text-xl md:text-2xl font-black tracking-tight" style={{ color: JOIS_COLORS.navy }}>Academic Hub</h2>
              <p className="text-[10px] md:text-[11px] font-bold uppercase tracking-widest mt-0.5" style={{ color: JOIS_COLORS.slate }}>
                Weekly calendar, class details, homework & assessment tracking
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
            <div className="grid grid-cols-3 sm:flex items-center gap-1 p-1 rounded-2xl bg-slate-100/80">
              {TABS.map(tab => {
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className="px-3 sm:px-5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center"
                    style={active ? { background: '#fff', color: tab.color, boxShadow: '0 4px 6px rgba(0,0,0,0.05)' } : { color: JOIS_COLORS.slate }}
                  >{tab.label}</button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {isTeacher && teacherClass ? (
                <div className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-black uppercase tracking-wider rounded-xl bg-blue-50 border border-blue-200 text-blue-700">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{teacherClass}</span>
                </div>
              ) : isParent && parentPrograms.length <= 1 ? (
                <div className="flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-black uppercase tracking-wider rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700">
                  <User className="w-3.5 h-3.5" />
                  <span>{parentChildren[0]?.name ? `${parentChildren[0].name} • ` : ''}{parentPrograms[0] || 'My Child'}</span>
                </div>
              ) : (
                <div className="relative flex-1 sm:flex-initial">
                  <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none text-slate-400" />
                  <select
                    aria-label="Filter by program"
                    value={filterProgram}
                    onChange={e => setFilterProgram(e.target.value as any)}
                    className="w-full sm:w-auto pl-9 pr-7 py-2.5 text-xs font-bold uppercase tracking-wider rounded-xl outline-none appearance-none transition-all shadow-sm bg-slate-50 border border-slate-200"
                    style={{ color: JOIS_COLORS.navy }}
                  >
                    <option value="All">{isParent ? 'All My Children' : 'All Programs'}</option>
                    {(isParent ? parentPrograms : PROGRAMS).map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
              )}

              {activeTab === 'timetable' && canEdit && (
                <button
                  onClick={() => openCreateSlotModal()}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-white shadow-md shrink-0 hover:opacity-95 transition-opacity"
                  style={{ background: JOIS_COLORS.blue }}
                >
                  <Plus className="w-4 h-4" /> Add Slot
                </button>
              )}

              {activeTab === 'homework' && canEdit && (
                <button
                  onClick={openCreateHomeworkModal}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all text-white shadow-lg shrink-0 hover:opacity-95"
                  style={{ background: JOIS_COLORS.pink }}
                >
                  <Plus className="w-4 h-4" /> Assign
                </button>
              )}

              {activeTab === 'results' && canEdit && (
                <button
                  onClick={openCreateResultModal}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all text-white shadow-lg shrink-0 hover:opacity-95"
                  style={{ background: JOIS_COLORS.green }}
                >
                  <Plus className="w-4 h-4" /> Record Score
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 max-w-7xl mx-auto w-full px-4 md:px-8 pt-6 md:pt-8">

        {/* Scope Banner for Teacher / Parent */}
        {isTeacher && teacherClass && (
          <div className="mb-5 px-4 py-3 rounded-2xl bg-blue-50/80 border border-blue-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-blue-900">
              Teacher Scope: You can create, update, and delete calendar slots, homework, and assessments for your allocated class (<span className="font-black">{teacherClass}</span>).
            </span>
          </div>
        )}

        {isParent && (
          <div className="mb-5 px-4 py-3 rounded-2xl bg-indigo-50/80 border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-indigo-900">
              Parent View: Displaying weekly schedule, homework, and assessment records for {parentChildren.length > 0 ? parentChildren.map(c => `${c.name} (${c.program})`).join(', ') : 'your child'} only.
            </span>
          </div>
        )}

        {/* Timetable / Weekly Calendar Tab */}
        {activeTab === 'timetable' && (
          <div className="bg-white rounded-[28px] shadow-sm border border-slate-200 overflow-hidden">
            <div className="px-5 md:px-8 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white border-b border-slate-100">
              <div className="flex items-center gap-3">
                <CalendarDays className="w-5 h-5" style={{ color: JOIS_COLORS.blue }} />
                <div>
                  <h3 className="text-base md:text-lg font-extrabold" style={{ color: JOIS_COLORS.navy }}>Weekly Class Calendar</h3>
                  <p className="text-[11px] font-medium text-slate-400">Classes, rooms, instructors & daily schedule</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100">
                  <button
                    type="button"
                    onClick={() => { setCalendarViewMode('weekly'); setSelectedDay('All'); }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${
                      calendarViewMode === 'weekly' && selectedDay === 'All' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" /> Weekly Grid
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarViewMode('list')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${
                      calendarViewMode === 'list' || selectedDay !== 'All' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" /> Timeline
                  </button>
                </div>

                <span className="text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-full bg-slate-50 text-slate-500 border border-slate-100">
                  {filteredTimetable.length} Classes
                </span>
              </div>
            </div>

            {/* Day Filter Bar */}
            <div className="px-5 md:px-8 py-3 bg-slate-50/70 border-b border-slate-100 flex items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedDay('All')}
                className={`px-3.5 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider whitespace-nowrap transition-all ${
                  selectedDay === 'All' ? 'bg-slate-900 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                All Week
              </button>
              {DAYS_OF_WEEK.map(day => {
                const count = timetableItems.filter(item => {
                  if (isParent && !(item.program === 'All' || parentPrograms.includes(item.program as ProgramType))) return false;
                  const matchesProg = filterProgram === 'All' || item.program === 'All' || item.program === filterProgram;
                  return matchesProg && normalizeDay(item.dayOfWeek) === day;
                }).length;
                const isToday = day === todayDay;
                const isActive = selectedDay === day;
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setSelectedDay(day)}
                    className={`px-3.5 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider whitespace-nowrap flex items-center gap-1.5 transition-all ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-sm'
                        : isToday
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{SHORT_DAY_LABEL[day]}</span>
                    {isToday && <span className={`text-[9px] px-1.5 py-0.5 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-700'}`}>Today</span>}
                    <span className={`text-[10px] ${isActive ? 'text-blue-100' : 'text-slate-400'}`}>({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Weekly Grid View */}
            {calendarViewMode === 'weekly' && selectedDay === 'All' ? (
              <div className="p-4 sm:p-6">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
                  {DAYS_OF_WEEK.map((day, dIdx) => {
                    const daySlots = timetableByDay[day];
                    const isToday = day === todayDay;
                    return (
                      <div
                        key={day}
                        className={`rounded-2xl border flex flex-col min-h-[260px] ${
                          isToday ? 'border-blue-300 bg-blue-50/30' : 'border-slate-200 bg-slate-50/40'
                        }`}
                      >
                        <div className={`px-3.5 py-3 border-b flex items-center justify-between rounded-t-2xl ${
                          isToday ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-100'
                        }`}>
                          <div>
                            <p className={`text-xs font-black uppercase tracking-wider ${isToday ? 'text-white' : 'text-slate-800'}`}>
                              {day}
                            </p>
                            <p className={`text-[10px] font-bold ${isToday ? 'text-blue-100' : 'text-slate-400'}`}>
                              {daySlots.length} {daySlots.length === 1 ? 'Class' : 'Classes'}
                            </p>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openCreateSlotModal(day)}
                              title={`Add class on ${day}`}
                              aria-label={`Add class on ${day}`}
                              className={`p-1.5 rounded-lg transition-colors ${
                                isToday ? 'bg-white/20 hover:bg-white/30 text-white' : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600'
                              }`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="p-2.5 space-y-2.5 flex-1">
                          {daySlots.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center py-8 text-center px-2">
                              <p className="text-[11px] font-semibold text-slate-400">No classes scheduled</p>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openCreateSlotModal(day)}
                                  className="mt-2 text-[10px] font-black uppercase tracking-wider text-blue-600 hover:underline"
                                >
                                  + Add Slot
                                </button>
                              )}
                            </div>
                          ) : (
                            daySlots.map((slot, sIdx) => {
                              const theme = ROW_THEMES[(dIdx + sIdx) % ROW_THEMES.length];
                              const editable = canModifySlot(slot);
                              return (
                                <div
                                  key={slot.id}
                                  className="p-3 rounded-xl border bg-white shadow-sm hover:shadow-md transition-all flex flex-col gap-2"
                                  style={{ borderColor: theme.border }}
                                >
                                  <div className="flex items-start justify-between gap-1">
                                    <span
                                      className="px-2 py-0.5 rounded-md text-[9px] font-black tracking-wide border"
                                      style={{ background: theme.light, color: theme.accent, borderColor: theme.border }}
                                    >
                                      {slot.time}
                                    </span>
                                    {editable && (
                                      <div className="flex items-center gap-0.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => openEditSlotModal(slot)}
                                          aria-label={`Edit ${slot.subject}`}
                                          className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                                        >
                                          <Edit className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteSlot(slot)}
                                          aria-label={`Delete ${slot.subject}`}
                                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  <div>
                                    <h4 className="text-xs font-black text-slate-900 leading-snug">{slot.subject}</h4>
                                    {slot.desc && (
                                      <p className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-relaxed">{slot.desc}</p>
                                    )}
                                  </div>

                                  <div className="pt-1.5 border-t border-slate-100 space-y-1">
                                    <div className="flex flex-wrap items-center justify-between gap-1">
                                      <span
                                        className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full text-white"
                                        style={{ background: slot.program === 'All' ? JOIS_COLORS.navy : theme.accent }}
                                      >
                                        {slot.program === 'All' ? 'All Classes' : slot.program}
                                      </span>
                                      <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                                        slot.status === 'Current'
                                          ? 'bg-emerald-50 text-emerald-700'
                                          : slot.status === 'Past'
                                            ? 'bg-slate-100 text-slate-400'
                                            : 'bg-amber-50 text-amber-700'
                                      }`}>
                                        {slot.status}
                                      </span>
                                    </div>
                                    {(slot.room || slot.teacherName) && (
                                      <div className="text-[10px] font-semibold text-slate-500 space-y-0.5 pt-0.5">
                                        {slot.room && (
                                          <div className="flex items-center gap-1 truncate">
                                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                            <span className="truncate">{slot.room}</span>
                                          </div>
                                        )}
                                        {slot.teacherName && (
                                          <div className="flex items-center gap-1 truncate">
                                            <User className="w-3 h-3 text-slate-400 shrink-0" />
                                            <span className="truncate">{slot.teacherName}</span>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Timeline / Day Detail View */
              <div className="p-4 sm:p-6 md:p-10 relative">
                <div className="hidden sm:block absolute left-12 top-12 bottom-12 w-[1.5px]" style={{ background: '#F1F5F9' }}></div>

                <div className="space-y-5 md:space-y-7">
                  {filteredTimetable.length === 0 ? (
                    <div className="text-center py-12">
                      <p className="text-sm text-slate-400 font-semibold">No schedule activities found for this selection.</p>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openCreateSlotModal()}
                          className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black uppercase tracking-wider"
                        >
                          <Plus className="w-4 h-4" /> Add Class Slot
                        </button>
                      )}
                    </div>
                  ) : filteredTimetable.map((slot, idx) => {
                    const theme = ROW_THEMES[idx % ROW_THEMES.length];
                    const editable = canModifySlot(slot);
                    return (
                      <div key={slot.id} className="flex gap-4 sm:gap-10 items-center relative">
                        <div
                          className="hidden sm:block absolute left-[48px] -translate-x-1/2 w-5 h-5 rounded-full border-[3px] bg-white z-10 shrink-0"
                          style={{ borderColor: theme.accent }}
                        />

                        <div
                          className="flex-1 sm:ml-12 p-5 md:p-7 rounded-[20px] border shadow-sm transition-all hover:shadow-md"
                          style={{ background: theme.light, borderColor: theme.border }}
                        >
                          <div className="flex flex-wrap justify-between items-start gap-2 mb-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-slate-900 text-white">
                                {normalizeDay(slot.dayOfWeek)}
                              </span>
                              <span
                                className="px-3 py-1 rounded-full text-[10px] font-black tracking-widest border"
                                style={{ background: '#fff', color: theme.accent, borderColor: theme.border }}
                              >
                                {slot.time}
                              </span>
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                slot.status === 'Current'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : slot.status === 'Past'
                                    ? 'bg-slate-200 text-slate-600'
                                    : 'bg-white text-amber-700 border border-amber-200'
                              }`}>
                                {slot.status}
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              <span
                                className="text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full text-white"
                                style={{ background: slot.program === 'All' ? JOIS_COLORS.navy : theme.accent }}
                              >
                                {slot.program === 'All' ? 'All Classes' : slot.program}
                              </span>
                              {editable && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditSlotModal(slot)}
                                    aria-label={`Edit ${slot.subject}`}
                                    className="p-1.5 bg-white/80 hover:bg-white rounded-lg text-slate-500 hover:text-blue-600"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSlot(slot)}
                                    aria-label={`Delete ${slot.subject}`}
                                    className="p-1.5 bg-white/80 hover:bg-white rounded-lg text-slate-500 hover:text-rose-600"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          <h4 className="text-lg md:text-xl font-bold mb-1.5" style={{ color: JOIS_COLORS.navy }}>{slot.subject}</h4>
                          <p className="text-sm font-medium leading-relaxed mb-3" style={{ color: JOIS_COLORS.slate }}>{slot.desc}</p>
                          {(slot.room || slot.teacherName) && (
                            <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-slate-600 pt-2 border-t border-slate-200/60">
                              {slot.room && (
                                <span className="flex items-center gap-1.5">
                                  <MapPin className="w-3.5 h-3.5 text-slate-400" /> {slot.room}
                                </span>
                              )}
                              {slot.teacherName && (
                                <span className="flex items-center gap-1.5">
                                  <User className="w-3.5 h-3.5 text-slate-400" /> {slot.teacherName}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Homework Tab */}
        {activeTab === 'homework' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredHomework.length === 0 ? (
              <div className="col-span-full bg-white rounded-[32px] p-16 text-center border border-slate-100 shadow-sm">
                <CheckCircle2 className="w-12 h-12 mx-auto mb-3 text-emerald-500" />
                <h3 className="text-lg font-black text-slate-800">No Homework Assigned</h3>
                <p className="text-xs font-medium text-slate-400 mt-1">All caught up for {filterProgram === 'All' ? 'your selected classes' : filterProgram}.</p>
              </div>
            ) : filteredHomework.map((hw, idx) => {
              const theme = ROW_THEMES[idx % ROW_THEMES.length];
              const editable = canModifyHomework(hw);
              const targetStudentName = hw.studentId ? (studentNameMap[hw.studentId] || hw.studentId) : null;
              return (
                <div key={hw.id} className="bg-white rounded-[28px] p-6 md:p-7 flex flex-col transition-all border border-slate-100 shadow-sm hover:shadow-xl">
                  <div className="flex items-start justify-between gap-2 mb-4">
                    <span className="px-3.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest" style={{ background: theme.light, color: theme.accent }}>
                      {hw.subject}
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {hw.program && (
                        <span className="text-[9px] font-bold uppercase px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">{hw.program}</span>
                      )}
                      <button
                        type="button"
                        disabled={!editable}
                        onClick={() => editable && handleToggleHomeworkStatus(hw)}
                        title={editable ? 'Click to toggle status' : undefined}
                        className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full ${
                          hw.status === 'Closed' ? 'bg-slate-100 text-slate-400' : 'bg-emerald-50 text-emerald-600'
                        } ${editable ? 'hover:opacity-80 cursor-pointer' : 'cursor-default'}`}
                      >
                        {hw.status}
                      </button>
                    </div>
                  </div>
                  <h4 className="text-lg md:text-xl font-bold mb-2" style={{ color: JOIS_COLORS.navy }}>{hw.title}</h4>
                  {targetStudentName && (
                    <div className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 text-[10px] font-black uppercase tracking-wider w-fit">
                      <User className="w-3 h-3" /> Student: {targetStudentName}
                    </div>
                  )}
                  <p className="text-sm font-medium leading-relaxed text-slate-500 flex-1 mb-6 whitespace-pre-wrap">{hw.description}</p>

                  {hw.attachments?.map((att, i) => (
                    <a key={i} href={att.url} download={att.name} target="_blank" rel="noreferrer" className="flex items-center gap-2 mb-2 text-xs font-bold text-blue-600 hover:underline">
                      <FileText className="w-4 h-4" /> {att.name}
                    </a>
                  ))}

                  <div className="pt-5 flex items-center justify-between border-t border-slate-100 mt-auto">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-slate-400" />
                        <span className="text-[11px] font-black text-slate-500">Due: {hw.dueDate}</span>
                      </div>
                      {hw.assignedBy && (
                        <span className="text-[10px] font-semibold text-slate-400 pl-6">By: {hw.assignedBy}</span>
                      )}
                    </div>
                    {editable && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditHomeworkModal(hw)}
                          aria-label={`Edit ${hw.title}`}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-600 transition-colors hover:bg-blue-50"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteHomework(hw)}
                          aria-label={`Delete ${hw.title}`}
                          className="p-2 rounded-lg text-rose-400 transition-colors hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Results Tab */}
        {activeTab === 'results' && (
          <div className="space-y-6">
            {isParent && (
              <ChildSwitcher
                childrenList={parentChildren}
                selectedChildId={activeParentChild?.id || null}
                onSelect={(id) => onSelectChild?.(id)}
              />
            )}
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-2 text-xs text-blue-900 flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formatTimingRestrictionMessage('academics', role)}</span>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-emerald-500" />
                <span className="text-sm font-black text-slate-800">Progress & Term Assessments</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter results by term"
                  value={resultTermFilter}
                  onChange={(e) => setResultTermFilter(e.target.value as any)}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
                >
                  <option value="All">All Terms</option>
                  {TERMS.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const title = isParent && activeParentChild
                        ? `Progress Report - ${activeParentChild.name}`
                        : `Academic Progress Report (${filterProgram === 'All' ? 'All Classes' : filterProgram})`;
                      const subtitle = `Term: ${resultTermFilter} | Records: ${filteredResults.length}`;
                      const bytes = buildProgressReportPdfBytes(filteredResults, title, subtitle);
                      const { url } = createPdfBlobUrl(bytes);
                      if (reportPreviewUrl) URL.revokeObjectURL(reportPreviewUrl);
                      setReportPreviewTitle(title);
                      setReportPreviewUrl(url);
                    } catch (err: any) {
                      showToast?.('Preview Error', 'error', err?.message || 'Could not generate report preview.');
                    }
                  }}
                  className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Eye className="w-4 h-4" /> Preview
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const title = isParent && activeParentChild
                        ? `Progress Report - ${activeParentChild.name}`
                        : `Academic Progress Report (${filterProgram === 'All' ? 'All Classes' : filterProgram})`;
                      const subtitle = `Term: ${resultTermFilter} | Records: ${filteredResults.length}`;
                      const bytes = buildProgressReportPdfBytes(filteredResults, title, subtitle);
                      const safe = isParent && activeParentChild ? activeParentChild.id : filterProgram.replace(/\s+/g, '_');
                      downloadPdfBytes(bytes, `JOIS_Progress_Report_${safe}_${resultTermFilter.replace(/\s+/g, '')}.pdf`);
                      showToast?.('Report PDF Downloaded', 'success', 'Progress report saved as PDF.');
                    } catch (err: any) {
                      showToast?.('Download Failed', 'error', err?.message || 'Could not generate report PDF.');
                    }
                  }}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 hover:bg-black"
                >
                  <Printer className="w-4 h-4" /> Print
                </button>
              </div>
            </div>

            {filteredResults.length === 0 ? (
              <div className="bg-white rounded-[32px] flex flex-col items-center justify-center py-24 shadow-sm border border-slate-100 text-center px-6">
                <div className="w-20 h-20 rounded-[28px] flex items-center justify-center mb-6 shadow-inner" style={{ background: JOIS_COLORS.yellow }}>
                  <BarChart3 className="w-9 h-9 text-white" />
                </div>
                <h3 className="text-xl font-black mb-2" style={{ color: JOIS_COLORS.navy }}>No Assessment Records Yet</h3>
                <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
                  {canEdit ? 'Click "Record Score" above to add student term assessments.' : 'Term assessments will appear here once published by your teacher.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredResults.map((res, idx) => {
                  const pct = Math.min(100, Math.round((res.score / Math.max(1, res.maxScore)) * 100));
                  const theme = ROW_THEMES[idx % ROW_THEMES.length];
                  const editable = canModifyResult(res);
                  return (
                    <div key={res.id} className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-4">
                          <div>
                            <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg" style={{ background: theme.light, color: theme.accent }}>
                              {res.term} • {res.subject}
                            </span>
                            <h4 className="text-lg font-black text-slate-900 mt-2">{res.studentName}</h4>
                            <p className="text-[11px] font-semibold text-slate-400">{res.program}</p>
                          </div>
                          <div className="text-right">
                            <span className="inline-block px-3 py-1 rounded-xl bg-emerald-50 text-emerald-700 font-black text-sm border border-emerald-200">
                              {res.grade}
                            </span>
                          </div>
                        </div>

                        <div className="mb-4">
                          <div className="flex justify-between text-xs font-bold mb-1.5">
                            <span className="text-slate-500">Score</span>
                            <span className="text-slate-900">{res.score} / {res.maxScore} ({pct}%)</span>
                          </div>
                          <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                            <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: theme.accent }} />
                          </div>
                        </div>

                        {res.remarks && (
                          <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-100 italic">"{res.remarks}"</p>
                        )}
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-400">
                        <span>Recorded: {res.recordedAt}</span>
                        {editable && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditResultModal(res)}
                              aria-label={`Edit ${res.studentName} assessment`}
                              className="text-slate-400 hover:text-blue-600 p-1 rounded hover:bg-blue-50"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteResult(res)}
                              aria-label={`Delete ${res.studentName} assessment`}
                              className="text-rose-400 hover:text-rose-600 p-1 rounded hover:bg-rose-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Homework Modal (Create & Edit) */}
      <CreateHomeworkModal
        isOpen={isHomeworkModalOpen}
        onClose={() => { setIsHomeworkModalOpen(false); setEditingHomework(null); }}
        onSubmit={handlePostHomework}
        userRole={role || UserRole.PARENT}
        userClassId={currentUser?.classAssigned}
        initialData={editingHomework}
      />

      {/* Timetable / Weekly Calendar Slot Modal (Create & Edit) */}
      {showTimetableModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50 shrink-0">
              <div>
                <h3 className="text-lg font-black text-slate-900">{editingSlot ? 'Edit Weekly Calendar Slot' : 'Add Weekly Calendar Slot'}</h3>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">Schedule & class details</p>
              </div>
              <button type="button" onClick={() => setShowTimetableModal(false)} className="p-2 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveSlot} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Day of Week</label>
                  <select
                    value={slotForm.dayOfWeek}
                    onChange={e => setSlotForm({ ...slotForm, dayOfWeek: e.target.value as DayOfWeek })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  >
                    {DAYS_OF_WEEK.map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Status</label>
                  <select
                    value={slotForm.status}
                    onChange={e => setSlotForm({ ...slotForm, status: e.target.value as 'Current' | 'Upcoming' | 'Past' })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  >
                    <option value="Current">Current</option>
                    <option value="Upcoming">Upcoming</option>
                    <option value="Past">Past</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Time Window</label>
                  <input
                    required
                    placeholder="e.g. 09:30 AM – 10:15 AM"
                    value={slotForm.time}
                    onChange={e => setSlotForm({ ...slotForm, time: e.target.value })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Class / Program</label>
                  {isTeacher && teacherClass ? (
                    <div className="w-full px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 cursor-not-allowed">
                      {teacherClass}
                    </div>
                  ) : (
                    <select
                      value={slotForm.program}
                      onChange={e => setSlotForm({ ...slotForm, program: e.target.value as any })}
                      className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                    >
                      <option value="All">All Programs</option>
                      {PROGRAMS.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Activity / Subject</label>
                <input
                  required
                  placeholder="e.g. Montessori Phonics"
                  value={slotForm.subject}
                  onChange={e => setSlotForm({ ...slotForm, subject: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Classroom / Room</label>
                  <input
                    placeholder="e.g. Room 102 • Studio"
                    value={slotForm.room}
                    onChange={e => setSlotForm({ ...slotForm, room: e.target.value })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Teacher / Instructor</label>
                  <input
                    placeholder="e.g. Ms. Priya"
                    value={slotForm.teacherName}
                    onChange={e => setSlotForm({ ...slotForm, teacherName: e.target.value })}
                    className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Class Details / Description</label>
                <textarea
                  required
                  placeholder="Lesson objectives, activities, or materials needed..."
                  value={slotForm.desc}
                  onChange={e => setSlotForm({ ...slotForm, desc: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none h-24 resize-none"
                />
              </div>
              <button
                type="submit"
                disabled={savingSlot}
                className="w-full bg-blue-600 text-white py-3.5 rounded-xl font-black uppercase tracking-widest hover:bg-blue-700 flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {savingSlot ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingSlot ? 'Update Schedule' : 'Save Schedule'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Record / Edit Result Modal */}
      {showResultModal && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="text-lg font-black text-slate-900">{editingResult ? 'Edit Assessment' : 'Record Assessment'}</h3>
              <button type="button" onClick={() => { setShowResultModal(false); setEditingResult(null); }} className="p-2 text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveResult} className="p-6 space-y-4">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Student</label>
                <select
                  required
                  value={resultForm.studentId}
                  onChange={e => setResultForm({ ...resultForm, studentId: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none"
                >
                  <option value="">Select Student...</option>
                  {editableStudents.map(s => <option key={s.id} value={s.id}>{s.name} ({s.program})</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Term</label>
                  <select value={resultForm.term} onChange={e => setResultForm({ ...resultForm, term: e.target.value as any })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none">
                    {TERMS.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Subject</label>
                  <select value={resultForm.subject} onChange={e => setResultForm({ ...resultForm, subject: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none">
                    {SUBJECTS.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Score</label>
                  <input type="number" min={0} required value={resultForm.score} onChange={e => setResultForm({ ...resultForm, score: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none" />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Max Score</label>
                  <input type="number" min={1} required value={resultForm.maxScore} onChange={e => setResultForm({ ...resultForm, maxScore: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none" />
                </div>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-between text-xs font-bold text-emerald-800">
                <span>Computed Grade</span>
                <span className="font-black">{previewGrade} ({previewPct}%)</span>
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Teacher Remarks</label>
                <textarea value={resultForm.remarks} onChange={e => setResultForm({ ...resultForm, remarks: e.target.value })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none h-20 resize-none" />
              </div>
              <button type="submit" disabled={savingResult} className="w-full bg-emerald-600 text-white py-3.5 rounded-xl font-black uppercase tracking-widest hover:bg-emerald-700 flex items-center justify-center gap-2 disabled:opacity-60">
                {savingResult ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingResult ? 'Update Assessment' : 'Save Assessment'}
              </button>
            </form>
          </div>
        </div>
      )}
      {reportPreviewUrl && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-900/75 backdrop-blur-sm p-3 sm:p-6">
          <div className="bg-white rounded-3xl w-full max-w-4xl h-[88vh] p-4 sm:p-6 shadow-2xl flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h3 className="font-black text-slate-900 text-sm sm:text-base truncate">{reportPreviewTitle}</h3>
              <div className="flex items-center gap-2">
                <a href={reportPreviewUrl} target="_blank" rel="noopener noreferrer" className="px-3 py-2 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 text-xs font-black uppercase flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5" /> Open
                </a>
                <a href={reportPreviewUrl} download={`${reportPreviewTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`} className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black uppercase flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button type="button" onClick={() => { URL.revokeObjectURL(reportPreviewUrl); setReportPreviewUrl(null); }} className="p-2 rounded-xl bg-slate-100"><X className="w-4 h-4" /></button>
              </div>
            </div>
            <iframe src={reportPreviewUrl} title={reportPreviewTitle} className="w-full flex-1 rounded-2xl border border-slate-200 bg-slate-100" />
          </div>
        </div>
      )}
    </div>
  );
};
