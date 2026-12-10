import { handleSystemSettings } from './modules/settings/settings.mjs';
import { handleCenterRead } from './modules/center/read.mjs';
import { sessionKey, webSessionToken } from './modules/auth/session-key.mjs';
import { randomUUID } from 'node:crypto';
import { handleReports } from './modules/reports/reports.mjs';
import { createServer } from 'node:http';
import { openDatabase } from './infrastructure/database/sqlite.mjs';
import { studentAccess } from './modules/access/policy.mjs';
import { handleAccounts } from './modules/accounts/accounts.mjs';
import { handleAttendance } from './modules/attendance/attendance.mjs';
import { createAuth } from './modules/auth/auth.mjs';
import { handleCenter } from './modules/center/center.mjs';
import { handleEnrollmentRequests } from './modules/enrollments/requests.mjs';
import { handleBilling } from './modules/finance/billing.mjs';
import { handleFinance } from './modules/finance/ledger.mjs';
import { handleWorkflow } from './modules/learning/workflow.mjs';
import { handleNotifications } from './modules/notifications/notifications.mjs';
import { handleStudents } from './modules/students/students.mjs';
import { handleHomework } from './modules/study/homework.mjs';
import { handleQuestionBank } from './modules/study/question-bank.mjs';
import { handleQuizzes, expireQuizAttempts } from './modules/study/quizzes.mjs';
import { ApiError, fail, readBody, apiResult } from './shared/http.mjs';

export function createApplication({ requestLogger, database, dataFile, legacyFile, production = false, trustLoopbackProxy = false, adminPassword, allowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'] } = {}) {
  const db = database ?? openDatabase(dataFile, { production, adminPassword, legacyFile });
  const auth = createAuth(db, { production, trustLoopbackProxy });
  const { authorize } = auth;

  let activeUploads = 0;
  const server = createServer(async (req, res) => {
    const requestId = randomUUID();
    const started = performance.now();
    res.setHeader('X-Request-Id', requestId);
    res.once('finish', () => {
      // Exclude URLs, identities, headers and bodies from telemetry.
      try { requestLogger?.({ event: 'http_request', requestId, status: res.statusCode, durationMs: Math.round((performance.now() - started) * 100) / 100 }); }
      catch { /* A log sink must not break the request. */ }
    });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let uploadSlot = false;
    try {
      const origin = req.headers.origin;
      if (origin) {
        if (!allowedOrigins.includes(origin)) fail(403, 'Origin is not allowed');
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Session-Mode');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
      }
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      const login = path === '/api/auth/login' && method === 'POST';
      if (!origin && ['POST', 'PUT', 'DELETE'].includes(method) &&
          (webSessionToken(req) || (login && req.headers['x-session-mode'] === 'cookie'))) {
        fail(403, 'Origin is not allowed');
      }
      if (origin && login && req.headers['x-session-mode'] !== 'cookie') fail(403, 'Browser login requires a cookie session');
      // Read large uploads before taking the PostgreSQL transaction lock.
      if (['POST', 'PUT'].includes(req.method)) {
        const requestPath = path;
        const largeUpload = /^\/api\/v1\/(assignments|submissions|submission-files)(?:\/|$)/.test(requestPath);
        const limit = largeUpload ? 12 * 1024 * 1024
          : /^\/api\/v1\/(quizzes|attempts)(?:\/|$)/.test(requestPath) ? 512 * 1024
            : requestPath === '/api/auth/avatar' || /^\/api\/users(?:\/|$)/.test(requestPath) ? 190000 : 64 * 1024;
        if (largeUpload) {
          const key = sessionKey(req);
          if (!key) fail(401, 'Your session has expired. Please sign in again');
          if (activeUploads >= 8) fail(503, 'Too many uploads. Try again shortly');
          activeUploads++;
          uploadSlot = true;
          await db.run(() => authorize(req), { identityReadsOnly: true, sessionKey: key });
        }
        req.parsedBody = await readBody(req, limit);
      }
      const studentReadsOnly = method === 'GET' && /^\/api\/students(?:\/[^/]+)?$/.test(path);
      const centerMatchRead=method==='GET'&&path.match(/^\/api\/v1\/(branches|rooms|subjects|courses|classes|enrollments|sessions)(?:\/([^/]+))?$/);
      const centerRead=centerMatchRead?{resource:centerMatchRead[1],id:centerMatchRead[2]}:null;
      const chargeRead = method === 'GET' && path.match(/^\/api\/v1\/charges(?:\/([^/]+))?$/);
      const financeRead = chargeRead ? {kind: 'ledger', id: chargeRead[1]} : method === 'GET' && path === '/api/v1/reports/finance' ? {kind: 'report'} : null;
      const submissionRead = method === 'GET' && path.match(/^\/api\/v1\/assignments\/([^/]+)\/(submission|submissions)$/);
      const fileRead = method === 'GET' && path.match(/^\/api\/v1\/submission-files\/([^/]+)$/);
      const bankRead = method === 'GET' && path.match(/^\/api\/v1\/question-bank(?:\/([^/]+))?$/);
      const learningRead = fileRead ? {kind: 'file', id: fileRead[1]} : bankRead ? {kind: 'bank', id: bankRead[1]} : submissionRead ? {kind: submissionRead[2], id: submissionRead[1]} : method === 'GET' && path === '/api/v1/assignments' ? {kind: 'assignments'} : method === 'GET' && path === '/api/v1/reports/learning' ? {kind: 'report'} : method === 'GET' && path === '/api/v1/reports/options' ? {kind:'report-options'} : null;
      const operationsKinds = {'/api/v1/notifications':'inbox','/api/v1/notifications/options':'options','/api/v1/notifications/preferences':'preferences','/api/v1/notifications/settings':'settings','/api/v1/notifications/deliveries':'deliveries','/api/v1/enrollment-requests':'requests'};
      const operationsRead = method === 'GET' && Object.hasOwn(operationsKinds,path) ? {kind: operationsKinds[path], branchId: url.searchParams.get('branchId') || null, deliveryQuery: operationsKinds[path] === 'deliveries' ? Object.fromEntries(['current','pageSize','status','channel','type'].map(key=>[key,url.searchParams.get(key)])) : undefined} : null;
      const attendanceRead = method === 'GET' && path.match(/^\/api\/v1\/sessions\/([^/]+)\/attendance$/);
      const workflowKinds = {'/api/v1/leave-requests':'leave','/api/v1/makeup-bookings':'bookings','/api/v1/makeup-absences':'absences','/api/v1/makeup-options':'options','/api/v1/reports/attendance':'report'};
      const workflowRead = attendanceRead ? {kind: 'attendance', id: attendanceRead[1]} : method === 'GET' && Object.hasOwn(workflowKinds,path) ? {kind: workflowKinds[path], studentId: url.searchParams.get('studentId'), sourceSessionId: url.searchParams.get('sourceSessionId')} : null;
      const identityReadsOnly = studentReadsOnly || !!centerRead || !!financeRead || !!learningRead || !!operationsRead || !!workflowRead || (method === 'GET' && path === '/api/auth/me');
      let result;
      if (method === 'OPTIONS') result = { status: 204 };
      else if (path === '/api/health/live' && method === 'GET') result = apiResult({ status: 'ok' });
      else result = await db.run(async () => {
        if (path === '/api/health' && method === 'GET') { db.check?.(); return apiResult({ status: 'ok' }); }
        if (path.startsWith('/api/auth/')) return auth.handleAuth({ req, res, path, method });

        const user = authorize(req);
        if (path === '/api/v1/system-settings') return handleSystemSettings({ db, user, req, method });
        if(centerRead&&db.centerReader)return apiResult(await handleCenterRead({reader:db.centerReader,user,selection:centerRead,fail}));
        if (path.startsWith('/api/v1/reports/')) return apiResult(handleReports({ db, user, path, method, query: url.searchParams, fail }));
        if (/^\/api\/v1\/enrollment-requests(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleEnrollmentRequests({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(billing|billing-plans)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleBilling({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(charges|payments)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleFinance({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/(assignments|submissions|submission-files)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req, 12 * 1024 * 1024) : {};
          return apiResult(handleHomework({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/question-bank(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleQuestionBank({ db, user: authorize(req), path, method, input, query: url.searchParams, fail }));
        }
        if (/^\/api\/v1\/(quizzes|attempts)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req, 512 * 1024) : {};
          return apiResult(handleQuizzes({ db, user: authorize(req), path, method, input, fail }));
        }
        if (/^\/api\/v1\/notifications(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleNotifications({ db, user: authorize(req), path, method, input, query: url.searchParams, fail }));
        }
        if (/^\/api\/v1\/(leave-requests|makeup-options|makeup-absences|makeup-bookings)(?:\/|$)/.test(path)) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleWorkflow({ db, user: authorize(req), path, method, input, query: url.searchParams, fail }));
        }
        if (path === '/api/center-options' && method === 'GET') {
          if (!['admin', 'manager'].includes(user.role)) fail(403, 'Access denied');
          return apiResult({
            teachers: db.state.users.filter(account => account.role === 'teacher' && account.status === 'active')
              .map(account => ({ id: account.id, name: account.username, active: true })),
            students: db.state.students.filter(student => student.status === 'active' && studentAccess(user, student.id, db.state))
              .map(student => ({ id: student.id, name: `${student.fullName} (${student.studentCode})`, active: true })),
          });
        }
        const attendanceMatch = path.match(/^\/api\/v1\/sessions\/([^/]+)\/attendance(\/finalize)?$/);
        if (attendanceMatch) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleAttendance({ db, sessionId: attendanceMatch[1], finalize: !!attendanceMatch[2], method, user: authorize(req), input, fail }));
        }
        const centerMatch = path.match(/^\/api\/v1\/([a-z]+)(?:\/([^/]+))?$/);
        if (centerMatch) {
          const input = ['POST', 'PUT'].includes(method) ? await readBody(req) : {};
          return apiResult(handleCenter({ db, resource: centerMatch[1], id: centerMatch[2], method, user: authorize(req), input, fail }));
        }
        if (path === '/api/users' || path.startsWith('/api/users/') || path === '/api/roles' || path.startsWith('/api/roles/')) {
          return handleAccounts({ db, user, req, path, method, auth });
        }
        if (path === '/api/students' || path.startsWith('/api/students/') || ['/api/overview', '/api/student-options'].includes(path)) {
          return handleStudents({ db, user, req, path, method, url, auth });
        }
        fail(404, 'API endpoint not found');
      }, { studentReadsOnly, identityReadsOnly, sessionKey: identityReadsOnly ? sessionKey(req) : null, centerRead, financeRead, learningRead, operationsRead, workflowRead });
      if (result.status === 204) { res.writeHead(204); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: 200, ...result }));
    } catch (error) {
      const readinessFailure = !(error instanceof ApiError) && req.method === 'GET' && req.url.split('?')[0] === '/api/health';
      const status = error instanceof ApiError ? error.status : readinessFailure ? 503 : 500;
      if (status === 500) console.error('API request failed:', error.code ?? error.message);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: status, data: null, message: status === 500 ? 'Internal server error' : readinessFailure ? 'Service unavailable' : error.message }));
    } finally {
      if (uploadSlot) activeUploads--;
    }
  });
  server.requestTimeout = 120000;
  const expiryTimer = setInterval(async () => {
    try { await db.run(() => expireQuizAttempts(db)); } catch (error) { console.error('Quiz expiry failed:', error.code ?? error.message); }
  }, 10000);
  expiryTimer.unref();
  server.databaseClosed = new Promise((resolve, reject) => server.once('close', () => {
    clearInterval(expiryTimer);
    Promise.resolve().then(() => db.close()).then(resolve, reject);
  }));
  return server;
}
