'use strict';
const http = require('http');
const { URL } = require('url');

function createMockBackend(opts) {
  opts = opts || {};
  const workspace = opts.workspace || 'edward';
  const maintenanceOn = opts.maintenanceOn !== false;
  const users = opts.users || {
    'tester@example.com': { password: 'tester-pass', role: 'staff', name: 'Edward (test)', jobRole: 'qa_labeler,capturer', mustChange: false },
    'staffer@example.com': { password: 'staff-pass', role: 'staff', name: 'Julius', jobRole: '', mustChange: false },
    'owner@example.com': { password: 'owner-pass', role: 'owner', name: 'Owner', jobRole: 'none', mustChange: false }
  };
  const tokens = {};

  function json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' });
      return res.end();
    }
    if (opts.unavailable) {
      res.writeHead(403, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' });
      return res.end('<!DOCTYPE html><html><body>Access Denied</body></html>');
    }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch (e) { return json(res, 200, { ok: false, error: 'bad json' }); }
      const action = body.action || new URL(req.url, 'http://localhost').searchParams.get('action');
      if (action === 'maintenanceStatus') {
        return json(res, 200, { ok: true, MAINTENANCE_ON: maintenanceOn, fallbackAutoLift: '2027-01-04T00:00:00+08:00' });
      }
      if (action === 'login') {
        const u = users[String(body.email || '').toLowerCase()];
        if (!u || u.password !== body.password) return json(res, 200, { ok: false, error: 'wrong email or password' });
        if (u.role !== 'owner' && maintenanceOn && !/test/i.test(u.name)) {
          return json(res, 200, { ok: false, error: 'Staff dashboards are in maintenance. Tester logins only.', maintenance: true });
        }
        const token = 'tok-' + Math.random().toString(16).slice(2);
        tokens[token] = u;
        return json(res, 200, { ok: true, token, email: body.email, role: u.role, name: u.name, jobRole: u.jobRole || 'none', mustChange: !!u.mustChange, permissions: rolePerms(u.jobRole) });
      }
      const user = tokens[body.token];
      if (action === 'myProfile' || action === 'myStats') {
        if (!user) return json(res, 200, { ok: false, error: 'session expired, please log in again' });
        return json(res, 200, {
          ok: true, email: 'hidden', name: user.name, role: user.role, jobRole: user.jobRole || 'none',
          permissions: rolePerms(user.jobRole), rate: 1.2, hrsDay: 2, hrsWeek: 10,
          stats: { linksToday: 0, hoursToday: 0, submittedUnique: 0, netOutput: 0, correctionsReturned: 0, sessions: [], insertions: [] },
          payroll: { amountDue: 0, unpaidHours: 0 }, corrections: []
        });
      }
      if (action === 'changePassword') {
        if (!user) return json(res, 200, { ok: false, error: 'session expired, please log in again' });
        if (!body.currentPassword) return json(res, 200, { ok: false, error: 'current password is required' });
        if (body.currentPassword !== user.password) return json(res, 200, { ok: false, error: 'current password is incorrect' });
        user.password = body.newPassword;
        user.mustChange = false;
        return json(res, 200, { ok: true });
      }
      if (action === 'forgotPassword') {
        return json(res, 200, { ok: true, message: 'If that email has an account, a 6-digit code was sent. It expires in 15 minutes.' });
      }
      if (action === 'logout') return json(res, 200, { ok: true });
      if (action === 'ownerSendWelcomeEmails') {
        if (!user || user.role !== 'owner') return json(res, 200, { ok: false, error: 'owner only' });
        const names = Object.values(users).filter((u) => u.role === 'staff').map((u) => u.name);
        return json(res, 200, { ok: true, dryRun: true, count: names.length, names });
      }
      return json(res, 200, { ok: false, error: 'unknown action' });
    });
  });

  return {
    server,
    listen(port) {
      return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port)));
    },
    close() { return new Promise((resolve) => server.close(resolve)); }
  };
}

function rolePerms(jr) {
  const role = String(jr || '').trim();
  if (role === 'qa_labeler') return { link_lane: true, upload_lane: false };
  if (role === 'capturer') return { link_lane: false, upload_lane: true };
  if (role === 'qa_labeler,capturer') return { link_lane: true, upload_lane: true };
  return { link_lane: false, upload_lane: false };
}

module.exports = { createMockBackend };

if (require.main === module) {
  const mock = createMockBackend({ workspace: process.argv[2] || 'edward', unavailable: process.argv[3] === '403' });
  mock.listen(Number(process.argv[4] || 8787)).then((port) => {
    console.log('mock backend on', port);
  });
}
