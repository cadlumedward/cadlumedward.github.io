'use strict';
const lib = require('../workspace-lib.js');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'maintenance.json'), 'utf8'));
assert.strictEqual(cfg.MAINTENANCE_ON, true, 'PR must leave maintenance ON');

assert.strictEqual(lib.normalizeJobRole(''), 'none');
assert.strictEqual(lib.normalizeJobRole(null), 'none');
assert.strictEqual(lib.jobRoleLabel(''), 'No Role');
assert.deepStrictEqual(lib.permsForJobRole(''), { link_lane: false, upload_lane: false });
assert.deepStrictEqual(lib.permsForJobRole('qa_labeler'), { link_lane: true, upload_lane: false });
assert.deepStrictEqual(lib.permsForJobRole('capturer'), { link_lane: false, upload_lane: true });
assert.deepStrictEqual(lib.permsForJobRole('qa_labeler,capturer'), { link_lane: true, upload_lane: true });
assert.deepStrictEqual(lib.permsForJobRole('none'), { link_lane: false, upload_lane: false });

const beforeFallback = Date.UTC(2027, 0, 3, 15, 0, 0);
const afterFallback = Date.UTC(2027, 0, 3, 16, 0, 0);
assert.strictEqual(lib.staffMaintenanceActive({ nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceActive({ nowMs: afterFallback, config: cfg }), false);
assert.strictEqual(lib.staffMaintenanceActive({ nowMs: beforeFallback, config: { MAINTENANCE_ON: false } }), false);
assert.strictEqual(lib.staffMaintenanceBlocked(['Julius'], { nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceBlocked(['Irizze'], { nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceBlocked(['Maica'], { nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceBlocked(['Jamaica'], { nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceBlocked(['Mimipot'], { nowMs: beforeFallback, config: cfg }), true);
assert.strictEqual(lib.staffMaintenanceBlocked(['Edward (test)'], { nowMs: beforeFallback, config: cfg }), false);
assert.strictEqual(lib.staffMaintenanceBlocked(['REM Tester'], { nowMs: beforeFallback, config: cfg }), false);

const remFail = lib.classifyBackendFailure('rem', 403, '<!DOCTYPE html>Access Denied');
assert.strictEqual(remFail.error, 'REM backend unavailable');

const staffHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
assert.ok(staffHtml.includes('Forgot password?'));
assert.ok(staffHtml.includes('id="curpw"'));
assert.ok(staffHtml.includes('Change password'));
assert.ok(!/January 3, 2027/.test(staffHtml));
assert.ok(!/Code never expires/.test(staffHtml));
assert.ok(staffHtml.includes('workspace-lib.js'));

const ownerHtml = fs.readFileSync(path.join(__dirname, '..', '..', 'owner', 'index.html'), 'utf8');
assert.ok(ownerHtml.includes('MAINTENANCE_ON'));
assert.ok(ownerHtml.includes('487 / $36.525'));
assert.ok(ownerHtml.includes('146 / $10.95'));
assert.ok(ownerHtml.includes('Reference / View-Only'));
assert.ok(!/January 3, 2027/.test(ownerHtml));

const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
assert.ok(code.includes('MAINTENANCE_ON'));
assert.ok(code.includes('function sendWelcomeEmails'));
assert.ok(code.includes('current password is required'));
assert.ok(code.includes('expires in 15 minutes'));
assert.ok(!/deleteRow\(/.test(code));

const welcome = fs.readFileSync(path.join(__dirname, '..', 'WELCOME-EMAIL.txt'), 'utf8');
assert.ok(welcome.includes('https://cadlumedward.github.io/staff/'));
assert.ok(welcome.includes('{temporary_password}'));
assert.ok(!/@gmail\.com/.test(welcome));

console.log('unit-workspace: ok');
