import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import {
  RELATIONSHIP_OPTIONS,
  isValidIndianPhone,
  isValidEmail,
  isValidAadhaar,
  validateStudentForm,
  validateStaffForm
} from '../services/validation.ts';
import {
  SCHOOL_TIMING_WINDOWS,
  formatTimingRestrictionMessage
} from '../services/timingConfig.ts';
import {
  buildCertificatePdfBytes,
  buildProgressReportPdfBytes,
  buildAttendanceReportPdfBytes
} from '../services/reportPdf.ts';

// FORCE ISOLATED IN-MEMORY MODE: zero live MySQL access!
process.env.DB_HOST = '';
process.env.DB_USER = '';
process.env.DB_NAME = '';
process.env.DB_PASSWORD = '';
process.env.MYSQL_URL = '';
process.env.DATABASE_URL = '';
process.env.NO_LISTEN = 'true';
process.env.VERCEL = '';
process.env.AUTH_SECRET = 'isolated-test-13-issues-secret-32chars!!';
process.env.ENABLE_DEMO_ACCOUNTS = 'true';

const { default: app } = await import('../server/index.js');

let server;
let baseUrl;

async function api(urlPath, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  if (process.env.DB_HOST) throw new Error('Safety abort: DB_HOST detected!');
  await new Promise(resolve => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

describe('13 User-Reported Issues Verification Suite', () => {
  test('#1 & #6: Frontend rejects empty and whitespace-only Student & Staff profiles', () => {
    const stuEmpty = validateStudentForm({}, false);
    assert.equal(stuEmpty.valid, false);
    assert.ok(stuEmpty.errors.firstName);
    assert.ok(stuEmpty.errors.parentPhone);
    assert.ok(stuEmpty.errors['emergencyContact.relationship']);

    const stuSpaces = validateStudentForm({
      firstName: '   ', lastName: '  ', gender: 'Male', dob: '2022-01-01',
      program: 'Little Seeds', dateOfJoining: '2026-06-01',
      motherName: '   ', fatherName: 'Father', parentPhone: '9876543210',
      parentEmail: 'parent@example.com', address: '   ', busRoute: 'Self Pickup',
      password: 'Password1!',
      emergencyContact: { name: '   ', relationship: 'Mother', phone: '9876543210' }
    }, false);
    assert.equal(stuSpaces.valid, false);
    assert.ok(stuSpaces.errors.firstName);
    assert.ok(stuSpaces.errors.motherName);
    assert.ok(stuSpaces.errors.address);
    assert.ok(stuSpaces.errors['emergencyContact.name']);

    const staffEmpty = validateStaffForm({}, false);
    assert.equal(staffEmpty.valid, false);
    assert.ok(staffEmpty.errors.firstName);
    assert.ok(staffEmpty.errors.phone);
    assert.ok(staffEmpty.errors.aadhaarNumber);
    assert.ok(staffEmpty.errors['emergencyContact.firstName']);
  });

  test('#2: Relationship dropdown contains exact required options including Other', () => {
    assert.deepEqual(
      [...RELATIONSHIP_OPTIONS],
      ['Father', 'Mother', 'Guardian', 'Grandfather', 'Grandmother', 'Other']
    );
  });

  test('#3: Phone number validation enforces exactly 10 digits (rejects letters/symbols/lengths)', () => {
    assert.equal(isValidIndianPhone('9876543210'), true);
    assert.equal(isValidIndianPhone('987654321'), false);      // 9 digits
    assert.equal(isValidIndianPhone('98765432101'), false);    // 11 digits
    assert.equal(isValidIndianPhone('98765abcde'), false);     // letters
    assert.equal(isValidIndianPhone('+919876543210'), false);  // special char +
    assert.equal(isValidIndianPhone('98765-43210'), false);    // dash
    assert.equal(isValidIndianPhone('98765 43210'), false);    // space
    assert.equal(isValidEmail('valid@school.in'), true);
    assert.equal(isValidEmail('bad-email'), false);
    assert.equal(isValidAadhaar('123456789012'), true);
    assert.equal(isValidAadhaar('12345'), false);
  });

  test('#4: Portal username rejects 10-digit phone numbers as username', () => {
    const res = validateStudentForm({
      firstName: 'Aarav', lastName: 'K', gender: 'Male', dob: '2022-01-01',
      program: 'Little Seeds', dateOfJoining: '2026-06-01',
      motherName: 'M', fatherName: 'F', parentPhone: '9876543210',
      parentEmail: 'm@example.com', address: '123 Road', busRoute: 'Self Pickup',
      username: '9876543210', password: 'Password1!',
      emergencyContact: { name: 'M', relationship: 'Mother', phone: '9876543210' }
    }, false);
    assert.equal(res.valid, false);
    assert.ok(res.errors.username);
  });

  test('#5: Bus Tracking removes trapped nested scroll and enables touch-pan-y', () => {
    const src = fs.readFileSync(path.resolve('views/Transport.tsx'), 'utf8');
    assert.equal(src.includes('lg:max-h-full'), false);
    assert.ok(src.includes('touch-pan-y'));
    assert.ok(src.includes('pb-24'));
  });

  test('#7 & #10: Report & Certificate PDFs generate valid %PDF-1.4 documents with delayed URL cleanup', () => {
    const certBytes = buildCertificatePdfBytes({
      id: 'DOC-1', type: 'Bonafide', studentName: 'Aarav Test', studentId: 'SYN-1',
      requestDate: '2026-12-22', issueDate: '2026-12-22', status: 'Issued', reason: 'Passport'
    });
    assert.ok(certBytes.byteLength > 500);
    assert.ok(new TextDecoder().decode(certBytes.slice(0, 8)).startsWith('%PDF-1.4'));

    const reportBytes = buildProgressReportPdfBytes([
      { id: 'R1', studentId: 'SYN-1', studentName: 'Aarav Test', program: 'Little Seeds', term: 'Term 1', subject: 'Math', score: 92, maxScore: 100, grade: 'A+', remarks: 'Good', recordedAt: '2026-12-22' }
    ], 'Progress Report', 'Term 1');
    assert.ok(new TextDecoder().decode(reportBytes.slice(0, 8)).startsWith('%PDF-1.4'));

    const attBytes = buildAttendanceReportPdfBytes(
      [{ id: 'SYN-1', name: 'Aarav Test', program: 'Little Seeds' }],
      [{ id: 'AL-1', studentId: 'SYN-1', date: '2026-12-22', status: 'Present' }],
      'Attendance Summary', 'Dec 2026', '2026-12'
    );
    assert.ok(new TextDecoder().decode(attBytes.slice(0, 8)).startsWith('%PDF-1.4'));

    // Ensure Documents.tsx no longer revokes Blob URL synchronously right after click()
    const docSrc = fs.readFileSync(path.resolve('views/Documents.tsx'), 'utf8');
    assert.equal(docSrc.includes('a.click();\n    URL.revokeObjectURL(url);'), false);
    assert.ok(docSrc.includes('buildCertificatePdfBytes'));
  });

  test('#9: Timing window restriction messages include start time, end time, days & role', () => {
    const msg = formatTimingRestrictionMessage('attendance', 'Teacher', { isActionBlocked: true });
    assert.ok(msg.includes(SCHOOL_TIMING_WINDOWS.attendance.startTime));
    assert.ok(msg.includes(SCHOOL_TIMING_WINDOWS.attendance.endTime));
    assert.ok(msg.includes(SCHOOL_TIMING_WINDOWS.attendance.days));
    assert.ok(msg.includes('Teacher'));
  });

  test('#13: ChatWindow fixes message bubble clipping and timestamp overlap', () => {
    const chatSrc = fs.readFileSync(path.resolve('services/ChatWindow.tsx'), 'utf8');
    assert.ok(chatSrc.includes('[overflow-wrap:anywhere]'));
    assert.ok(chatSrc.includes('min-w-0'));
    assert.ok(chatSrc.includes('whitespace-nowrap'));
  });

  test('#1, #6, #8, #11, #12: Independent multi-role auth, backend validation, leave workflow & parent report isolation', async () => {
    // 1. Independent logins for Admin, Teacher, Parent, Bus Manager, Staff (no mode switching!)
    const adminRes = await api('/api/auth/login', {
      method: 'POST', body: { phone: process.env.ADMIN_PHONE || '9940455190', password: process.env.ADMIN_PASSWORD || 'JO!$@Future' }
    });
    const teacherRes = await api('/api/auth/login', {
      method: 'POST', body: { phone: 'teacher.demo', password: process.env.DEMO_TEACHER_PASSWORD || 'Teacher@123' }
    });
    const parentDemoRes = await api('/api/auth/login', {
      method: 'POST', body: { phone: 'parent.demo', password: process.env.DEMO_PARENT_PASSWORD || 'Parent@123' }
    });
    const transportRes = await api('/api/auth/login', {
      method: 'POST', body: { phone: 'transport.demo', password: process.env.DEMO_TRANSPORT_PASSWORD || 'Transport@123' }
    });
    const staffRes = await api('/api/auth/login', {
      method: 'POST', body: { phone: 'staff.demo', password: process.env.DEMO_STAFF_PASSWORD || 'Staff@123' }
    });

    assert.equal(adminRes.status, 200);
    assert.equal(teacherRes.status, 200);
    assert.equal(parentDemoRes.status, 200);
    assert.equal(transportRes.status, 200);
    assert.equal(staffRes.status, 200);
    assert.equal(transportRes.data.role, 'Bus Manager');

    const adminToken = adminRes.data.token;
    const teacherToken = teacherRes.data.token;

    // 2. Backend rejects empty Student & Staff creation (#1, #6)
    const badStu = await api('/api/students', { method: 'POST', token: adminToken, body: { id: 'BAD-1', firstName: '   ' } });
    assert.equal(badStu.status, 400);
    assert.ok(badStu.data.fields?.firstName);

    const badStaff = await api('/api/staff', { method: 'POST', token: adminToken, body: { id: 'BAD-S1', phone: '12345' } });
    assert.equal(badStaff.status, 400);
    assert.ok(badStaff.data.fields?.phone);

    // 3. Create 2 synthetic students with unique portal usernames (#4)
    const stuARes = await api('/api/students', {
      method: 'POST', token: adminToken,
      body: {
        id: 'Q13-STU-A', username: 'par.q13a', firstName: 'Aarav', lastName: 'One', name: 'Aarav One',
        gender: 'Male', dob: '2022-05-10', program: 'Little Seeds', dateOfJoining: '2026-06-01',
        motherName: 'Mother One', fatherName: 'Father One', parentPhone: '8111111111',
        parentEmail: 'one@example.com', address: 'Address One', busRoute: 'Self Pickup',
        password: 'ParentOne@2026', emergencyContact: { name: 'Mother One', relationship: 'Mother', phone: '8111111111' }
      }
    });
    assert.equal(stuARes.status, 200);

    const stuBRes = await api('/api/students', {
      method: 'POST', token: adminToken,
      body: {
        id: 'Q13-STU-B', username: 'par.q13b', firstName: 'Diya', lastName: 'Two', name: 'Diya Two',
        gender: 'Female', dob: '2022-08-12', program: 'Little Seeds', dateOfJoining: '2026-06-01',
        motherName: 'Mother Two', fatherName: 'Father Two', parentPhone: '8222222222',
        parentEmail: 'two@example.com', address: 'Address Two', busRoute: 'Self Pickup',
        password: 'ParentTwo@2026', emergencyContact: { name: 'Father Two', relationship: 'Father', phone: '8222222222' }
      }
    });
    assert.equal(stuBRes.status, 200);

    // Login Parent A by USERNAME (not phone!) and Parent B by phone
    const pALogin = await api('/api/auth/login', { method: 'POST', body: { phone: 'par.q13a', password: 'ParentOne@2026' } });
    const pBLogin = await api('/api/auth/login', { method: 'POST', body: { phone: '8222222222', password: 'ParentTwo@2026' } });
    assert.equal(pALogin.status, 200);
    assert.equal(pBLogin.status, 200);

    // 4. Parent Report & Document Isolation (#12 CRITICAL PRIVACY CHECK)
    await api('/api/results', {
      method: 'POST', token: adminToken,
      body: { id: 'RES-Q13-B', studentId: 'Q13-STU-B', studentName: 'Diya Two', program: 'Little Seeds', term: 'Term 1', subject: 'Math', score: 95, maxScore: 100, grade: 'A+', remarks: 'Private', recordedAt: '2026-12-22' }
    });
    await api('/api/certificates', {
      method: 'POST', token: adminToken,
      body: { id: 'CERT-Q13-B', studentId: 'Q13-STU-B', studentName: 'Diya Two', type: 'Bonafide', requestDate: '2026-12-22', status: 'Issued', reason: 'Private' }
    });

    const pAResults = await api('/api/results', { token: pALogin.data.token });
    const pBResults = await api('/api/results', { token: pBLogin.data.token });
    assert.equal(pAResults.data.length, 0); // Parent A MUST NOT see Student B's report!
    assert.equal(pBResults.data.length, 1);

    const pACerts = await api('/api/certificates', { token: pALogin.data.token });
    assert.equal(pACerts.data.length, 0);

    // 5. Leave Management (#8): Teacher submits own leave independently; cannot self-approve; invalid date rejected
    const badLeave = await api('/api/leaveRequests', {
      method: 'POST', token: teacherToken,
      body: { id: 'LR-BAD', staffId: 'TCH-DEMO', staffName: 'Demo Teacher', type: 'Staff', startDate: '2026-12-28', endDate: '2026-12-24', reason: 'Backwards', requestDate: '2026-12-22' }
    });
    assert.equal(badLeave.status, 400);

    const tLeave = await api('/api/leaveRequests', {
      method: 'POST', token: teacherToken,
      body: { id: 'LR-T-OWN', staffId: 'TCH-DEMO', staffName: 'Demo Teacher', type: 'Staff', startDate: '2026-12-24', endDate: '2026-12-25', reason: 'Medical checkup', status: 'Pending', requestDate: '2026-12-22' }
    });
    assert.equal(tLeave.status, 200);
    assert.equal(tLeave.data.item.submittedBy, 'TCH-DEMO');
    assert.equal(tLeave.data.item.onBehalfOf, false);

    // Teacher CANNOT approve their own staff leave!
    const selfApprove = await api('/api/leaveRequests/LR-T-OWN', {
      method: 'PUT', token: teacherToken, body: { status: 'Approved' }
    });
    assert.equal(selfApprove.status, 403);

    // Admin approves Teacher leave
    const adminApprove = await api('/api/leaveRequests/LR-T-OWN', {
      method: 'PUT', token: adminToken, body: { status: 'Approved' }
    });
    assert.equal(adminApprove.status, 200);

    // Admin creates leave on behalf of Teacher -> records onBehalfOf = true
    const onBehalf = await api('/api/leaveRequests', {
      method: 'POST', token: adminToken,
      body: { id: 'LR-ADM-OBO', staffId: 'TCH-DEMO', staffName: 'Demo Teacher', type: 'Staff', startDate: '2026-12-29', endDate: '2026-12-30', reason: 'Emergency', status: 'Approved', requestDate: '2026-12-22' }
    });
    assert.equal(onBehalf.status, 200);
    assert.equal(onBehalf.data.item.onBehalfOf, true);
    assert.equal(onBehalf.data.item.submittedByRole, 'Admin');
  });
});
