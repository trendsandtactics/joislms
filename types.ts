
export enum UserRole {
  ADMIN = 'Admin',
  TEACHER = 'Teacher',
  PARENT = 'Parent',
  TRANSPORT = 'Bus Manager',
  FOUNDER = 'Founder'
}

export enum View {
  DASHBOARD = 'Home',
  STUDENTS = 'Students',
  ACADEMICS = 'Academics',
  ATTENDANCE = 'Attendance',
  TRANSPORT = 'Bus Tracking',
  SAFETY = 'Security',
  FEES = 'Finance',
  DOCUMENTS = 'Documents',
  COMMUNICATION = 'Messages',
  STAFF = 'Staff',
  SETTINGS = 'Settings',
  LEAVE = 'Leave Requests'
}

export type ProgramType = 'Little Seeds' | 'Curiosity Cubs' | 'Odyssey Owls' | 'Future Makers';

export interface Camera {
  id: string;
  name: string;
  location: string;
  streamUrl: string;
  status: 'Online' | 'Offline' | 'Loading';
  type: 'Indoor' | 'Outdoor' | 'Gate';
}

export interface Student {
  id: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  name: string;
  dob: string;
  bloodGroup?: string;
  motherName: string;
  motherEmail: string;
  fatherName: string;
  fatherEmail: string;
  program: ProgramType;
  dateOfJoining: string;
  offer: 'Early Bird Offer' | 'Regular' | 'Vijayadasami' | 'New Year' | 'Bridge Course';
  emergencyContact: {
    name: string;
    relationship: string;
    phone: string;
  };
  attendance: number | null;
  feesStatus: 'Paid' | 'Pending' | 'Overdue';
  busRoute: string;
  image: string;
  parentId: string;
  username?: string;
  parentPhone: string;
  parentEmail: string;
  address?: string;
  gender?: string;
  password?: string;
  hasPassword?: boolean;
  signature?: string;
}

export interface Staff {
  id: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  name: string;
  username?: string;
  phone: string;
  aadhaarNumber: string;
  email: string;
  dateOfJoining: string;
  classAssigned?: string;
  maritalStatus: 'Married' | 'Unmarried';
  gender?: string;
  status: 'Active' | 'Away';
  role: 'Teacher' | 'Admin' | 'Driver' | 'Clerk' | 'Principal';
  image: string;
  signature?: string;
  emergencyContact: {
    firstName: string;
    middleName?: string;
    lastName: string;
    relationship: string;
    phone: string;
  };
  salaryDetails?: {
    basic: number;
    allowances: number;
    deductions: number;
    net: number;
  };
  password?: string;
  hasPassword?: boolean;
}

export interface FeeBreakdown {
  application: number;
  registration: number;
  material: number;
  term1: number;
  term2: number;
  term3: number;
}

export type CanonicalInvoiceStatus =
  | 'Paid'
  | 'Unpaid'
  | 'Partially Paid'
  | 'Overdue'
  | 'Processing'
  | 'Failed'
  | 'Refunded'
  | 'Cancelled';

export interface InvoicePayment {
  id: string;
  invoiceId: string;
  studentId?: string;
  amount: number;
  method: 'Cash' | 'Online' | 'Cheque' | 'UPI' | 'Card' | 'NetBanking' | 'Refund';
  status: 'Succeeded' | 'Processing' | 'Failed' | 'Refunded';
  transactionRef?: string;
  idempotencyKey?: string;
  notes?: string;
  recordedBy?: string;
  paidAt: string;
}

export interface Invoice {
  id: string;
  studentId: string;
  studentName: string;
  amount: number;
  discountAmount?: number;
  paidAmount?: number;
  refundedAmount?: number;
  academicYear?: string;
  term?: string;
  breakdown?: Partial<FeeBreakdown> & Record<string, number>;
  dueDate: string;
  status: 'Paid' | 'Pending' | 'Overdue' | 'Partially Paid' | 'Processing' | 'Failed' | 'Refunded' | 'Cancelled' | 'Unpaid';
  paymentStatus?: CanonicalInvoiceStatus;
  type: string;
  paymentMethod?: 'Cash' | 'Online' | 'Cheque';
  transactionRef?: string;
  notes?: string;
  payments?: InvoicePayment[];
  paidAt?: string;
  createdAt?: string;
}

export interface AuditLogEntry {
  id: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface AttendanceRecord {
  id: string;
  date: string;
  session?: string;
  present: number;
  absent: number;
  late: number;
  status: 'Completed' | 'Pending';
}

export interface AttendanceLog {
  id: string;
  date: string;
  studentId: string;
  session?: string;
  status: 'Present' | 'Absent' | 'Late';
  updatedBy?: string;
  reason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Certificate {
  id: string;
  type: 'School Letter' | 'Leaving Paper' | 'Good Conduct' | 'Fee Bill' | 'Bonafide' | 'Transfer' | 'Character' | 'Fee Receipt';
  studentName: string;
  studentId: string;
  requestDate: string;
  status: 'Pending' | 'Verified' | 'Issued' | 'Declined';
  reason: string;
  issueDate?: string;
}

export interface Attachment {
  name: string;
  url: string;
  type: 'image' | 'document';
  size?: string;
  encrypted?: boolean;
}

export interface Homework {
  id: string;
  subject: string;
  title: string;
  description: string;
  program?: ProgramType | 'All';
  studentId?: string | null;
  dueDate: string;
  assignedBy: string;
  status: 'Ongoing' | 'Active' | 'Closed';
  attachments?: Attachment[];
  createdAt?: string;
}

export type DayOfWeek = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';

export interface TimetableEntry {
  id: string;
  dayOfWeek?: DayOfWeek;
  time: string;
  subject: string;
  desc: string;
  status: 'Current' | 'Upcoming' | 'Past';
  program: ProgramType | 'All';
  room?: string;
  teacherName?: string;
}

export interface AssessmentResult {
  id: string;
  studentId: string;
  studentName: string;
  program: ProgramType;
  term: 'Term 1' | 'Term 2' | 'Term 3';
  subject: string;
  score: number;
  maxScore: number;
  grade: string;
  remarks: string;
  recordedAt: string;
}

export interface BusRoute {
  id: string;
  route: string;
  driver: string;
  driverPhone: string;
  status: 'Moving' | 'Stopped' | 'Traffic';
  speed: number;
  nextStop: string;
  progress: number;
  stops: string[];
}

export interface LeaveRequest {
  id: string;
  studentId?: string;
  studentName?: string;
  staffId?: string;
  staffName?: string;
  parentId?: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  requestDate: string;
  type?: 'Student' | 'Staff';
  submittedBy?: string;
  submittedByName?: string;
  submittedByRole?: string;
  onBehalfOf?: boolean;
}

export interface Notice {
  id: string;
  title: string;
  content: string;
  priority: 'High' | 'Medium' | 'Low';
  targetGroup: 'All' | ProgramType;
  sender: string;
  date: string;
  attachments?: Attachment[];
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  createdBy: string;
  role: UserRole;
  classId: string | null;
  createdAt: string;
  updatedAt: string;
  attachments?: Attachment[];
  isPinned?: boolean;
  readBy?: string[];
  likes?: string[];
}

export interface ChatMessage {
  id: string;
  senderId?: string;
  receiverId?: string;
  senderName?: string;
  senderRole?: UserRole;
  text: string;
  timestamp: string;
  isRead?: boolean;
  type?: 'Private' | 'Broadcast';
  role?: 'user' | 'model';
  attachments?: Attachment[];
}

export interface ChatConversation {
  id: string;
  participants: {
    id: string;
    name: string;
    role: UserRole;
    image?: string;
  }[];
  lastMessage?: ChatMessage;
  unreadCount: number;
}
