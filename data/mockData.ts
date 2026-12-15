import { Student, Invoice, Notice, ChatMessage, Staff, Homework, Certificate, LeaveRequest } from '../types';

/**
 * CURRENT_USER_ID represents the fallback demo parent ID.
 */
export const CURRENT_USER_ID = 'PAR-MASTER-DEMO';

export const JOIS_LOGO_URL = 'https://www.joischools.com/assets/jois-logo-BUnvOotz.png';
export const JOIS_LOCAL_LOGO = '/icon-192.png';

export const mockSig = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNTAiIGhlaWdodD0iNDAiPjxwYXRoIGQ9Ik0xMCwyMCBDMzAsNSAzMCwzNSA1MCwyMCBDNzAsNSA3MCwzNSA5MCwyMCBDMTEwLDUgMTEwLDM1IDEzMCwyMCIgc3Ryb2tlPSJibHVlIiBzdHJva2Utd2lkdGg9IjIiIGZpbGw9Im5vbmUiLz48L3N2Zz4=";
export const adminSig = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNTAiIGhlaWdodD0iNDAiPjxwYXRoIGQ9Ik0xMCwzMCBDMzAsMTAgMzAsNDAgNTAsMTAgQzkwLDQwIDExMCwxMCAxNDAsMzAiIHN0cm9rZT0iYmxhY2siIHN0cm9rZS13aWR0aD0iMiIgZmlsbD0ibm9uZSIvPjwvc3ZnPg==";

export const mockStudents: Student[] = [];
export const mockStaff: Staff[] = [];
export const mockInvoices: Invoice[] = [];
export const mockNotices: Notice[] = [];
export const mockChats: ChatMessage[] = [];
export const mockCertificates: Certificate[] = [];
export const mockHomework: Homework[] = [];
export const mockLeaveRequests: LeaveRequest[] = [];

/**
 * Resolves the child student record for a Parent user.
 * Prioritizes the logged-in user object (`currentUser`), then matches by `parentId` / `parentPhone` in local DB.
 */
export const getMyChild = (currentUser?: any, studentsList?: Student[]): Student | null => {
  let students = studentsList;
  if (!students) {
    const raw = localStorage.getItem('EDUNEXUS_DATABASE');
    if (raw) {
      try {
        students = JSON.parse(raw).students || [];
      } catch {
        students = [];
      }
    } else {
      students = [];
    }
  }

  if (currentUser && currentUser.id) {
    const byId = students.find((s: Student) => s.id === currentUser.id || s.parentId === currentUser.id);
    if (byId) return byId;
    if (currentUser.program && currentUser.firstName) {
      return currentUser as Student;
    }
  }

  if (currentUser?.parentPhone || currentUser?.phone) {
    const phone = String(currentUser.parentPhone || currentUser.phone).replace(/\s+/g, '');
    const byPhone = students.find((s: Student) => s.parentPhone?.replace(/\s+/g, '') === phone);
    if (byPhone) return byPhone;
  }

  if (students.length === 0) return null;
  const matched = students.find((s: Student) => s.parentId === CURRENT_USER_ID);
  return matched || students[0];
};
