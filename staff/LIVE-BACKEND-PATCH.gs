/**
 * LIVE BACKEND PATCH — merge into the deployed Apps Script project.
 * Do NOT replace the whole live Code.gs with the repo copy: production
 * has extra actions (myProfile, setJobRole, addStaff, videos, roles)
 * that the repo file does not fully contain.
 *
 * Edward workspace: paste/merge into the Edward Apps Script project, then
 * Deploy > Manage deployments > Edit > New version.
 * REM workspace: same steps on the REM Google account after deployment
 * access is restored (the REM web app currently returns HTTP 403).
 *
 * After merge:
 * 1. Project Settings > Script properties > add MAINTENANCE_ON = true
 * 2. Keep it true until signed-in staff tests pass.
 * 3. Flip to false to open staff dashboards. No code edit needed.
 * 4. Fallback auto-lift remains January 4, 2027 00:00 Asia/Manila.
 *
 * sendWelcomeEmails(true) is a dry run (names only). Do not run
 * sendWelcomeEmails(false) until Edward asks.
 */

var MAINTENANCE_FALLBACK_LIFT_MS = Date.UTC(2027, 0, 3, 16, 0, 0); // 2027-01-04 00:00 Asia/Manila
var STAFF_SESSION_MS_PATCH = 48 * 60 * 60 * 1000;

function maintenanceSwitchOn_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty('MAINTENANCE_ON');
    if (raw === null || raw === '') return true;
    return /^(1|true|yes|on)$/i.test(String(raw).trim());
  } catch (e) {
    return true;
  }
}

function staffMaintenanceActive_(nowMs) {
  nowMs = typeof nowMs === 'number' ? nowMs : Date.now();
  if (nowMs >= MAINTENANCE_FALLBACK_LIFT_MS) return false;
  return maintenanceSwitchOn_();
}

function staffIdentityText_(values) {
  return (values || []).map(function (v) { return String(v || '').toLowerCase(); }).join(' ')
    .replace(/@[^\s]*/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function isTesterStaffIdentity_(values) {
  var t = ' ' + staffIdentityText_(values) + ' ';
  return /\b(test|tester|testing)\b/.test(t) || /\brem tester\b/.test(t) || /\bedward test\b/.test(t);
}

function maintenanceStatus() {
  var on = staffMaintenanceActive_();
  return {
    ok: true,
    MAINTENANCE_ON: on,
    fallbackAutoLift: '2027-01-04T00:00:00+08:00',
    message: on
      ? 'Staff dashboards are in maintenance. Tester logins only.'
      : 'Staff dashboards are open.'
  };
}

function setMaintenance(req) {
  var s = auth(req);
  if (s.role !== 'owner') return { ok: false, error: 'owner only' };
  var on = !(req && (req.MAINTENANCE_ON === false || req.MAINTENANCE_ON === 'false' || req.on === false));
  PropertiesService.getScriptProperties().setProperty('MAINTENANCE_ON', on ? 'true' : 'false');
  logEvent(s.email, 'maintenance_set', on ? 'on' : 'off');
  return maintenanceStatus();
}

function maintenanceBlockForStaff_(staff, extraNames) {
  if (!staff || staff.role === 'owner') return null;
  if (!staffMaintenanceActive_()) return null;
  var names = [staff.email, staff.name].concat(extraNames || []);
  if (isTesterStaffIdentity_(names)) return null;
  return { ok: false, error: 'Staff dashboards are in maintenance. Tester logins only.', maintenance: true };
}

function normalizeJobRole_(jr) {
  var raw = String(jr == null ? '' : jr).trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'no role') return 'none';
  var ids = raw.split(',').map(function (p) { return p.trim(); }).filter(Boolean);
  var qa = ids.indexOf('qa_labeler') > -1 || ids.indexOf('both') > -1;
  var cap = ids.indexOf('capturer') > -1 || ids.indexOf('both') > -1;
  if (qa && cap) return 'qa_labeler,capturer';
  if (cap) return 'capturer';
  if (qa) return 'qa_labeler';
  return 'none';
}

function permsForJobRole_(jr) {
  var role = normalizeJobRole_(jr);
  if (role === 'qa_labeler') return { link_lane: true, upload_lane: false };
  if (role === 'capturer') return { link_lane: false, upload_lane: true };
  if (role === 'qa_labeler,capturer') return { link_lane: true, upload_lane: true };
  return { link_lane: false, upload_lane: false };
}

function welcomeEmailBody_(staffName, staffEmail, tempPassword, ownerName) {
  return 'Hello ' + staffName + ',\n\n' +
    'Your staff dashboard is ready.\n\n' +
    'Dashboard: https://cadlumedward.github.io/staff/\n' +
    'Username: ' + staffEmail + '\n' +
    'Temporary password: ' + tempPassword + '\n\n' +
    'Steps:\n' +
    '1. Open the dashboard link and choose your workspace (Edward or REM).\n' +
    '2. Log in with the username and temporary password above.\n' +
    '3. You will be asked to set a new password. Enter the temporary password as the current password, then choose a new password of 8 or more characters.\n' +
    '4. If you forget your password later, tap Forgot password on the login screen. A 6-digit code is emailed to this address and expires in 15 minutes.\n\n' +
    'Do not share this email or your password. If you did not expect this message, tell your workspace owner.\n\n' +
    '— ' + ownerName;
}

function randomTempPassword_() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  var temp = '';
  for (var i = 0; i < 12; i++) temp += chars[Math.floor(Math.random() * chars.length)];
  return temp;
}

function staffDisplayName_(s) {
  if (s && s.name) return s.name;
  return holderName(s && s.email);
}

function activeStaffForWelcome_() {
  return staffRows().filter(function (x) { return x.role === 'staff'; });
}

/**
 * Owner-only. dryRun true (default): log names only, send nothing, change no passwords.
 * dryRun false: generate temp passwords, store salted hashes, force change on first login, email staff.
 * Run from the Apps Script editor as sendWelcomeEmails(true) first.
 */
function sendWelcomeEmails(dryRun) {
  if (dryRun !== false) dryRun = true;
  var ownerName = 'Workspace Owner';
  try {
    var owners = staffRows().filter(function (x) { return x.role === 'owner'; });
    if (owners.length) ownerName = staffDisplayName_(owners[0]);
  } catch (e) {}
  var staff = activeStaffForWelcome_();
  var names = staff.map(staffDisplayName_);
  if (dryRun) {
    Logger.log('sendWelcomeEmails dryRun: would email ' + names.length + ' staff: ' + names.join(', '));
    return { ok: true, dryRun: true, count: names.length, names: names };
  }
  var sent = [];
  staff.forEach(function (s) {
    var temp = randomTempPassword_();
    setPassword(s, temp, true);
    MailApp.sendEmail(s.email, 'Your staff dashboard login', welcomeEmailBody_(staffDisplayName_(s), s.email, temp, ownerName));
    sent.push(staffDisplayName_(s));
  });
  logEvent('', 'welcome_emails_sent', sent.length + ' staff');
  return { ok: true, dryRun: false, count: sent.length, names: sent };
}

function ownerSendWelcomeEmails(req) {
  var s = auth(req);
  if (s.role !== 'owner') return { ok: false, error: 'owner only' };
  var dryRun = !(req && (req.dryRun === false || req.dryRun === 'false'));
  return sendWelcomeEmails(dryRun);
}

/* Merge these cases into doPost:
 *   maintenanceStatus:maintenanceStatus, setMaintenance:setMaintenance,
 *   ownerSendWelcomeEmails:ownerSendWelcomeEmails
 * After a successful staff login, call:
 *   var blocked = maintenanceBlockForStaff_(s);
 *   if (blocked) return blocked;
 * In changePassword, require req.currentPassword and verify it against the stored hash.
 * Blank job_role must normalize to none / No Role, never QA Labeler.
 */
