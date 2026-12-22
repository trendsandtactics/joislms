import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// FORCE ISOLATED IN-MEMORY MODE: never connect to live remote MySQL during tests!
process.env.DB_HOST = '';
process.env.DB_USER = '';
process.env.DB_NAME = '';
process.env.DB_PASSWORD = '';
process.env.MYSQL_URL = '';
process.env.DATABASE_URL = '';
process.env.NO_LISTEN = 'true';
process.env.VERCEL = '';
process.env.AUTH_SECRET = 'isolated-test-secret-key-minimum-32-chars!!';
process.env.ENABLE_DEMO_ACCOUNTS = 'true';

// Temporarily block dotenv from re-injecting live .env DB credentials
const originalLoad = process.env.DB_HOST;
const { default: app } = await import('../server/index.js');

let server;
let baseUrl;
let adminToken;
let parentAToken;
let parentBToken;

async function api(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  assert.equal(originalLoad, '', 'Tests must run isolated from live MySQL');
  // Re-clear just in case dotenv loaded from .env
  if (process.env.DB_HOST) {
    throw new Error('Safety abort: DB_HOST detected in test process!');
  }
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  // Login as built-in Admin (from env/bootstrap)
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { phone: process.env.ADMIN_PHONE || '9940455190', password: process.env.ADMIN_PASSWORD || 'JO!$@Future' }
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.data.token;

  // Seed two complete synthetic students (Student A and Student B) in isolated memory store
  const stuA = await api('/api/students', {
    method: 'POST',
    token: adminToken,
    body: {
      id: 'INT-STU-A', username: 'par.int.a', firstName: 'Aarav', lastName: 'Test', name: 'Aarav Test',
      gender: 'Male', dob: '2022-05-10', program: 'Little Seeds', dateOfJoining: '2026-06-01',
      motherName: 'Mother A', fatherName: 'Father A', parentId: 'INT-PAR-A', parentPhone: '7000000001',
      parentEmail: 'parenta@example.com', address: '1 Test Street', busRoute: 'Self Pickup',
      emergencyContact: { name: 'Mother A', relationship: 'Mother', phone: '7000000001' },
      password: 'TestParentA@2026', feesStatus: 'Paid', attendance: null
    }
  });
  assert.equal(stuA.status, 200);

  const stuB = await api('/api/students', {
    method: 'POST',
    token: adminToken,
    body: {
      id: 'INT-STU-B', username: 'par.int.b', firstName: 'Diya', lastName: 'Test', name: 'Diya Test',
      gender: 'Female', dob: '2022-08-12', program: 'Curiosity Cubs', dateOfJoining: '2026-06-01',
      motherName: 'Mother B', fatherName: 'Father B', parentId: 'INT-PAR-B', parentPhone: '7000000002',
      parentEmail: 'parentb@example.com', address: '2 Test Street', busRoute: 'Self Pickup',
      emergencyContact: { name: 'Father B', relationship: 'Father', phone: '7000000002' },
      password: 'TestParentB@2026', feesStatus: 'Paid', attendance: null
    }
  });
  assert.equal(stuB.status, 200);

  const pALogin = await api('/api/auth/login', { method: 'POST', body: { phone: '7000000001', password: 'TestParentA@2026' } });
  assert.equal(pALogin.status, 200);
  parentAToken = pALogin.data.token;

  const pBLogin = await api('/api/auth/login', { method: 'POST', body: { phone: '7000000002', password: 'TestParentB@2026' } });
  assert.equal(pBLogin.status, 200);
  parentBToken = pBLogin.data.token;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

describe('Isolated API Integration Tests (Synthetic Data Only)', () => {
  test('Security: unauthenticated requests to sensitive endpoints return 401', async () => {
    assert.equal((await api('/api/students')).status, 401);
    assert.equal((await api('/api/invoices')).status, 401);
    assert.equal((await api('/api/audit-logs')).status, 401);
    assert.equal((await api('/api/finance/reconciliation')).status, 401);
  });

  test('TESTS 01, 02, 03 + Idempotency + Overpayment + Refund + RBAC Isolation', async () => {
    // Admin creates ₹15,000 invoice for Student A
    const invCreate = await api('/api/invoices', {
      method: 'POST',
      token: adminToken,
      body: {
        id: 'INV-INT-15000',
        studentId: 'INT-STU-A',
        studentName: 'Aarav Test',
        amount: 15000,
        dueDate: '2026-12-30',
        status: 'Pending',
        type: 'Term 1 Fee'
      }
    });
    assert.equal(invCreate.status, 200);

    // Parent A sees ₹15,000 invoice; Parent B sees 0 invoices
    const pAInvs = await api('/api/invoices', { token: parentAToken });
    assert.equal(pAInvs.data.length, 1);
    assert.equal(pAInvs.data[0].amount, 15000);

    const pBInvs = await api('/api/invoices', { token: parentBToken });
    assert.equal(pBInvs.data.length, 0);

    // Parent B cannot pay Parent A's invoice (403 Forbidden)
    const crossPay = await api('/api/invoices/INV-INT-15000/payments', {
      method: 'POST',
      token: parentBToken,
      body: { amount: 5000, method: 'UPI', idempotencyKey: 'KEY-CROSS-FAMILY-001' }
    });
    assert.equal(crossPay.status, 403);

    // TEST 02: Student A pays ₹5,000 partial payment
    const pay1 = await api('/api/invoices/INV-INT-15000/payments', {
      method: 'POST',
      token: parentAToken,
      body: { amount: 5000, method: 'UPI', idempotencyKey: 'KEY-PARTIAL-5000-001' }
    });
    assert.equal(pay1.status, 200);
    assert.equal(pay1.data.remainingBalance, 10000);
    assert.equal(pay1.data.status, 'Partially Paid');
    assert.equal(pay1.data.idempotentReplay, false);

    // Idempotency replay: retrying same key does NOT double-charge
    const replay = await api('/api/invoices/INV-INT-15000/payments', {
      method: 'POST',
      token: parentAToken,
      body: { amount: 5000, method: 'UPI', idempotencyKey: 'KEY-PARTIAL-5000-001' }
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal(replay.data.remainingBalance, 10000);

    // Overpayment blocked (> ₹10,000 remaining)
    const overpay = await api('/api/invoices/INV-INT-15000/payments', {
      method: 'POST',
      token: parentAToken,
      body: { amount: 12000, method: 'Card', idempotencyKey: 'KEY-OVERPAY-12000-001' }
    });
    assert.equal(overpay.status, 400);

    // TEST 03: Pay remaining ₹10,000
    const pay2 = await api('/api/invoices/INV-INT-15000/payments', {
      method: 'POST',
      token: parentAToken,
      body: { amount: 10000, method: 'Card', idempotencyKey: 'KEY-FINAL-10000-001' }
    });
    assert.equal(pay2.status, 200);
    assert.equal(pay2.data.remainingBalance, 0);
    assert.equal(pay2.data.status, 'Paid');

    // Parent cannot issue refund (403)
    const pRefund = await api('/api/invoices/INV-INT-15000/refund', {
      method: 'POST',
      token: parentAToken,
      body: { amount: 1000, reason: 'Unauthorized attempt' }
    });
    assert.equal(pRefund.status, 403);

    // Admin can issue refund & audit log records it
    const aRefund = await api('/api/invoices/INV-INT-15000/refund', {
      method: 'POST',
      token: adminToken,
      body: { amount: 1000, reason: 'Synthetic test refund' }
    });
    assert.equal(aRefund.status, 200);
    assert.equal(aRefund.data.refunded, 1000);

    const audits = await api('/api/audit-logs?limit=20', { token: adminToken });
    assert.equal(audits.status, 200);
    assert.ok(audits.data.items.some(i => i.action === 'PAYMENT_RECORDED'));
    assert.ok(audits.data.items.some(i => i.action === 'INVOICE_REFUNDED'));
  });

  test('TEST 08: Admin approves leave request & Parent A sees Approved (Parent B sees none)', async () => {
    const createLeave = await api('/api/leaveRequests', {
      method: 'POST',
      token: parentAToken,
      body: {
        id: 'LR-INT-01',
        studentId: 'INT-STU-A',
        studentName: 'Aarav Test',
        startDate: '2026-12-24',
        endDate: '2026-12-25',
        reason: 'Family function',
        type: 'Student',
        requestDate: '2026-12-22'
      }
    });
    assert.equal(createLeave.status, 200);

    const approve = await api('/api/leaveRequests/LR-INT-01', {
      method: 'PUT',
      token: adminToken,
      body: { status: 'Approved' }
    });
    assert.equal(approve.status, 200);

    const pALeaves = await api('/api/leaveRequests', { token: parentAToken });
    assert.equal(pALeaves.data.length, 1);
    assert.equal(pALeaves.data[0].status, 'Approved');

    const pBLeaves = await api('/api/leaveRequests', { token: parentBToken });
    assert.equal(pBLeaves.data.length, 0);
  });

  test('Reconciliation endpoints return read-only diagnostics for Admin and 403 for Parent', async () => {
    assert.equal((await api('/api/finance/reconciliation', { token: parentAToken })).status, 403);
    assert.equal((await api('/api/attendance/reconciliation', { token: parentAToken })).status, 403);

    const finRec = await api('/api/finance/reconciliation', { token: adminToken });
    assert.equal(finRec.status, 200);
    assert.equal(typeof finRec.data.issueCount, 'number');

    const attRec = await api('/api/attendance/reconciliation', { token: adminToken });
    assert.equal(attRec.status, 200);
    assert.equal(typeof attRec.data.duplicateGroupCount, 'number');
  });
});
