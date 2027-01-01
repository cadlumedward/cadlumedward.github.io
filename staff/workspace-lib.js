/* Shared staff/owner workspace rules. No emails, passwords, or secrets. */
(function (root) {
  var FALLBACK_AUTO_LIFT_MS = Date.UTC(2027, 0, 3, 16, 0, 0); /* 2027-01-04 00:00 Asia/Manila */
  var DEFAULT_MAINTENANCE_ON = true;

  function parseRoleIds(jr) {
    var out = [], seen = {};
    String(jr || '').split(',').forEach(function (part) {
      var id = part.trim().toLowerCase();
      if (id === 'both') {
        ['qa_labeler', 'capturer'].forEach(function (x) {
          if (!seen[x]) { seen[x] = 1; out.push(x); }
        });
      } else if (id && id !== 'none' && id !== 'no role' && !seen[id]) {
        seen[id] = 1;
        out.push(id);
      }
    });
    return out;
  }

  function normalizeJobRole(jr) {
    var raw = String(jr == null ? '' : jr).trim().toLowerCase();
    if (!raw || raw === 'none' || raw === 'no role' || raw === 'norole') return 'none';
    var ids = parseRoleIds(raw);
    if (ids.indexOf('qa_labeler') > -1 && ids.indexOf('capturer') > -1) return 'qa_labeler,capturer';
    if (ids.indexOf('capturer') > -1 && ids.indexOf('qa_labeler') < 0) return 'capturer';
    if (ids.indexOf('qa_labeler') > -1) return 'qa_labeler';
    return 'none';
  }

  function permsForJobRole(jr) {
    var role = normalizeJobRole(jr);
    if (role === 'qa_labeler') return { link_lane: true, upload_lane: false };
    if (role === 'capturer') return { link_lane: false, upload_lane: true };
    if (role === 'qa_labeler,capturer') return { link_lane: true, upload_lane: true };
    return { link_lane: false, upload_lane: false };
  }

  function jobRoleLabel(jr) {
    var role = normalizeJobRole(jr);
    if (role === 'qa_labeler') return 'QA Labeler';
    if (role === 'capturer') return 'Capturer';
    if (role === 'qa_labeler,capturer') return 'Both';
    return 'No Role';
  }

  function staffIdentityText(values) {
    return (values || []).map(function (v) { return String(v || '').toLowerCase(); }).join(' ')
      .replace(/@[^\s]*/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function isTesterStaffIdentity(values) {
    var t = ' ' + staffIdentityText(values) + ' ';
    return /\b(test|tester|testing)\b/.test(t) || /\brem tester\b/.test(t) || /\bedward test\b/.test(t);
  }

  function isKnownNonTesterStaffIdentity(values) {
    var t = ' ' + staffIdentityText(values) + ' ';
    return /\b(julius|irizze|maica|maicapot|mimipot|mimipotpot|jamaica)\b/.test(t);
  }

  function maintenanceOnFromConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return DEFAULT_MAINTENANCE_ON;
    if (cfg.MAINTENANCE_ON === false || cfg.MAINTENANCE_ON === 'false' || cfg.MAINTENANCE_ON === 0 || cfg.MAINTENANCE_ON === '0') return false;
    if (cfg.MAINTENANCE_ON === true || cfg.MAINTENANCE_ON === 'true' || cfg.MAINTENANCE_ON === 1 || cfg.MAINTENANCE_ON === '1') return true;
    return DEFAULT_MAINTENANCE_ON;
  }

  function fallbackLiftReached(nowMs) {
    return (typeof nowMs === 'number' ? nowMs : Date.now()) >= FALLBACK_AUTO_LIFT_MS;
  }

  function staffMaintenanceActive(opts) {
    opts = opts || {};
    var nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
    if (fallbackLiftReached(nowMs)) return false;
    if (opts.backendMaintenanceOn === true || opts.backendMaintenanceOn === false) return !!opts.backendMaintenanceOn;
    return maintenanceOnFromConfig(opts.config || { MAINTENANCE_ON: DEFAULT_MAINTENANCE_ON });
  }

  function staffMaintenanceBlocked(values, opts) {
    return staffMaintenanceActive(opts) && !isTesterStaffIdentity(values);
  }

  function maintenanceMessage(opts) {
    opts = opts || {};
    if (!staffMaintenanceActive(opts)) return '';
    return 'Staff dashboards are in maintenance. Tester logins only. Edward will open staff access after signed-in tests pass. Fallback auto-open: January 4, 2027 00:00 PH.';
  }

  function classifyBackendFailure(workspaceId, status, bodyText, err) {
    var ws = workspaceId === 'rem' ? 'rem' : 'edward';
    var text = String(bodyText || '') + ' ' + String((err && err.message) || err || '');
    var denied = status === 403 || /access denied|sorry, unable to open|403/i.test(text);
    var html = /<!DOCTYPE html|<html/i.test(String(bodyText || ''));
    if (ws === 'rem' && (denied || html || status >= 400)) {
      return { ok: false, error: 'REM backend unavailable', remUnavailable: true, status: status || 0 };
    }
    if (denied || html) {
      return { ok: false, error: (ws === 'rem' ? 'REM' : 'Edward') + ' backend unavailable', status: status || 0 };
    }
    return null;
  }

  var api = {
    FALLBACK_AUTO_LIFT_MS: FALLBACK_AUTO_LIFT_MS,
    DEFAULT_MAINTENANCE_ON: DEFAULT_MAINTENANCE_ON,
    parseRoleIds: parseRoleIds,
    normalizeJobRole: normalizeJobRole,
    permsForJobRole: permsForJobRole,
    jobRoleLabel: jobRoleLabel,
    staffIdentityText: staffIdentityText,
    isTesterStaffIdentity: isTesterStaffIdentity,
    isKnownNonTesterStaffIdentity: isKnownNonTesterStaffIdentity,
    maintenanceOnFromConfig: maintenanceOnFromConfig,
    fallbackLiftReached: fallbackLiftReached,
    staffMaintenanceActive: staffMaintenanceActive,
    staffMaintenanceBlocked: staffMaintenanceBlocked,
    maintenanceMessage: maintenanceMessage,
    classifyBackendFailure: classifyBackendFailure
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WorkspaceLib = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
