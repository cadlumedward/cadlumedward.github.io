// Budol Staff Platform — backend (Edward's own platform, no Muse accounts for staff)
var LOG_ID = '126pVMzoVvrnvfqQtXynao8joBdlbnKGaoAyatm8NhQs';
var TRACKER_ID = '1zLFFkyasUkeFxQgdT0_eWgI5VKN8bjQPY36p2qVPlso';
var RENTAL_ID = '1PlmRDj96uA4PMbk3pW-fHC1Hezw4yeno1wSYgWV1e7c';
var TZ = 'Asia/Manila';
var MAINTENANCE_FALLBACK_LIFT_MS = Date.UTC(2027, 0, 3, 16, 0, 0); // 2027-01-04 00:00 Asia/Manila
var STAFF_SESSION_MS = 48 * 60 * 60 * 1000;
var STAFF_SESSION_CACHE_SEC = 21600; // CacheService max; sheet keeps the 48h session

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var fn = {login:login, logout:logout, changePassword:changePassword,
      getQueue:getQueue, saveLink:saveLink, getStatus:getStatus,
      ownerView:ownerView, updateSettings:updateSettings, myStats:myStats,
      forgotPassword:forgotPassword, resetPassword:resetPassword,
      ownerResetPassword:ownerResetPassword, setupBackups:setupBackups, runBackup:runBackup,
      ownerPayroll:ownerPayroll, markPaid:markPaid, heartbeat:heartbeat, ownerForceLogout:ownerForceLogout,
      getTopProducts:getTopProducts, remapLane:remapLane, getPaymentArchive:getPaymentArchive,
      reserveBatch:reserveBatch, releaseClaim:releaseClaim, reassignReservation:reassignReservation,
      ownerAdjustLog:ownerAdjustLog, ownerEditSession:ownerEditSession,
      rejectLink:rejectLink, verifyCorrection:verifyCorrection, cancelCorrection:cancelCorrection,
      disputeCorrection:disputeCorrection, resolveDispute:resolveDispute,
      skipProduct:skipProduct, reviewSkip:reviewSkip,
      maintenanceStatus:maintenanceStatus, setMaintenance:setMaintenance,
      myProfile:myProfile, ownerSendWelcomeEmails:ownerSendWelcomeEmails}[req.action];
    out = fn ? fn(req) : {ok:false, error:'unknown action'};
  } catch (err) { out = {ok:false, error:String(err)}; }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}
function doGet() {
  return ContentService.createTextOutput(JSON.stringify(maintenanceStatus()))
    .setMimeType(ContentService.MimeType.JSON);
}
function nowStr(d){ return Utilities.formatDate(d||new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function hashPw(salt, pw){
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + pw);
  return bytes.map(function(b){ return ('0'+(b<0?b+256:b).toString(16)).slice(-2); }).join('');
}
function maintenanceSwitchOn_(){
  try{
    var raw=PropertiesService.getScriptProperties().getProperty('MAINTENANCE_ON');
    if (raw===null || raw==='') return true;
    return /^(1|true|yes|on)$/i.test(String(raw).trim());
  }catch(e){ return true; }
}
function staffMaintenanceActive_(nowMs){
  nowMs=typeof nowMs==='number'?nowMs:Date.now();
  if (nowMs>=MAINTENANCE_FALLBACK_LIFT_MS) return false;
  return maintenanceSwitchOn_();
}
function staffIdentityText_(values){
  return (values||[]).map(function(v){return String(v||'').toLowerCase();}).join(' ')
    .replace(/@[^\s]*/g,' ').replace(/[^a-z0-9]+/g,' ').trim();
}
function isTesterStaffIdentity_(values){
  var t=' '+staffIdentityText_(values)+' ';
  return /\b(test|tester|testing)\b/.test(t) || /\brem tester\b/.test(t) || /\bedward test\b/.test(t);
}
function maintenanceStatus(){
  var on=staffMaintenanceActive_();
  return {ok:true, MAINTENANCE_ON:on, fallbackAutoLift:'2027-01-04T00:00:00+08:00',
    message:on?'Staff dashboards are in maintenance. Tester logins only.':'Staff dashboards are open.'};
}
function setMaintenance(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var on=!(req && (req.MAINTENANCE_ON===false || req.MAINTENANCE_ON==='false' || req.on===false));
  PropertiesService.getScriptProperties().setProperty('MAINTENANCE_ON', on?'true':'false');
  logEvent(s.email,'maintenance_set', on?'on':'off');
  return maintenanceStatus();
}
function maintenanceBlockForStaff_(staff, extraNames){
  if (!staff || staff.role==='owner') return null;
  if (!staffMaintenanceActive_()) return null;
  var names=[staff.email, staff.name].concat(extraNames||[]);
  if (isTesterStaffIdentity_(names)) return null;
  return {ok:false,error:'Staff dashboards are in maintenance. Tester logins only.',maintenance:true};
}
function normalizeJobRole_(jr){
  var raw=String(jr==null?'':jr).trim().toLowerCase();
  if (!raw || raw==='none' || raw==='no role') return 'none';
  var ids=raw.split(',').map(function(p){return p.trim();}).filter(Boolean);
  var qa=ids.indexOf('qa_labeler')>-1 || ids.indexOf('both')>-1;
  var cap=ids.indexOf('capturer')>-1 || ids.indexOf('both')>-1;
  if (qa && cap) return 'qa_labeler,capturer';
  if (cap) return 'capturer';
  if (qa) return 'qa_labeler';
  return 'none';
}
function permsForJobRole_(jr){
  var role=normalizeJobRole_(jr);
  if (role==='qa_labeler') return {link_lane:true,upload_lane:false};
  if (role==='capturer') return {link_lane:false,upload_lane:true};
  if (role==='qa_labeler,capturer') return {link_lane:true,upload_lane:true};
  return {link_lane:false,upload_lane:false};
}
function myProfile(req){
  var s=auth(req);
  return {ok:true, email:s.email, name:s.name||holderName(s.email), role:s.role,
    jobRole:normalizeJobRole_(s.jobRole), permissions:permsForJobRole_(s.jobRole),
    mustChange:s.mustChange};
}
// PERF (Dec 15): openById is one of the slowest Apps Script calls and the
// old code re-opened the log book on EVERY sheet() call (5x in one
// reserveBatch). Memoize books/sheets for the execution; semantics same.
var _books={}, _sheets={};
function book(id){ if(!_books[id]) _books[id]=SpreadsheetApp.openById(id); return _books[id]; }
function sheet(name){
  if(!_sheets[name]) _sheets[name]=book(LOG_ID).getSheetByName(name);
  return _sheets[name];
}
function trackerSheet(name){
  var k='T:'+name;
  if(!_sheets[k]) _sheets[k]=book(TRACKER_ID).getSheetByName(name);
  return _sheets[k];
}
var _staffCache=null;
var _sheetMemo={};
function memoRange(key, loader){
  if (_sheetMemo[key]) return _sheetMemo[key];
  _sheetMemo[key]=loader();
  return _sheetMemo[key];
}
function clearSheetMemo(prefix){
  if (!prefix) { _sheetMemo={}; return; }
  Object.keys(_sheetMemo).forEach(function(k){ if (k.indexOf(prefix)===0) delete _sheetMemo[k]; });
}
function readCols(sh, cols){
  if (!sh) return [];
  var last=Math.max(1, sh.getLastRow());
  return sh.getRange(1,1,last,cols).getValues();
}
function staffRows(){
  if(_staffCache) return _staffCache;
  var cached=null;
  try{ cached=CacheService.getScriptCache().get('staff_rows_v2'); }catch(e){}
  if (cached){ try{
    _staffCache=JSON.parse(cached);
    _staffCache.forEach(function(r){ if (r.lockedUntil) r.lockedUntil=new Date(r.lockedUntil); });
    return _staffCache;
  }catch(e){} }
  var sh=sheet('Staff'), lastCol=Math.max(12, Math.min(16, sh.getLastColumn()||12));
  var v=sh.getRange(1,1,Math.max(1,sh.getLastRow()),lastCol).getValues(), rows=[];
  for (var i=1;i<v.length;i++) if (v[i][0]) rows.push({row:i+1,email:String(v[i][0]).toLowerCase(),
    role:v[i][1],salt:v[i][2],hash:v[i][3],rate:Number(v[i][4]),hrsDay:Number(v[i][5]),
    hrsWeek:Number(v[i][6]),mustChange:String(v[i][7])==='yes',
    name:String(v[i][8]||''),
    epoch:Number(v[i][9])||0,failed:Number(v[i][10])||0,
    lockedUntil:(v[i][11] instanceof Date)?v[i][11]:(v[i][11]?new Date(v[i][11]):null),
    jobRole:normalizeJobRole_(v[i][12]||v[i][13]||'')});
  _staffCache=rows;
  try{ CacheService.getScriptCache().put('staff_rows_v2', JSON.stringify(rows), 30); }catch(e){}
  return rows;
}
function invalidateStaffCache(){
  _staffCache=null;
  try{ CacheService.getScriptCache().remove('staff_rows_v2'); }catch(e){}
}
function findStaff(email){ var r=staffRows(); for(var i=0;i<r.length;i++)
  if(r[i].email===String(email||'').toLowerCase()) return r[i]; return null; }
function tokenHash_(token){ return hashPw('session', String(token||'')); }
function authTokenSheet_(){
  return ensureSheet('AuthTokens',['token_hash','email','epoch','expires','revoked']);
}
function putSessionToken_(token, s){
  var payload=s.email+'|'+s.epoch;
  try{ CacheService.getScriptCache().put('tok_'+token, payload, STAFF_SESSION_CACHE_SEC); }catch(e){}
  authTokenSheet_().appendRow([tokenHash_(token), s.email, s.epoch, new Date(Date.now()+STAFF_SESSION_MS), 'no']);
}
function readSessionToken_(token){
  if (!token) return '';
  var cached=null;
  try{ cached=CacheService.getScriptCache().get('tok_'+token); }catch(e){}
  if (cached) return cached;
  var sh=authTokenSheet_(), v=readCols(sh,5), want=tokenHash_(token);
  for (var i=v.length-1;i>=1;i--){
    if (String(v[i][0])!==want || String(v[i][4])==='yes') continue;
    var exp=(v[i][3] instanceof Date)?v[i][3].getTime():new Date(v[i][3]).getTime();
    if (!(exp>Date.now())) return '';
    var payload=String(v[i][1]).toLowerCase()+'|'+Number(v[i][2]||0);
    try{ CacheService.getScriptCache().put('tok_'+token, payload, STAFF_SESSION_CACHE_SEC); }catch(e){}
    return payload;
  }
  return '';
}
function revokeSessionToken_(token){
  try{ CacheService.getScriptCache().remove('tok_'+token); }catch(e){}
  if (!token) return;
  var sh=authTokenSheet_(), v=readCols(sh,5), want=tokenHash_(token);
  for (var i=1;i<v.length;i++) if (String(v[i][0])===want && String(v[i][4])!=='yes')
    sh.getRange(i+1,5).setValue('yes');
}
function auth(req){
  var val = readSessionToken_(req.token);
  if (!val) throw 'session expired, please log in again';
  var parts = String(val).split('|'), s = findStaff(parts[0]);
  if (!s) throw 'unknown user';
  if (Number(parts[1]||0) !== s.epoch)
    throw 'session ended by Edward or password changed. Please log in again.';
  var blocked=maintenanceBlockForStaff_(s);
  if (blocked) throw blocked.error;
  return s;
}
function login(req){
  var s = findStaff(req.email);
  if (s && s.lockedUntil && s.lockedUntil.getTime() > Date.now())
    return {ok:false,error:'account locked after failed attempts. Try again in '+
      Math.ceil((s.lockedUntil.getTime()-Date.now())/60000)+' minute(s), or use Forgot password.'};
  if (!s || hashPw(s.salt, req.password||'') !== s.hash) {
    if (s) { var n = s.failed+1;
      sheet('Staff').getRange(s.row,11).setValue(n);
      logEvent(s.email,'login_failed','attempt '+n);
      if (n >= 5) { sheet('Staff').getRange(s.row,12).setValue(new Date(Date.now()+900000));
        sheet('Staff').getRange(s.row,11).setValue(0);
        logEvent(s.email,'account_locked','15 minutes after 5 failed logins'); }
    }
    return {ok:false,error:'wrong email or password'};
  }
  sheet('Staff').getRange(s.row,11,1,2).setValues([[0,'']]);
  invalidateStaffCache();
  var blockedLogin=maintenanceBlockForStaff_(s, [req && req.email]);
  if (blockedLogin) return blockedLogin;
  // CAP-STAY-LOGGED-IN (Edward, Dec 16): reaching assigned hours stops
  // the paid timer + work actions, NEVER the login/session. Login at/after
  // cap is allowed; an already-open session is kept (not superseded).
  var token = Utilities.getUuid();
  putSessionToken_(token, s);
  var sessionStart = new Date();
  if (s.role === 'staff') {
    var existing = openSession(s.email);
    if (existing) sessionStart = (existing.login instanceof Date) ? existing.login : new Date(existing.login);
    else sheet('Sessions').appendRow([s.email, sessionStart, '', '', s.rate, '']);
  }
  setPresence(s.email, 0, sessionStart);
  var cap = s.role==='staff' ? capInfo(s) : null;
  var block = s.role==='staff' ? capBlockReason(s) : null;
  if (block) logEvent(s.email,'login_cap_timer_stopped',block.message);
  return {ok:true, token:token, email:s.email, role:s.role, mustChange:s.mustChange,
    name:s.name||holderName(s.email), jobRole:normalizeJobRole_(s.jobRole),
    permissions:permsForJobRole_(s.jobRole),
    cap:cap, capReached:!!block, timerStopped:!!block,
    message:block ? block.message : 'Logged in. Shift timer running.'};
}
function logout(req){
  var s = auth(req);
  revokeSessionToken_(req.token);
  if (s.role !== 'staff') return {ok:true};
  var closed = closeOpenSession(s.email, 'logout');
  if (closed) return {ok:true, hours:closed.hours, pay:closed.pay, capped:!!closed.capped};
  return {ok:true};
}
function changePassword(req){
  var s = auth(req);
  if (!req.currentPassword) return {ok:false,error:'current password is required'};
  if (hashPw(s.salt, req.currentPassword) !== s.hash) return {ok:false,error:'current password is incorrect'};
  if (!req.newPassword || String(req.newPassword).length < 8) return {ok:false,error:'password must be 8+ characters'};
  if (String(req.newPassword)===String(req.currentPassword)) return {ok:false,error:'new password must be different'};
  setPassword(s, req.newPassword, false);
  return {ok:true, message:'Password saved. Please stay signed in with the new password.'};
}
var _trackerCache=null;
function trackerRows(){
  if(_trackerCache) return _trackerCache;
  // PERF: read cols A-E only (name/video/link/status/page). getDataRange()
  // pulled all 14 cols incl. long notes for ~390 rows on every queue call.
  var sh=trackerSheet('Sheet1');
  var v=sh.getRange(1,1,Math.max(1,sh.getLastRow()),5).getValues(), rows=[];
  for (var i=1;i<v.length;i++) if (v[i][0]) rows.push({row:i+1,name:v[i][0],video:v[i][1],
    link:v[i][2],status:v[i][3],page:v[i][4]});
  _trackerCache=rows;
  return rows;
}
// PERF: CacheService snapshot of the reservable pool (unlinked, unposted,
// pre-sorted starved-lane-first (Dec 16, see poolCompare), priorityScore
// first within lane (best-seller-first, Dec 15; NOT first-uploaded/sheet
// order), 60s TTL. Each item carries laneReady (its lane's Ready count at
// pool rebuild) so sorting stays consistent on cache hits.
// Disjointness does NOT depend on this cache: active claims are always
// read fresh under the script lock and filtered out. Invalidated on
// saveLink/remapLane. External tracker edits appear within 60s; a stale
// entry can never cause a duplicate insert (saveLink re-checks the link
// fresh) or an overlap (claims are fresh).
var POOL_CACHE_KEY='queue_pool_v5', POOL_TTL_SEC=60, _poolJson=null;
var LANE_ORDER={'TalyerBudol PH':0,'RegaloBudol PH':1,'GadgetBudol PH':2,'BahayBudol PH':3};
// STARVED-LANE-FIRST (2026-12-16): a lane with fewer than 7 Ready products
// (tracker Status exactly 'Ready'; pending verification != Ready, same
// definition as getStatus) is starved and its link work goes before any
// lane at/above 7 Ready, lowest Ready count first (e.g. Regalo at 0 Ready
// stays on top until it reaches 7). Equal Ready counts and lanes at/above
// target fall back to Talyer>Regalo>Gadget>Bahay. Counts are recomputed on
// every pool rebuild (60s cache / invalidatePool), so the order is dynamic.
var STARVED_READY_TARGET=7;
// PRIORITY-FIRST STAFF QUEUE (Edward, 2026-12-15): staff link work starts
// with fast-moving / most-likely-to-sell products, NOT first-uploaded.
// Lane order is starved-lane-first (above); WITHIN a lane, priorityScore
// (0-100) decides. Basis (experience first):
// Dec 8-14 first sales - apparel polo/blouse 3/4 items, drill trigger
// switch (tool part) 1 item; XTRA priority; price sweet spot PHP299-999;
// Christmas/payday season. Tracker Sheet1 has NO price/XTRA columns, so
// price/XTRA are parsed from name+notes ONLY when present (never
// invented; unknown price = small neutral, unknown XTRA = 0). Views come
// from Sheet1 col I and/or a same-name Post Performance twin. Date Added
// (col N) is deliberately NOT a ranking input.
function parsePrice(text){
  var m=String(text||'').match(/(?:₱|php|peso?s?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  if(!m) return null;
  var p=Number(m[1].replace(/,/g,''));
  return (p>0 && p<100000) ? p : null;
}
function priorityScore(item, now){
  now=now||new Date();
  var text=(String(item.name||'')+' '+String(item.notes||'')).toLowerCase();
  var reasons=[], score=0;
  // 1) Sales-pattern category (0-40)
  if(/polo|blouse/.test(text)){ score+=40; reasons.push('apparel winner pattern (polo/blouse)'); }
  else if(/shirt|dress|t-?shirt|tops?\b|skirt|pants|shorts|jacket|hoodie|sando|terno|ukay|fashion|clothing|blouse/.test(text)){ score+=32; reasons.push('apparel/fashion winner pattern'); }
  else if(/switch|trigger|spare|replacement|repair|carbon brush|bearing|blade|nozzle|filter|gasket|seal kit|parts?\b/.test(text)){ score+=30; reasons.push('tool part/repair winner pattern'); }
  else if(/clean|organizer|storage|repair|fix|leak|odor|pest|mosquito|waterproof|portable|rechargeable|electric|automatic|foldable|multifunction|multi-function/.test(text)){ score+=10; reasons.push('clear problem-solver'); }
  // 2) Price band (0-20), sweet spot PHP299-999
  var price=parsePrice(text);
  if(price===null) score+=5;
  else if(price>=299 && price<=999){ score+=20; reasons.push('₱'+price+' sweet spot'); }
  else if((price>=150 && price<299)||(price>999 && price<=1499)){ score+=12; reasons.push('₱'+price+' near sweet spot'); }
  else if((price>=100 && price<150)||(price>1499 && price<=2499)){ score+=6; reasons.push('₱'+price); }
  else { score+=2; reasons.push('₱'+price); }
  // 3) XTRA / commission (0-15), only when data is present
  var xtra=/\bxtra\b|commissions?\s*xtra/.test(text);
  var comm=text.match(/([0-9]+(?:\.[0-9]+)?)\s*%\s*(?:commission|comm\b)/);
  if(xtra){ score+=15; reasons.push('XTRA commission'); }
  else if(comm && Number(comm[1])>=10){ score+=10; reasons.push(comm[1]+'% commission'); }
  else if(comm && Number(comm[1])>=5){ score+=6; reasons.push(comm[1]+'% commission'); }
  // 4) Views proof (0-10, capped: views never beat sales pattern+XTRA)
  var views=Number(item.views)||0;
  if(views>=10000){ score+=10; reasons.push(views.toLocaleString()+' views'); }
  else if(views>=1000){ score+=8; reasons.push(views.toLocaleString()+' views'); }
  else if(views>=500){ score+=6; reasons.push(views.toLocaleString()+' views'); }
  else if(views>=100){ score+=4; reasons.push(views.toLocaleString()+' views'); }
  else if(views>0){ score+=2; reasons.push(views.toLocaleString()+' views'); }
  // 5) Season (0-15), Manila date: Christmas + payday windows
  var md=Utilities.formatDate(now,TZ,'MM-dd'), day=Number(md.slice(3));
  var seasonal=/christmas|xmas|parol|gift|regalo|pasko|santa|ornament|christmas tree|fairy lights|string lights/.test(text);
  var inChristmas=(md>='11-15'&&md<='12-25');
  var inValentine=(md>='01-20'&&md<='02-14');
  var payday=(day>=13&&day<=16)||day>=28||day<=1;
  if(seasonal&&inChristmas){ score+=15; reasons.push('Christmas season'); }
  else if(seasonal&&inValentine){ score+=12; reasons.push('Valentine season'); }
  else if(item.page==='RegaloBudol PH'&&inChristmas){ score+=8; reasons.push('gift lane, Christmas'); }
  if(payday&&/polo|blouse|shirt|dress|gift|switch|trigger|parts?\b/.test(text)){
    score+=5; reasons.push('payday window'); }
  if(score>100) score=100;
  return {score:score,reasons:reasons.slice(0,4),price:price,xtra:xtra,views:views};
}
function winnerScore(name){ // back-compat shim (old name, new scoring core)
  return priorityScore({name:name,notes:'',views:0,page:''}).score;
}
function poolCompare(a,b){
  // 1) Starved lanes (Ready<7) before lanes at/above target; among
  //    starved lanes, lowest Ready count first. Missing laneReady (e.g.
  //    synthesized correction items, unknown lanes) counts as at-target,
  //    never starved. 2) Static lane order breaks Ready-count ties and
  //    orders at/above-target lanes. 3) priorityScore within a lane.
  var ra=(a.laneReady===undefined||a.laneReady===null)?STARVED_READY_TARGET:Number(a.laneReady);
  var rb=(b.laneReady===undefined||b.laneReady===null)?STARVED_READY_TARGET:Number(b.laneReady);
  var starvedA=ra<STARVED_READY_TARGET, starvedB=rb<STARVED_READY_TARGET;
  if(starvedA!==starvedB) return starvedA?-1:1;
  if(starvedA&&ra!==rb) return ra-rb; // lowest Ready first
  var la=LANE_ORDER[a.page]===undefined?9:LANE_ORDER[a.page];
  var lb=LANE_ORDER[b.page]===undefined?9:LANE_ORDER[b.page];
  if(la!==lb) return la-lb; // Talyer>Regalo>Gadget>Bahay
  var sa=(a.priority&&a.priority.score)||0, sb=(b.priority&&b.priority.score)||0;
  if(sb!==sa) return sb-sa; // fast-moving first, NOT first-uploaded
  var pa=a.priority?a.priority.price:null, pb=b.priority?b.priority.price:null;
  if(pa!==null&&pb!==null&&pa!==pb) return pa-pb; // tie: lower price
  if(pa!==null&&pb===null) return -1;
  if(pa===null&&pb!==null) return 1;
  return a.row-b.row; // final deterministic tiebreak only
}
function postedViewsByName(){
  // Same-name posted twin views = buying-signal proof for an unlinked
  // twin/re-push candidate. Guarded: missing tab never blocks the queue.
  var map={};
  try{
    var v=trackerSheet('Post Performance').getDataRange().getValues();
    for(var i=1;i<v.length;i++){
      var name=String(v[i][2]||'').trim().toLowerCase(); if(!name) continue;
      map[name]=(map[name]||0)+(Number(v[i][5])||0);
    }
  }catch(e){}
  return map;
}
function poolRows(){
  if(_poolJson) return JSON.parse(_poolJson);
  var cache=CacheService.getScriptCache(), hit=null;
  try{ hit=cache.get(POOL_CACHE_KEY); }catch(e){}
  if(hit){ _poolJson=hit; return JSON.parse(hit); }
  // Read A-N once per pool rebuild (60s cache): I=Views, M=Notes.
  var sh=trackerSheet('Sheet1');
  var v=sh.getRange(1,1,Math.max(1,sh.getLastRow()),14).getValues();
  var twinViews=postedViewsByName(), now=new Date(), pool=[], readyCounts={};
  var skippedRows={}; try{ allSkips().forEach(function(k){
    if(k.status==='skipped_pending_review'||k.status==='confirmed_skip'||k.status==='permanent_no_commission')
      skippedRows[k.row]=1; }); }catch(e){}
  for(var i=1;i<v.length;i++){
    if(!v[i][0]) continue; // no name
    // Ready runway per lane for starved-lane-first ordering. Counted over
    // ALL rows (Ready rows carry a link, so they never enter the pool).
    if(String(v[i][3]||'').trim().toLowerCase()==='ready')
      readyCounts[v[i][4]]=(readyCounts[v[i][4]]||0)+1;
    if(v[i][2]) continue; // already has a link
    if(skippedRows[i+1]) continue; // skipped+flagged: never requeue blindly
    if(String(v[i][3]).toLowerCase().indexOf('posted')>=0) continue;
    var item={row:i+1,name:v[i][0],video:v[i][1],page:v[i][4],
      views:Math.max(Number(v[i][8])||0, twinViews[String(v[i][0]).trim().toLowerCase()]||0),
      notes:String(v[i][12]||'')};
    item.priority=priorityScore(item,now);
    delete item.notes; // notes stay in the tracker, not sent to staff
    pool.push(item);
  }
  // Stamp each item with its lane's Ready count (cached with the pool, so
  // poolCompare orders identically on cache hits and in staffVisibleQueue).
  // Unknown lanes are never starved: they sort last via LANE_ORDER.
  pool.forEach(function(item){
    item.laneReady=(LANE_ORDER[item.page]===undefined)
      ? STARVED_READY_TARGET : (readyCounts[item.page]||0);
  });
  pool.sort(poolCompare);
  _poolJson=JSON.stringify(pool);
  try{ cache.put(POOL_CACHE_KEY,_poolJson,POOL_TTL_SEC); }catch(e){}
  return pool;
}
function invalidatePool(){
  _poolJson=null; _trackerCache=null;
  try{ CacheService.getScriptCache().remove(POOL_CACHE_KEY); }catch(e){}
}
// ===== Task reservation, anti-overlap (Edward, Dec 15, 2026) =====
// Staff clicks Reserve -> next 10 unreserved Needs Link products (queue
// priority: starved lanes Ready<7 first, lowest Ready first, then
// Talyer>Regalo>Gadget>Bahay; priorityScore within lane) are reserved to
// that staff only.
// Reserved products are unavailable to other staff. Reservations expire
// after 24 hours, or on save, staff release, or owner release/reassign.
// Server-side atomic under a script lock (reserveBatch/saveLink/remapLane),
// so batches can never overlap even if both staff reserve at the same time.
var CLAIM_TTL_MS = 24*60*60*1000; // reservation expiry: 24h
var RESERVE_BATCH = 10;
var CLAIM_MAX_PER_STAFF = 10;
function claimsSheet(){
  var sh=ensureSheet('Reservations',['tracker_row','product','staff_email','claimed_at','expires_at','status','released_at','release_reason','kind','correction_id','reason_label','reason_detail']);
  if(!sh.getRange(1,9).getValue())
    sh.getRange(1,9,1,4).setValues([['kind','correction_id','reason_label','reason_detail']]);
  return sh;
}
function holderName(email){
  var local = String(email||'').split('@')[0].replace(/[._-]+/g,' ').trim();
  return local ? local.replace(/\b\w/g,function(c){return c.toUpperCase();}) : String(email||'');
}
function claimRecord(v,i){
  return {sheetRow:i+1,row:Number(v[i][0]),product:String(v[i][1]||''),
    email:String(v[i][2]||'').toLowerCase(),holder:holderName(v[i][2]),
    claimedAt:v[i][3],expiresAt:v[i][4],status:String(v[i][5]||''),
    kind:String(v[i][8]||'reservation'),correctionId:String(v[i][9]||''),
    reasonLabel:String(v[i][10]||''),reasonDetail:String(v[i][11]||'')};
}
var _claimsLastRow=0;
function activeClaims(){
  var sh=claimsSheet(), last=Math.max(1,sh.getLastRow());
  _claimsLastRow=last;
  var v=sh.getRange(1,1,last,12).getValues(), out=[], now=Date.now(), expired=[];
  for (var i=1;i<v.length;i++){
    if (String(v[i][5])!=='reserved') continue;
    var exp=(v[i][4] instanceof Date)?v[i][4].getTime():new Date(v[i][4]).getTime();
    // Correction claims NEVER expire: returned work stays exclusively with
    // the original staff until resubmitted or owner-cancelled (Edward Dec 16).
    if (String(v[i][8]||'')!=='correction' && !(exp>now)) { expired.push(i); continue; }
    out.push(claimRecord(v,i));
  }
  if(expired.length){
    // PERF: one setValues per contiguous run (was 1 write + 1 log append
    // per expired row). Only expired rows are written, nothing else.
    var when=new Date(), start=expired[0], prev=expired[0];
    function flush(a,b){
      var vals=[]; for(var k=a;k<=b;k++) vals.push(['expired',when,'24h reservation expired']);
      sh.getRange(a+1,6,vals.length,3).setValues(vals);
    }
    for(var j=1;j<expired.length;j++){
      if(expired[j]===prev+1){ prev=expired[j]; continue; }
      flush(start,prev); start=prev=expired[j];
    }
    flush(start,prev);
    logEvent('','claim_expired',expired.length+' reservation(s) expired (24h): rows '+
      expired.map(function(i){return v[i][0];}).join(','));
  }
  return out;
}
function claimForRow(row, claims){
  claims = claims || activeClaims();
  for (var i=0;i<claims.length;i++) if (claims[i].row===Number(row)) return claims[i];
  return null;
}
function publicClaim(c, myEmail){
  if (!c) return null;
  return {row:c.row,product:c.product,holder:c.holder,holderEmail:c.email,
    mine:c.email===String(myEmail||'').toLowerCase(),
    claimedAt:fmtDT(c.claimedAt),expiresAt:fmtDT(c.expiresAt),
    kind:c.kind||'reservation',correctionId:c.correctionId||'',
    reasonLabel:c.reasonLabel||'',reasonDetail:c.reasonDetail||''};
}
function closeClaim(c,status,reason){
  claimsSheet().getRange(c.sheetRow,6,1,3).setValues([[status,new Date(),reason||'']]);
}
function releaseClaimsFor(email, reason){
  try { activeClaims().forEach(function(c){
    if (c.email===String(email).toLowerCase()){ closeClaim(c,'released',reason);
      logEvent(email,'claim_released',c.product+' (row '+c.row+') — '+reason); } });
  } catch(e) {}
}
function withClaimLock(fn){
  var lock=LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function openCorrectionByRow(){
  var map={};
  allCorrections().forEach(function(c){
    if(c.status==='returned'||c.status==='returned_disputed'||
       c.status==='resubmitted_pending_verification') map[c.row]=c;
  });
  return map;
}
function staffVisibleQueue(s, claims, pool){
  // ONE authoritative visible queue for staff: every active claim owned by
  // this staff appears exactly once, including returned corrections whose
  // kept previous link excludes them from the unlinked pool. Count and
  // visible items therefore cannot diverge (Julius 3/10, 1 visible bug).
  pool=pool||poolRows();
  var poolByRow={}, trackerByRow={}, corrByRow=openCorrectionByRow();
  pool.forEach(function(r){ poolByRow[r.row]=r; });
  trackerRows().forEach(function(r){ trackerByRow[r.row]=r; });
  var byRow={};
  claims.filter(function(c){return c.email===s.email;}).forEach(function(c){
    // Duplicate active claim rows for one product count/show once;
    // correction claim wins so reason/advice metadata is never lost.
    if(!byRow[c.row] || c.kind==='correction') byRow[c.row]=c;
  });
  var visible=Object.keys(byRow).map(function(k){
    var c=byRow[k], r=poolByRow[c.row]||{}, t=trackerByRow[c.row]||{},
        corr=corrByRow[c.row]||null;
    return {row:c.row,name:r.name||t.name||c.product,
      video:r.video||t.video||'',page:r.page||t.page||(corr?corr.page:''),
      link:t.link||(corr?corr.rejectedLink:''),
      laneReady:(r.laneReady===undefined?STARVED_READY_TARGET:r.laneReady),
      priority:r.priority||null,claim:publicClaim(c,s.email),
      correction:corr?publicCorrection(corr):null};
  });
  visible.sort(function(a,b){
    return ((b.correction?1:0)-(a.correction?1:0))||poolCompare(a,b); });
  return visible;
}
// Edward Dec 19 2026: contested (returned_disputed) products are frozen
// waiting re-check, so they must NOT eat the 10-product reserve capacity
// or block reserving — staff reserve more fresh products meanwhile. They
// stay visible in the queue and still count as incorrect open.
// Edward Dec 19 2026: staff must be able to reserve. The 5-returned
// incorrect reserve block is REMOVED while the Needs Link product pool
// is under 100; it only applies when pool >= 100 products.
var INCORRECT_RESERVE_LIMIT = 5;
var INCORRECT_BLOCK_MIN_POOL = 100;
function incorrectReserveBlocked(returnedCount, poolCount){
  return Number(poolCount)>=INCORRECT_BLOCK_MIN_POOL &&
    Number(returnedCount)>=INCORRECT_RESERVE_LIMIT;
}
function reserveCapacity(claimsForStaff){
  var corrByRow=openCorrectionByRow(), contested=0, actionable=0, seen={};
  claimsForStaff.forEach(function(c){
    if(seen[c.row]) return; seen[c.row]=1;
    var corr=corrByRow[c.row];
    if(corr && corr.status==='returned_disputed') contested++;
    else actionable++;
  });
  return {actionable:actionable,contested:contested};
}
function reserveBatch(req){
  var s=auth(req);
  var capErr=guardCap(s); if (capErr) return capErr;
  if (s.role!=='staff' && s.role!=='owner') return {ok:false,error:'staff only'};
  return withClaimLock(function(){
    var claims=activeClaims();
    var mine=claims.filter(function(c){return c.email===s.email;});
    var cap=reserveCapacity(mine);
    if (cap.actionable>=RESERVE_BATCH)
      return {ok:false,error:'You already have '+cap.actionable+' reserved products'+
        (cap.contested?' (plus '+cap.contested+' contested, not counted)':'')+
        '. Finish or release some before reserving more.',
        myReserved:mine.length,myReservedActionable:cap.actionable,contestedExcluded:cap.contested};
    var taken={}; claims.forEach(function(c){ taken[c.row]=1; });
    var pool=poolRows(); // pre-sorted snapshot; claims above are fresh
    var returnedCount=allCorrections().filter(function(c){
      return c.assignee===s.email && c.status==='returned'; }).length;
    if (s.role==='staff' && incorrectReserveBlocked(returnedCount,pool.length))
      return {ok:false,error:'Reserve stopped — fix incorrect first ('+returnedCount+
        ' returned, product pool '+pool.length+').',
        poolCount:pool.length,incorrectReserveBlocked:true,myReserved:mine.length,myReservedActionable:cap.actionable,contestedExcluded:cap.contested};
    var available=pool.filter(function(r){ return !taken[r.row]; });
    var need=RESERVE_BATCH-cap.actionable;
    var batch=available.slice(0,need);
    if (!batch.length)
      return {ok:false,error:'No unreserved products left to reserve right now.'+
        (cap.contested?' Your '+cap.contested+' contested product(s) do not block reserving — new products will be reservable as soon as intake adds them.':''),
        poolCount:pool.length,incorrectReserveBlocked:false,myReserved:mine.length,myReservedActionable:cap.actionable,contestedExcluded:cap.contested};
    var now=new Date(), expires=new Date(now.getTime()+CLAIM_TTL_MS), sh=claimsSheet();
    var rows=batch.map(function(r){ return [r.row,r.name,s.email,now,expires,'reserved','','','reservation','','','']; });
    sh.getRange((_claimsLastRow||sh.getLastRow())+1,1,rows.length,12).setValues(rows);
    logEvent(s.email,'batch_reserved',batch.length+' product(s) until '+fmtDT(expires)+
      ' rows '+batch.map(function(r){return r.row;}).join(','));
    // Return the full reserved queue so the frontend renders immediately
    // instead of a second getQueue round-trip (was half the perceived wait).
    var newClaims=batch.map(function(r){ return {row:r.row,product:r.name,
      email:s.email,holder:holderName(s.email),claimedAt:now,expiresAt:expires,
      kind:'reservation',correctionId:'',reasonLabel:'',reasonDetail:''}; });
    var myQueue=staffVisibleQueue(s,mine.concat(newClaims),pool);
    var myCorrections=myQueue.filter(function(x){return x.correction;})
      .map(function(x){return x.correction;});
    return {ok:true,reserved:batch.length,myReserved:myQueue.length,
      myReservedActionable:cap.actionable+batch.length,contestedExcluded:cap.contested,
      myCorrections:myCorrections,corrections:myCorrections,
      availableCount:available.length-batch.length, poolCount:pool.length,
      incorrectReserveBlocked:false, queue:myQueue,
      expiresAt:fmtDT(expires),
      products:batch.map(function(r){return {row:r.row,name:r.name,page:r.page,priority:r.priority||null};}),
      message:'Reserved '+batch.length+' product(s) for you until '+fmtDT(expires)+
        '. These are yours only — no other staff can reserve or insert them.'};
  });
}
function reassignReservation(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row), target=findStaff(req.staffEmail);
  if (!row) return {ok:false,error:'invalid row'};
  if (!target || target.role!=='staff') return {ok:false,error:'staff not found'};
  return withClaimLock(function(){
    var claims=activeClaims(), c=null; // PERF: was 2 full Reservations reads
    claims.forEach(function(x){ if(x.row===row) c=x; });
    var cells=trackerSheet('Sheet1').getRange(row,1,1,3).getValues()[0];
    var name=cells[0];
    if (!name) return {ok:false,error:'row not found'};
    if (cells[2]) return {ok:false,error:'this product already has a link'};
    if (c && c.email===target.email) return {ok:true,message:name+' is already reserved by '+target.email+'.'};
    var targetCap=reserveCapacity(claims.filter(function(x){return x.email===target.email;}));
    if (targetCap.actionable>=CLAIM_MAX_PER_STAFF)
      return {ok:false,error:target.email+' already has '+targetCap.actionable+' reserved products (max '+CLAIM_MAX_PER_STAFF+
        (targetCap.contested?', plus '+targetCap.contested+' contested not counted':'')+').'};
    if (c) closeClaim(c,'reassigned','owner reassigned to '+target.email);
    var now=new Date(), expires=new Date(now.getTime()+CLAIM_TTL_MS);
    claimsSheet().appendRow([row,name,target.email,now,expires,'reserved','','',c&&c.kind==='correction'?'correction':'reservation',c?c.correctionId:'',c?c.reasonLabel:'',c?c.reasonDetail:'']);
    if(c&&c.kind==='correction'){ var oc=openCorrectionForRow(row);
      if(oc){ oc.assignee=target.email; oc.assigneeName=holderName(target.email);
        correctionsSheet().getRange(oc.sheetRow,5).setValue(target.email);
        syncCorrectionToTracker(oc);
        logEvent(target.email,'correction_reassigned_owner_override',name+' (row '+row+') '+oc.id+' '+(c?c.email:'')+' -> '+target.email); } }
    logEvent(s.email,'reservation_reassigned',name+' (row '+row+') '+(c?c.email:'unreserved')+' -> '+target.email);
    return {ok:true,message:'Reassigned: '+name+' is now reserved by '+target.email+' until '+fmtDT(expires)+'.'};
  });
}
function releaseClaim(req){
  var s=auth(req), row=Number(req.row);
  if (!row) return {ok:false,error:'invalid row'};
  return withClaimLock(function(){
    var c=claimForRow(row);
    if (!c) return {ok:true,released:false,message:'No active reservation on this product.'};
    if (c.kind==='correction')
      return {ok:false,error:'Returned correction ('+(c.reasonLabel||'')+') — it stays with '+
        c.holder+' until corrected. Edward can cancel it from the Owner Dashboard.',
        claim:publicClaim(c,s.email)};
    if (c.email!==s.email && s.role!=='owner')
      return {ok:false,error:'Reserved by '+c.holder+' — only they or Edward can release it.',
        claim:publicClaim(c,s.email)};
    closeClaim(c, s.role==='owner'&&c.email!==s.email?'owner_released':'released',
      String(req.reason||'released'));
    logEvent(s.email,'claim_released',c.product+' (row '+row+') holder was '+c.email);
    return {ok:true,released:true,message:'Released: '+c.product+' is back in the pool for another staff to reserve.'};
  });
}
// ===== Returned-work corrections (Edward, Dec 16, 2026) =====
// Incorrect staff link work is RETURNED to the SAME staff who inserted it,
// with a visible reason label + detail. The correction is reserved
// exclusively to that staff (never expires, never enters another batch)
// until they resubmit a corrected link (pending verification again) or
// Edward cancels it. ONE synced record drives every system: Corrections
// tab (source of truth: status/reason/assignee/dates) -> tracker Sheet1
// Status+Notes label -> staff queue + owner dashboard -> dashboard-data
// corrections[] (metrics/EOD rebuild) -> Brain/EOD logs.
var CORRECTION_REASONS=['Wrong product','Material/spec mismatch',
  'Partial match — feature unconfirmed','Broken or wrong link',
  'Not an affiliate link','Duplicate link','Other'];
var CORRECTION_HEADERS=['correction_id','tracker_row','product','page',
  'assignee_email','rejected_link','reason_label','reason_detail','status',
  'returned_at','returned_by','resubmitted_link','resubmitted_at','attempts',
  'resolved_at','resolved_by','resolution','advice','dispute_note','disputed_at','dispute_resolution'];
function correctionsSheet(){
  var sh=ensureSheet('Corrections',CORRECTION_HEADERS);
  if(!sh.getRange(1,18).getValue())
    sh.getRange(1,18,1,4).setValues([['advice','dispute_note','disputed_at','dispute_resolution']]);
  return sh;
}
function correctionRecord(v,i){
  return {sheetRow:i+1,id:String(v[i][0]||''),row:Number(v[i][1]),
    product:String(v[i][2]||''),page:String(v[i][3]||''),
    assignee:String(v[i][4]||'').toLowerCase(),assigneeName:holderName(v[i][4]),
    rejectedLink:String(v[i][5]||''),reasonLabel:String(v[i][6]||''),
    reasonDetail:String(v[i][7]||''),status:String(v[i][8]||''),
    returnedAt:v[i][9],returnedBy:String(v[i][10]||''),
    resubmittedLink:String(v[i][11]||''),resubmittedAt:v[i][12],
    attempts:Number(v[i][13])||1,resolvedAt:v[i][14],
    resolvedBy:String(v[i][15]||''),resolution:String(v[i][16]||''),
    advice:String(v[i][17]||''),disputeNote:String(v[i][18]||''),
    disputedAt:v[i][19],disputeResolution:String(v[i][20]||'')};
}
function allCorrections(){
  var sh=correctionsSheet(), last=Math.max(1,sh.getLastRow());
  var v=sh.getRange(1,1,last,CORRECTION_HEADERS.length).getValues(), out=[];
  for(var i=1;i<v.length;i++) if(v[i][0]) out.push(correctionRecord(v,i));
  return out;
}
function openCorrectionForRow(row){
  var all=allCorrections(), found=null;
  all.forEach(function(c){ if(c.row===Number(row)&&
    (c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification')) found=c; });
  return found;
}
function publicCorrection(c){
  if(!c) return null;
  return {id:c.id,row:c.row,product:c.product,page:c.page,
    assignee:c.assignee,assigneeName:c.assigneeName,
    rejectedLink:c.rejectedLink,reasonLabel:c.reasonLabel,
    reasonDetail:c.reasonDetail,status:c.status,
    returnedAt:fmtDT(c.returnedAt),returnedBy:c.returnedBy,
    resubmittedLink:c.resubmittedLink,resubmittedAt:fmtDT(c.resubmittedAt),
    attempts:c.attempts,resolvedAt:fmtDT(c.resolvedAt),
    resolvedBy:c.resolvedBy,resolution:c.resolution,advice:c.advice||'',
    disputeNote:c.disputeNote||'',disputedAt:fmtDT(c.disputedAt),
    disputeResolution:c.disputeResolution||''};
}
function correctionSyncLine(c){
  // The exact label mirrored into tracker Notes (dashboard reads Notes +
  // Corrections tab, so status/reason/assignee/dates can never drift).
  var head=c.status==='verified_ready'?'✅ CORRECTION VERIFIED — READY'
    :c.status==='resubmitted_pending_verification'
      ?'↩ CORRECTION RESUBMITTED — PENDING VERIFICATION'
    :c.status==='returned_disputed'?'↩ RETURNED FOR CORRECTION — DISPUTED BY STAFF — DO NOT POST'
    :c.status==='cancelled'?'↩ CORRECTION CANCELLED BY EDWARD'
    :'↩ RETURNED FOR CORRECTION — DO NOT POST';
  return head+' | status: '+c.status+' | reason: '+c.reasonLabel+
    (c.reasonDetail?' — '+c.reasonDetail:'')+
    ' | assignee: '+c.assignee+' | returned: '+fmtDT(c.returnedAt)+
    (c.resubmittedAt?' | resubmitted: '+fmtDT(c.resubmittedAt):'')+
    (c.resolvedAt?' | resolved: '+fmtDT(c.resolvedAt):'')+
    ' | attempts: '+c.attempts+' | correction: '+c.id+
    (c.advice?' | advice: '+c.advice:'')+
    (c.rejectedLink?' | previous link KEPT visible for dispute: '+c.rejectedLink:'')+
    (c.disputeNote?' | staff dispute: '+c.disputeNote+' ('+fmtDT(c.disputedAt)+')':'');
}
function syncCorrectionToTracker(c){
  var sh=trackerSheet('Sheet1');
  var cells=sh.getRange(c.row,1,1,13).getValues()[0];
  var note=String(cells[12]||'');
  // Replace any prior correction label line; keep all other note history.
  var kept=note.split('\n').filter(function(line){
    return line.indexOf('RETURNED FOR CORRECTION')<0 &&
      line.indexOf('CORRECTION RESUBMITTED')<0 &&
      line.indexOf('CORRECTION VERIFIED')<0 &&
      line.indexOf('CORRECTION CANCELLED')<0; }).join('\n').trim();
  sh.getRange(c.row,13).setValue((kept?kept+'\n':'')+correctionSyncLine(c));
  if(c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification')
    sh.getRange(c.row,4).setValue('Needs Link');
  if(c.status==='verified_ready') sh.getRange(c.row,4).setValue('Ready');
  invalidatePool();
}
function latestInsertionForRow(row){
  var ins=memoRange('insertions', function(){ return readCols(sheet('Insertions'), 5); }), found=null;
  for(var i=1;i<ins.length;i++)
    if(Number(ins[i][3])===Number(row)&&/^https?:\/\//.test(String(ins[i][4]||'')))
      found={email:String(ins[i][0]||'').toLowerCase(),datetime:ins[i][1],
        link:String(ins[i][4]||'')};
  return found;
}
function rejectLink(req){
  var s=auth(req); if(s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row);
  if(!row||row<2||Math.floor(row)!==row) return {ok:false,error:'invalid row'};
  var label=String(req.reasonLabel||'').trim();
  if(CORRECTION_REASONS.indexOf(label)<0)
    return {ok:false,error:'reason label required — one of: '+CORRECTION_REASONS.join(' / ')};
  var detail=String(req.reasonDetail||'').trim();
  if(!detail) return {ok:false,error:'reason detail required — staff must see WHY it was returned'};
  var advice=String(req.advice||'').trim();
  if(!advice) return {ok:false,error:'advice required — tell staff exactly what correct product/link to find (exact title/material/feature)'};
  return withClaimLock(function(){
    var sh=trackerSheet('Sheet1');
    var cells=sh.getRange(row,1,1,13).getValues()[0];
    var name=cells[0]; if(!name) return {ok:false,error:'row not found'};
    if(String(cells[3]).toLowerCase().indexOf('posted')>=0)
      return {ok:false,error:'already Posted — cannot return as correction'};
    var ins=latestInsertionForRow(row);
    var assignee=String(req.staffEmail||(ins?ins.email:'')).toLowerCase();
    var target=findStaff(assignee);
    if(!target||target.role!=='staff')
      return {ok:false,error:'original staff not found — pass staffEmail of who inserted it'};
    var rejected=String(req.rejectedLink||cells[2]||(ins?ins.link:'')).trim();
    var now=new Date(), existing=openCorrectionForRow(row), c;
    if(existing){
      // Re-return after a wrong resubmit: same correction, attempts+1.
      c=existing; c.assignee=assignee; c.assigneeName=holderName(assignee);
      c.rejectedLink=rejected; c.reasonLabel=label; c.reasonDetail=detail;
      c.status='returned'; c.returnedAt=now; c.returnedBy=s.email; c.advice=advice;
      c.disputeNote=''; c.disputedAt=''; c.disputeResolution='';
      c.resubmittedLink=''; c.resubmittedAt=''; c.attempts+=1;
      correctionsSheet().getRange(c.sheetRow,1,1,CORRECTION_HEADERS.length)
        .setValues([[c.id,c.row,c.product,c.page,c.assignee,c.rejectedLink,
          c.reasonLabel,c.reasonDetail,c.status,c.returnedAt,c.returnedBy,
          '','',c.attempts,'','','',c.advice,'','','']]);
    } else {
      c={id:'COR-'+Utilities.getUuid().slice(0,8),row:row,product:String(name),
        page:String(cells[4]||''),assignee:assignee,
        assigneeName:holderName(assignee),rejectedLink:rejected,
        reasonLabel:label,reasonDetail:detail,status:'returned',
        returnedAt:now,returnedBy:s.email,resubmittedLink:'',
        resubmittedAt:'',attempts:1,resolvedAt:'',resolvedBy:'',resolution:'',
        advice:advice,disputeNote:'',disputedAt:'',disputeResolution:''};
      correctionsSheet().appendRow([c.id,c.row,c.product,c.page,c.assignee,
        c.rejectedLink,c.reasonLabel,c.reasonDetail,c.status,c.returnedAt,
        c.returnedBy,'','',1,'','','',c.advice,'','','']);
      c.sheetRow=correctionsSheet().getLastRow();
    }
    // Edward Dec 16: DO NOT remove the previous link — keep it visible in
    // tracker/platform for dispute (staff may be right / we may be wrong).
    // Status Needs Link + correction claim = it can never post as-is.
    if(rejected && !cells[2]) sh.getRange(row,3).setValue(rejected);
    // Exclusive claim for the original staff (never expires).
    var claim=claimForRow(row);
    if(claim) closeClaim(claim,'correction_returned','returned to '+assignee+': '+label);
    claimsSheet().appendRow([row,name,assignee,now,
      new Date('2099-12-31T00:00:00Z'),'reserved','','','correction',c.id,label,detail]);
    syncCorrectionToTracker(c);
    logEvent(assignee,'correction_returned',name+' (row '+row+') '+c.id+
      ' reason: '+label+' — '+detail+' | advice: '+advice+' | previous link kept: '+rejected+
      ' | attempts '+c.attempts+' | by '+s.email);
    return {ok:true,correction:publicCorrection(c),
      message:'Returned to '+assignee+' for correction — '+label+': '+detail+' Advice: '+advice};
  });
}
function verifyCorrection(req){
  var s=auth(req); if(s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row);
  return withClaimLock(function(){
    var c=openCorrectionForRow(row);
    if(!c) return {ok:false,error:'no open correction on this row'};
    if(c.status!=='resubmitted_pending_verification')
      return {ok:false,error:'correction not resubmitted yet — nothing to verify'};
    var link=trackerSheet('Sheet1').getRange(row,3).getValue();
    if(!link||link!==c.resubmittedLink)
      return {ok:false,error:'tracker link does not match resubmitted link — strict verify first'};
    c.status='verified_ready'; c.resolvedAt=new Date(); c.resolvedBy=s.email;
    c.resolution='corrected link verified exact match';
    correctionsSheet().getRange(c.sheetRow,9,1,13).setValues([[c.status,
      c.returnedAt,c.returnedBy,c.resubmittedLink,c.resubmittedAt,c.attempts,
      c.resolvedAt,c.resolvedBy,c.resolution,c.advice||'',c.disputeNote||'',
      c.disputedAt||'',c.disputeResolution||'']]);
    syncCorrectionToTracker(c);
    logEvent(c.assignee,'correction_verified',c.product+' (row '+row+') '+c.id+' -> Ready by '+s.email);
    return {ok:true,correction:publicCorrection(c),
      message:'Correction verified — '+c.product+' is Ready.'};
  });
}
function cancelCorrection(req){
  var s=auth(req); if(s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row), reason=String(req.reason||'cancelled by Edward').trim();
  return withClaimLock(function(){
    var c=openCorrectionForRow(row);
    if(!c) return {ok:false,error:'no open correction on this row'};
    var claim=claimForRow(row);
    if(claim&&claim.kind==='correction') closeClaim(claim,'correction_cancelled',reason);
    c.status='cancelled'; c.resolvedAt=new Date(); c.resolvedBy=s.email;
    c.resolution=reason;
    correctionsSheet().getRange(c.sheetRow,9,1,13).setValues([[c.status,
      c.returnedAt,c.returnedBy,c.resubmittedLink,c.resubmittedAt,c.attempts,
      c.resolvedAt,c.resolvedBy,c.resolution,c.advice||'',c.disputeNote||'',
      c.disputedAt||'',c.disputeResolution||'']]);
    syncCorrectionToTracker(c);
    logEvent(c.assignee,'correction_cancelled',c.product+' (row '+row+') '+c.id+': '+reason);
    return {ok:true,correction:publicCorrection(c),
      message:'Correction cancelled — product back in the pool.'};
  });
}
function disputeCorrection(req){
  var s=auth(req), row=Number(req.row), note=String(req.note||'').trim();
  var capErr=guardCap(s); if (capErr) return capErr;
  if(!note) return {ok:false,error:'dispute note required — explain why your link is correct'};
  return withClaimLock(function(){
    var c=openCorrectionForRow(row);
    if(!c) return {ok:false,error:'no open correction on this row'};
    if(c.assignee!==s.email) return {ok:false,error:'only the assigned staff can dispute this correction'};
    if(c.status!=='returned') return {ok:false,error:'correction is '+c.status+' — dispute only while returned'};
    c.status='returned_disputed'; c.disputeNote=note; c.disputedAt=new Date();
    correctionsSheet().getRange(c.sheetRow,9).setValue(c.status);
    correctionsSheet().getRange(c.sheetRow,19,1,2).setValues([[note,c.disputedAt]]);
    syncCorrectionToTracker(c); // previous link stays visible throughout
    logEvent(s.email,'correction_disputed',c.product+' (row '+row+') '+c.id+
      ' staff says: '+note+' | kept link: '+c.rejectedLink);
    return {ok:true,correction:publicCorrection(c),
      message:'Dispute sent — Edward/Muse will re-check. Your previous link stays visible; do not resubmit until resolved.'};
  });
}
function resolveDispute(req){
  var s=auth(req); if(s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row), accept=!!req.acceptStaff;
  var note=String(req.note||'').trim();
  return withClaimLock(function(){
    var c=openCorrectionForRow(row);
    if(!c||c.status!=='returned_disputed')
      return {ok:false,error:'no disputed correction on this row'};
    c.disputeResolution=(accept?'staff upheld — link accepted':'return upheld — staff must correct')+
      (note?': '+note:'');
    if(accept){
      // Staff was right / we were wrong: kept link becomes Ready, counts.
      var claim=claimForRow(row);
      if(claim&&claim.kind==='correction') closeClaim(claim,'dispute_staff_upheld',c.disputeResolution);
      c.status='verified_ready'; c.resolvedAt=new Date(); c.resolvedBy=s.email;
      c.resolution='dispute resolved: '+c.disputeResolution;
      if(c.rejectedLink) trackerSheet('Sheet1').getRange(row,3).setValue(c.rejectedLink);
    } else {
      c.status='returned'; // back to staff to fix, reason+advice still labeled
    }
    correctionsSheet().getRange(c.sheetRow,9,1,13).setValues([[c.status,
      c.returnedAt,c.returnedBy,c.resubmittedLink,c.resubmittedAt,c.attempts,
      c.resolvedAt||'',c.resolvedBy||'',c.resolution||'',c.advice||'',
      c.disputeNote||'',c.disputedAt||'',c.disputeResolution]]);
    syncCorrectionToTracker(c);
    logEvent(c.assignee,accept?'correction_dispute_staff_upheld':'correction_dispute_return_upheld',
      c.product+' (row '+row+') '+c.id+' '+c.disputeResolution);
    return {ok:true,correction:publicCorrection(c),
      message:accept?'Staff upheld — link accepted and Ready.':'Return upheld — staff must correct it. Reason + advice remain labeled.'};
  });
}
// ===== Staff Skip with reason (Edward, Dec 16, 2026) =====
// Staff may Skip a reserved product ONLY with a reason label + note
// (no commission / not found / wrong category / duplicate / watermark /
// other). Skip releases the reservation, is logged + synced (Skips tab ->
// tracker Notes label -> staff/owner platform -> dashboard skips[]),
// does NOT count as output, and the product is flagged so it is NOT
// requeued blindly: pool excludes skipped rows until Edward reviews and
// requeues (or confirms the skip). Corrections cannot be skipped.
// PERMANENT (Edward Dec 16): 'No commission on Shopee' skip is auto-
// confirmed permanent_no_commission — NEVER returns to the pool, cannot
// be reserved by anyone, and reviewSkip requeue is blocked (no override
// in-platform; Edward must change the rule itself to undo).
var SKIP_PERMANENT_REASON='No commission on Shopee';
var SKIP_REASONS=[SKIP_PERMANENT_REASON,'Product not found on Shopee',
  'Wrong category','Duplicate product','Watermarked video',
  'Video/product mismatch','Other'];
var SKIP_HEADERS=['skip_id','tracker_row','product','page','staff_email',
  'reason_label','note','status','skipped_at','reviewed_at','reviewed_by',
  'review_note'];
function skipsSheet(){ return ensureSheet('Skips',SKIP_HEADERS); }
function skipRecord(v,i){
  return {sheetRow:i+1,id:String(v[i][0]||''),row:Number(v[i][1]),
    product:String(v[i][2]||''),page:String(v[i][3]||''),
    staff:String(v[i][4]||'').toLowerCase(),reasonLabel:String(v[i][5]||''),
    note:String(v[i][6]||''),status:String(v[i][7]||''),
    skippedAt:v[i][8],reviewedAt:v[i][9],reviewedBy:String(v[i][10]||''),
    reviewNote:String(v[i][11]||'')};
}
function allSkips(){
  var sh=skipsSheet(), last=Math.max(1,sh.getLastRow());
  var v=sh.getRange(1,1,last,SKIP_HEADERS.length).getValues(), out=[];
  for(var i=1;i<v.length;i++) if(v[i][0]) out.push(skipRecord(v,i));
  return out;
}
function activeSkipForRow(row){
  var found=null;
  allSkips().forEach(function(k){ if(k.row===Number(row)&&
    (k.status==='skipped_pending_review'||k.status==='confirmed_skip'||k.status==='permanent_no_commission')) found=k; });
  return found;
}
function publicSkip(k){
  if(!k) return null;
  return {id:k.id,row:k.row,product:k.product,page:k.page,staff:k.staff,
    reasonLabel:k.reasonLabel,note:k.note,status:k.status,
    skippedAt:fmtDT(k.skippedAt),reviewedAt:fmtDT(k.reviewedAt),
    reviewedBy:k.reviewedBy,reviewNote:k.reviewNote};
}
function skipSyncLine(k){
  var head=k.status==='permanent_no_commission'?'⛔ SKIPPED PERMANENT — NO COMMISSION — NEVER REQUEUE/RESERVE'
    :k.status==='confirmed_skip'?'⏭ SKIPPED — CONFIRMED BY EDWARD'
    :k.status==='requeued'?'⏭ SKIP REVIEWED — REQUEUED BY EDWARD'
    :'⏭ SKIPPED — PENDING OWNER REVIEW — DO NOT REQUEUE';
  return head+' | status: '+k.status+' | reason: '+k.reasonLabel+
    ' | note: '+k.note+' | staff: '+k.staff+
    ' | skipped: '+fmtDT(k.skippedAt)+
    (k.reviewedAt?' | reviewed: '+fmtDT(k.reviewedAt)+' by '+k.reviewedBy+
      (k.reviewNote?' — '+k.reviewNote:''):'')+' | skip: '+k.id;
}
function syncSkipToTracker(k){
  var sh=trackerSheet('Sheet1');
  var cells=sh.getRange(k.row,1,1,13).getValues()[0];
  var kept=String(cells[12]||'').split('\n').filter(function(line){
    return line.indexOf('⏭ SKIPPED')<0&&line.indexOf('⏭ SKIP REVIEWED')<0&&line.indexOf('⛔ SKIPPED PERMANENT')<0;
  }).join('\n').trim();
  sh.getRange(k.row,13).setValue((kept?kept+'\n':'')+skipSyncLine(k));
  invalidatePool();
}
function skipProduct(req){
  var s=auth(req), row=Number(req.row);
  var capErr=guardCap(s); if (capErr) return capErr;
  var label=String(req.reasonLabel||'').trim();
  var note=String(req.note||'').trim();
  if(SKIP_REASONS.indexOf(label)<0)
    return {ok:false,error:'skip reason required — one of: '+SKIP_REASONS.join(' / ')};
  if(!note) return {ok:false,error:'skip note required — explain briefly (e.g. searched Shopee, no commission shown)'};
  if(!row||row<2) return {ok:false,error:'invalid row'};
  return withClaimLock(function(){
    var cells=trackerSheet('Sheet1').getRange(row,1,1,13).getValues()[0];
    var name=cells[0]; if(!name) return {ok:false,error:'row not found'};
    var c=claimForRow(row);
    if(c&&c.kind==='correction')
      return {ok:false,error:'Returned correction cannot be skipped — fix it or dispute it with a note.'};
    if(c&&c.email!==s.email)
      return {ok:false,error:'Reserved by '+c.holder+' — only they can skip it.'};
    if(!c&&s.role!=='owner')
      return {ok:false,error:'This product is not reserved by you — you can only skip your own reserved products.'};
    var priorSkip=activeSkipForRow(row); if(priorSkip) return {ok:false,error:priorSkip.status==='permanent_no_commission'?'permanently skipped — no commission, never requeue/reserve':'already skipped and flagged for owner review'};
    var k={id:'SKIP-'+Utilities.getUuid().slice(0,8),row:row,product:String(name),
      page:String(cells[4]||''),staff:s.email,reasonLabel:label,note:note,
      status:label===SKIP_PERMANENT_REASON?'permanent_no_commission':'skipped_pending_review',
      skippedAt:new Date(),reviewedAt:label===SKIP_PERMANENT_REASON?new Date():'',
      reviewedBy:label===SKIP_PERMANENT_REASON?'auto-permanent (Edward rule Dec 16)':'',
      reviewNote:label===SKIP_PERMANENT_REASON?'No commission = permanent, never requeue/reserve to anyone':''};
    skipsSheet().appendRow([k.id,k.row,k.product,k.page,k.staff,k.reasonLabel,
      k.note,k.status,k.skippedAt,k.reviewedAt,k.reviewedBy,k.reviewNote]);
    k.sheetRow=skipsSheet().getLastRow();
    if(c) closeClaim(c,'skipped',label+': '+note);
    syncSkipToTracker(k); // flagged: pool excludes; no-commission = permanent
    logEvent(s.email,'product_skipped',name+' (row '+row+') '+k.id+
      ' reason: '+label+' | note: '+note+' | not counted as output');
    return {ok:true,skip:publicSkip(k),
      message:k.status==='permanent_no_commission'
        ?'Skipped PERMANENT — no commission. Product removed forever: will never return to the pool or be reserved by anyone. Not counted as output.'
        :'Skipped + flagged for Edward review — '+label+'. Reservation released; not counted as output; will not be requeued blindly.'};
  });
}
function reviewSkip(req){
  var s=auth(req); if(s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.row), requeue=!!req.requeue;
  var note=String(req.note||'').trim();
  return withClaimLock(function(){
    var k=activeSkipForRow(row);
    if(!k) return {ok:false,error:'no active skip on this row'};
    if(k.status==='permanent_no_commission'||k.reasonLabel===SKIP_PERMANENT_REASON)
      return {ok:false,error:'PERMANENT no-commission skip — cannot be requeued or reserved by anyone (Edward rule Dec 16). No in-platform override.'};
    k.status=requeue?'requeued':'confirmed_skip';
    k.reviewedAt=new Date(); k.reviewedBy=s.email; k.reviewNote=note;
    // columns H-L: status, skipped_at(keep), reviewed_at, reviewed_by, note
    skipsSheet().getRange(k.sheetRow,8).setValue(k.status);
    skipsSheet().getRange(k.sheetRow,10,1,3).setValues([[k.reviewedAt,k.reviewedBy,k.reviewNote]]);
    syncSkipToTracker(k);
    logEvent(k.staff,requeue?'skip_requeued':'skip_confirmed',
      k.product+' (row '+row+') '+k.id+' reason was: '+k.reasonLabel+
      (note?' | review: '+note:''));
    return {ok:true,skip:publicSkip(k),
      message:requeue?'Requeued — product back in the pool with skip history labeled.'
        :'Skip confirmed — product stays flagged out of the queue.'};
  });
}
function getQueue(req){
  var s=auth(req);
  var capBlock=s.role==='staff'?capBlockReason(s):null;
  var claims=activeClaims(), byRow={};
  claims.forEach(function(c){ byRow[c.row]=publicClaim(c,s.email); });
  var all = poolRows(); // pre-sorted snapshot (60s), claims fresh above
  var availableCount=all.filter(function(r){return !byRow[r.row];}).length;
  var mine=claims.filter(function(c){return c.email===s.email;});
  var visible = s.role==='owner' ? all.slice(0,300)
    : staffVisibleQueue(s,claims,all);
  var corrections=allCorrections();
  var openByRow={}; corrections.forEach(function(c){
    if(c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification')
      openByRow[c.row]=publicCorrection(c); });
  visible=visible.map(function(r){ r.claim=byRow[r.row]||null;
    r.correction=openByRow[r.row]||null; return r; });
  // Returned corrections keep their previous link visible, so they are not
  // in the unlinked pool — synthesize queue items from tracker+Corrections.
  var seen={}; visible.forEach(function(r){seen[r.row]=1;});
  var trackerByRow={}; trackerRows().forEach(function(r){trackerByRow[r.row]=r;});
  corrections.forEach(function(c){
    if(!(c.status==='returned'||c.status==='returned_disputed')) return;
    if(seen[c.row]) return;
    if(s.role!=='owner') return; // staff queue already unified above
    var t=trackerByRow[c.row]||{};
    visible.push({row:c.row,name:c.product,video:t.video||'',page:c.page,
      link:t.link||c.rejectedLink,laneReady:STARVED_READY_TARGET,priority:null,
      claim:byRow[c.row]||null,correction:publicCorrection(c)});
  });
  if(s.role!=='owner') visible.sort(function(a,b){
    return ((b.correction?1:0)-(a.correction?1:0))||poolCompare(a,b); });
  var myCorrections=corrections.filter(function(c){return c.assignee===s.email&&
    (c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification');})
    .map(publicCorrection);
  return {ok:true, queue:visible, reserveBatchSize:RESERVE_BATCH,
    corrections: s.role==='owner'
      ? corrections.filter(function(c){return c.status==='returned'||c.status==='returned_disputed'||
          c.status==='resubmitted_pending_verification';}).map(publicCorrection)
      : myCorrections,
    myCorrections:myCorrections, correctionReasons:CORRECTION_REASONS,
    skips:allSkips().filter(function(k){return k.status==='skipped_pending_review';})
      .filter(function(k){return s.role==='owner'||k.staff===s.email;}).map(publicSkip),
    skipReasons:SKIP_REASONS,
    reservationTtlHours:CLAIM_TTL_MS/3600000, availableCount:availableCount,
    poolCount:all.length,
    incorrectReserveBlocked:incorrectReserveBlocked(
      myCorrections.filter(function(c){return c.status==='returned';}).length, all.length),
    cap:s.role==='staff'?capInfo(s):null, capReached:!!capBlock,
    timerStopped:!!capBlock, capMessage:capBlock?capBlock.message:'',
    myReserved:s.role==='owner'?mine.length:visible.length,
    myReservedActionable:reserveCapacity(mine).actionable,
    contestedExcluded:reserveCapacity(mine).contested,
    myClaims:mine.map(function(c){return publicClaim(c,s.email);}),
    staffEmails: s.role==='owner' ? staffRows().filter(function(x){return x.role==='staff';})
      .map(function(x){return x.email;}) : []};
}
function insertedByForRow(row){
  var ins=memoRange('insertions', function(){ return readCols(sheet('Insertions'), 5); }), found=null;
  for (var i=1;i<ins.length;i++)
    if (Number(ins[i][3])===Number(row) && /^https?:\/\//.test(String(ins[i][4]||'')))
      found={email:String(ins[i][0]||''),datetime:fmtDT(ins[i][1])};
  return found;
}
function saveLink(req){
  var s = auth(req), link = String(req.link||'').trim();
  var capErr=guardCap(s); if (capErr) return capErr;
  if (!/^https:\/\/(s\.shopee\.ph|shopee\.ph)\//.test(link))
    return {ok:false,error:'link must be a Shopee link (s.shopee.ph or shopee.ph)'};
  var row = Number(req.row);
  if (!row || row<2 || Math.floor(row)!==row) return {ok:false,error:'invalid row'};
  return withClaimLock(function(){
    var sh = trackerSheet('Sheet1');
    var cells = sh.getRange(row,1,1,13).getValues()[0]; // PERF: 1 read, was 3 getValue
    var name = cells[0];
    if (!name) return {ok:false,error:'row not found'};
    var existingLink = cells[2];
    var preClaim=claimForRow(row);
    var preCorr=(preClaim&&preClaim.kind==='correction')?openCorrectionForRow(row):null;
    if(preCorr&&preCorr.status==='returned_disputed')
      return {ok:false,error:'Dispute pending — Edward/Muse is re-checking your kept link. Wait for the resolution before resubmitting.'};
    if (existingLink && !preCorr){
      var by=insertedByForRow(row);
      return {ok:false,error:'this product already has a link'+
        (by?' (inserted by '+holderName(by.email)+' '+by.datetime+')':'')+
        ' — duplicate insert blocked.'};
    }
    var c=claimForRow(row);
    if (c && c.email!==s.email)
      return {ok:false,error:'Reserved by '+c.holder+' until '+fmtDT(c.expiresAt)+
        ' — you cannot insert this product. It is in their reserved batch.',
        claim:publicClaim(c,s.email)};
    if (!c && s.role!=='owner')
      return {ok:false,error:'This product is not reserved by you. Click Reserve to get your batch of '+RESERVE_BATCH+' products — you can only insert your own reserved products.'};
    var corr=(c&&c.kind==='correction')?openCorrectionForRow(row):null;
    if(corr&&corr.assignee!==s.email)
      return {ok:false,error:'Returned correction is assigned to '+corr.assignee+' — only they can resubmit it.'};
    if(corr&&corr.rejectedLink&&link===corr.rejectedLink)
      return {ok:false,error:'That is the same rejected link ('+corr.reasonLabel+'). Paste the corrected exact-product link.'};
    sh.getRange(row,3).setValue(link);
    var note = cells[12];
    sh.getRange(row,13).setValue((note?note+' | ':'')+'link added by '+s.email+' '+nowStr()+', pending verification');
    var readBack = sh.getRange(row,3).getValue();
    sheet('Insertions').appendRow([s.email, new Date(), name, row, link]);
    if (c) closeClaim(c,corr?'correction_resubmitted':'saved',
      corr?'corrected link resubmitted, pending verification':'link saved');
    if(corr){ corr.status='resubmitted_pending_verification';
      corr.resubmittedLink=link; corr.resubmittedAt=new Date();
      correctionsSheet().getRange(corr.sheetRow,9,1,6).setValues([[corr.status,
        corr.returnedAt,corr.returnedBy,corr.resubmittedLink,corr.resubmittedAt,corr.attempts]]);
      syncCorrectionToTracker(corr);
      logEvent(s.email,'correction_resubmitted',name+' (row '+row+') '+corr.id+
        ' reason was: '+corr.reasonLabel+' | new link pending verification'); }
    invalidatePool(); // product leaves the reservable pool immediately
    logEvent(s.email,'link_saved_claim_closed',name+' (row '+row+')');
    return {ok:readBack===link, product:name, verified:readBack===link,
      correction:corr?publicCorrection(corr):null,
      message:corr?'Corrected link resubmitted — pending verification.':'Saved — pending verification.'};
  });
}
function getStatus(req){
  var s=auth(req);
  var counts = {};
  trackerRows().forEach(function(r){
    var p = r.page || 'Unassigned';
    counts[p] = counts[p] || {ready:0,needsLink:0,posted:0,total:0};
    counts[p].total++;
    var st = String(r.status).toLowerCase();
    if (st.indexOf('posted')>=0) counts[p].posted++;
    else if (st==='ready') counts[p].ready++; else counts[p].needsLink++; // pending link != Ready
  });
  var rental = {owners:0,renters:0,visits:0};
  try {
    var ss = book(RENTAL_ID);
    ['Owners','Renters','Visits'].forEach(function(t){
      var sh = ss.getSheetByName(t);
      if (sh) rental[t.toLowerCase()] = Math.max(0, sh.getLastRow()-1);
    });
  } catch(e) {}
  var weekly={};
  try{ var w=trackerSheet('Weekly Page Comparison').getDataRange().getValues();
    for(var i=1;i<w.length;i++){ if(w[i][1]) weekly[w[i][1]]={followers:Number(w[i][3])||Number(w[i][2])||0,posts:Number(w[i][5])||0,views:Number(w[i][6])||0,week:String(w[i][0])}; }
  }catch(e){}
  var corr=allCorrections(), corrSummary={returned:0,disputed:0,resubmitted:0,verified:0,byAssignee:{}};
  corr.forEach(function(c){ if(c.status==='returned')corrSummary.returned++;
    else if(c.status==='returned_disputed')corrSummary.disputed++;
    else if(c.status==='resubmitted_pending_verification')corrSummary.resubmitted++;
    else if(c.status==='verified_ready')corrSummary.verified++;
    if(c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification')
      corrSummary.byAssignee[c.assignee]=(corrSummary.byAssignee[c.assignee]||0)+1; });
  var sk=allSkips();
  // Staff timer sync for owner/dashboard (self only for staff): timer may
  // be stopped at assigned cap while presence/session remains logged in.
  var staffTimer=staffRows().filter(function(x){return x.role==='staff'&&
    (s.role==='owner'||x.email===s.email);}).map(function(x){
      var c=capInfo(x), pr=presenceFor(x,c);
      return {email:x.email,hrsDay:x.hrsDay,hrsWeek:x.hrsWeek,cap:c,
        capReached:c.capReached,timerStopped:c.timerStopped,
        sessionStaysLoggedIn:true,presence:pr}; });
  return {ok:true, pages:counts, rental:rental, weekly:weekly, corrections:corrSummary,
    staffTimer:staffTimer,
    skips:{pendingReview:sk.filter(function(k){return k.status==='skipped_pending_review';}).length,
      confirmed:sk.filter(function(k){return k.status==='confirmed_skip';}).length,
      permanentNoCommission:sk.filter(function(k){return k.status==='permanent_no_commission';}).length}};
}
function lastPaymentTime(email){
  var pays=paymentsFor(email);
  return pays.length ? new Date(pays[pays.length-1].datetime).getTime() : 0;
}
function periodStats(email){
  // CURRENT unpaid period only: logs after the last Mark as Paid.
  // Hours/pay are CAPPED per Manila day at the staff's hours/day setting
  // (and per Mon-Sun week at hours/week) and include owner log adjustments.
  var staff=findStaff(email) || {email:email,rate:0,hrsDay:2,hrsWeek:10};
  var since = lastPaymentTime(email);
  var today = manilaDateStr(new Date());
  var weekStart = weekStartStr(today);
  var ins = memoRange('insertions', function(){ return readCols(sheet('Insertions'), 5); });
  var st = {linksToday:0,linksWeek:0,hoursToday:0,hoursWeek:0,payToday:0,payWeek:0,
            sessions:[], insertions:[], adjustments:[],
            currentPeriodSince: since?fmtDT(new Date(since)):'start'};
  // OUTPUT COUNT (Edward Dec 16): only VERIFIED links count. Returned/
  // incorrect work deducts (counts 0), pending/resubmitted counts 0 until
  // verified Ready. Unique product row+link, so resubmits never double.
  var trackerByRow2={}; trackerRows().forEach(function(r){trackerByRow2[r.row]=r;});
  var allCorr=allCorrections(); var corrByRow={}; allCorr.forEach(function(c){corrByRow[c.row]=c;});
  var countedVerified={}, returnedRows={}, resubmittedRows={};
  Object.keys(corrByRow).forEach(function(rw){ var cc=corrByRow[rw];
    if(cc.assignee!==email) return;
    if(cc.status==='returned'||cc.status==='returned_disputed') returnedRows[rw]=cc;
    if(cc.status==='resubmitted_pending_verification') resubmittedRows[rw]=cc; });
  st.correctionsReturned=Object.keys(returnedRows).length;
  st.correctionsResubmitted=Object.keys(resubmittedRows).length;
  // PRODUCTIVITY BREAKDOWN (Edward Dec 16 audit): total submitted is
  // unique product rows (resubmits never inflate), split verified /
  // pending / returned. Net output = verified only.
  st.submittedEvents=0; st.submittedUnique=0; st.pendingVerification=0;
  st.verifiedTotal=0; st.netOutput=0; st.skips=0;
  // OWNER DASHBOARD TODAY (Edward Dec 16 redesign): done today,
  // incorrect returned today, fixed (verified_ready) today — exact,
  // not truncated to last-20 lists.
  st.today=today; st.submittedToday=0; st.doneTodayList=[];
  st.incorrectToday=0; st.fixedToday=0; st.resubmittedToday=0;
  st.incorrectTodayList=[]; st.fixedTodayList=[];
  function _dstr(v){ if(!v) return ''; var dd=(v instanceof Date)?v:new Date(v);
    return isNaN(dd.getTime())?'':manilaDateStr(dd); }
  allCorr.forEach(function(c){ if(c.assignee!==email) return;
    if(_dstr(c.returnedAt)===today){ st.incorrectToday++;
      st.incorrectTodayList.push(publicCorrection(c)); }
    if(_dstr(c.resubmittedAt)===today) st.resubmittedToday++;
    if(c.status==='verified_ready'&&_dstr(c.resolvedAt)===today){
      st.fixedToday++; st.fixedTodayList.push(publicCorrection(c)); } });
  st.incorrectTodayList.reverse(); st.fixedTodayList.reverse();
  allSkips().forEach(function(k){ if(k.staff===email&&
    k.status!=='requeued') st.skips++; });
  var latestByRow={};
  st.linksVerifiedToday=0; st.linksVerifiedWeek=0;
  for (var i=1;i<ins.length;i++) if (String(ins[i][0]).toLowerCase()===email && /^https?:\/\//.test(String(ins[i][4]||''))) {
    var it = (ins[i][1] instanceof Date) ? ins[i][1].getTime() : new Date(ins[i][1]).getTime();
    if (!(it > since)) continue;
    var d = manilaDateStr(new Date(it));
    var tRow=trackerByRow2[Number(ins[i][3])];
    var isVerified=!!(tRow&&String(tRow.link)===String(ins[i][4])&&
      /ready|posted/i.test(String(tRow.status)));
    var vKey=ins[i][3]+'|'+ins[i][4];
    if(isVerified&&!countedVerified[vKey]){ countedVerified[vKey]=1;
      if (d===today) st.linksToday++; if (d>=weekStart) st.linksWeek++; }
    st.submittedEvents++;
    latestByRow[ins[i][3]]={link:String(ins[i][4]||''),verified:isVerified,
      correction:corrByRow[Number(ins[i][3])]?corrByRow[Number(ins[i][3])].status:''};
    var corrSt=corrByRow[Number(ins[i][3])]?corrByRow[Number(ins[i][3])].status:'';
    st.insertions.push({datetime:fmtDT(ins[i][1]), product:String(ins[i][2]||''),
                        row:Number(ins[i][3])||'', link:String(ins[i][4]||''),
                        outputStatus:isVerified?'verified_ready':
                          (corrSt==='returned'||corrSt==='returned_disputed')?'returned_deducted':
                          corrSt==='resubmitted_pending_verification'?'resubmitted_pending':
                          (tRow&&String(tRow.link)===String(ins[i][4]))?'pending_verification':'superseded'});
  }
  // Done today = all link insertions today (Manila), even if a payment
  // archived earlier-today logs — today must never undercount.
  for (var q=1;q<ins.length;q++) if (String(ins[q][0]).toLowerCase()===email &&
      /^https?:\/\//.test(String(ins[q][4]||''))) {
    var qt=(ins[q][1] instanceof Date)?ins[q][1].getTime():new Date(ins[q][1]).getTime();
    if (manilaDateStr(new Date(qt))!==today) continue;
    var qRow=trackerByRow2[Number(ins[q][3])];
    var qVer=!!(qRow&&String(qRow.link)===String(ins[q][4])&&/ready|posted/i.test(String(qRow.status)));
    var qCorr=corrByRow[Number(ins[q][3])]?corrByRow[Number(ins[q][3])].status:'';
    st.doneTodayList.push({datetime:fmtDT(ins[q][1]),product:String(ins[q][2]||''),
      row:Number(ins[q][3])||'',link:String(ins[q][4]||''),
      outputStatus:qVer?'verified_ready':
        (qCorr==='returned'||qCorr==='returned_disputed')?'returned_deducted':
        qCorr==='resubmitted_pending_verification'?'resubmitted_pending':
        (qRow&&String(qRow.link)===String(ins[q][4]))?'pending_verification':'superseded'}); }
  st.doneTodayList.reverse(); st.submittedToday=st.doneTodayList.length;
  st.linksVerifiedToday=st.linksToday; st.linksVerifiedWeek=st.linksWeek;
  Object.keys(latestByRow).forEach(function(rw){ st.submittedUnique++;
    if(latestByRow[rw].verified) st.verifiedTotal++;
    else if(latestByRow[rw].correction!=='returned'&&
      latestByRow[rw].correction!=='returned_disputed') st.pendingVerification++; });
  st.netOutput=st.verifiedTotal;
  st.insertions = st.insertions.slice(-20).reverse();
  var daily = dailyPaid(staff, since, true); // incl. open session live minutes
  Object.keys(daily.days).forEach(function(date){
    var day=daily.days[date];
    if (date===today){ st.hoursToday=day.paidMinutes/60; st.payToday=day.pay; }
    if (date>=weekStart && date<=addDaysStr(weekStart,6)){
      st.hoursWeek+=day.paidMinutes/60; st.payWeek+=day.pay; }
  });
  var ses = memoRange('sessions', function(){ return readCols(sheet('Sessions'), 6); }), openIdx=-1;
  for (var j=1;j<ses.length;j++) if (String(ses[j][0]).toLowerCase()===email) {
    var isOpen = !ses[j][2];
    var outT = isOpen ? 0 : ((ses[j][2] instanceof Date) ? ses[j][2].getTime() : new Date(ses[j][2]).getTime());
    if (!isOpen && !(outT > since)) continue;
    var alloc = daily.sessionPaid[j+1] || {paidMinutes:0,pay:0};
    var loginT=(ses[j][1] instanceof Date)?ses[j][1].getTime():new Date(ses[j][1]).getTime();
    var rec = {sheetRow:j+1, login:fmtDT(ses[j][1]),
      logout:isOpen?'(still logged in)':fmtDT(ses[j][2]),
      hours:Math.round((isOpen?alloc.paidMinutes/60:(Number(ses[j][3])||0))*100)/100,
      actualHours:Math.round(Math.max(0,((isOpen?Date.now():outT)-loginT)/3600000)*100)/100,
      paidHours:Math.round(alloc.paidMinutes/60*100)/100,
      timerStopped:isOpen&&capInfo(staff).timerStopped,
      pay:Math.round(alloc.pay*100)/100, open:isOpen};
    if (isOpen) {
      if (openIdx>=0) st.sessions[openIdx]=rec;
      else { openIdx=st.sessions.length; st.sessions.push(rec); }
    } else st.sessions.push(rec);
  }
  st.sessions = st.sessions.slice(-20).reverse();
  st.adjustments = adjustmentsFor(email, since).slice(-20).reverse().map(function(a){
    return {datetime:fmtDT(a.datetime), date:a.date, minutes:a.minutes,
            reason:a.reason, by:a.by}; });
  ['hoursToday','hoursWeek','payToday','payWeek'].forEach(function(k){ st[k]=Math.round(st[k]*100)/100; });
  return st;
}
function myStats(req){ var s=auth(req);
  var cacheKey='mystats_v2_'+s.email+'_'+(req && req.range||'period');
  if (!(req && req._fresh)){
    try{
      var hit=CacheService.getScriptCache().get(cacheKey);
      if (hit){ var parsed=JSON.parse(hit); parsed.cached=true; return parsed; }
    }catch(e){}
  }
  var out={ok:true, email:s.email, name:s.name||holderName(s.email), role:s.role,
    jobRole:normalizeJobRole_(s.jobRole), permissions:permsForJobRole_(s.jobRole),
    rate:s.rate, hrsDay:s.hrsDay, hrsWeek:s.hrsWeek, cap:capInfo(s), stats:periodStats(s.email), payroll:payrollFor(s),
    corrections:allCorrections().filter(function(c){return c.assignee===s.email&&
      (c.status==='returned'||c.status==='returned_disputed'||c.status==='resubmitted_pending_verification');}).map(publicCorrection)};
  try{
    var json=JSON.stringify(out);
    if (json.length<90000) CacheService.getScriptCache().put(cacheKey, json, 20);
  }catch(e){}
  return out;
}
function ownerView(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var staff = staffRows().filter(function(x){return x.role==='staff';}).map(function(x){
    return {email:x.email, name:holderName(x.email), rate:x.rate, hrsDay:x.hrsDay, hrsWeek:x.hrsWeek, cap:capInfo(x), stats:periodStats(x.email), payroll:payrollFor(x), presence:presenceFor(x)}; });
  return {ok:true, staff:staff, activeClaims:activeClaims().map(function(c){return publicClaim(c,s.email);}),
    corrections:allCorrections().filter(function(c){return c.status==='returned'||c.status==='returned_disputed'||
      c.status==='resubmitted_pending_verification';}).map(publicCorrection),
    correctionHistory:allCorrections().slice(-20).reverse().map(publicCorrection),
    skips:allSkips().filter(function(k){return k.status==='skipped_pending_review';}).map(publicSkip),
    skipHistory:allSkips().slice(-20).reverse().map(publicSkip), skipReasons:SKIP_REASONS,
    correctionReasons:CORRECTION_REASONS};
}
function updateSettings(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var t = findStaff(req.staffEmail); if (!t) return {ok:false,error:'staff not found'};
  var fields = {rate:[5,'rate_usd'], hrsDay:[6,'hrs_per_day'], hrsWeek:[7,'hrs_per_week']};
  for (var k in fields) if (req[k]!==undefined && req[k]!=='' && Number(req[k])>=0) {
    var old = sheet('Staff').getRange(t.row, fields[k][0]).getValue();
    sheet('Staff').getRange(t.row, fields[k][0]).setValue(Number(req[k]));
    sheet('SettingsHistory').appendRow([nowStr(), s.email, t.email, fields[k][1], old, Number(req[k])]);
  }
  _staffCache=null; // cap/settings take effect immediately
  return {ok:true};
}

// ===== Password recovery + safety backups (added Dec 14, 2026) =====
// Staff extra cols: J token_epoch, K failed_count, L locked_until
function ensureSheet(name, headers){
  if(_sheets[name]) return _sheets[name];
  var ss = book(LOG_ID), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(headers); }
  _sheets[name]=sh;
  return sh;
}
function logEvent(email, event, detail){
  try { ensureSheet('SecurityEvents',['datetime','email','event','detail'])
    .appendRow([new Date(), email||'', event, detail||'']); } catch(e) {}
}
function staffExtra(row){
  var v = sheet('Staff').getRange(row,10,1,3).getValues()[0];
  return {epoch:Number(v[0])||0, failed:Number(v[1])||0,
          lockedUntil:(v[2] instanceof Date)?v[2]:(v[2]?new Date(v[2]):null)};
}
function invalidateSessions(s){
  var ex = staffExtra(s.row);
  sheet('Staff').getRange(s.row,10).setValue(ex.epoch+1);
  _staffCache=null;
}
function setPassword(s, pw, mustChange){
  var salt = Utilities.getUuid().replace(/-/g,'').slice(0,16);
  sheet('Staff').getRange(s.row,3,1,2).setValues([[salt, hashPw(salt, pw)]]);
  sheet('Staff').getRange(s.row,8).setValue(mustChange?'yes':'no');
  sheet('Staff').getRange(s.row,11,1,2).setValues([[0,'']]);
  invalidateSessions(s);
  invalidateStaffCache();
}
function forgotPassword(req){
  var generic = {ok:true, message:'If that email has an account, a 6-digit code was sent. It expires in 15 minutes.'};
  var s = findStaff(req.email);
  if (!s) { logEvent(String(req.email||''),'forgot_unknown_email',''); return generic; }
  var sh = ensureSheet('ResetCodes',['email','salt','hash','created','expires','attempts','used']);
  var v = readCols(sh, 7), hourAgo = Date.now()-3600000, recent = 0;
  for (var i=1;i<v.length;i++) if (v[i][0]===s.email && new Date(v[i][3]).getTime()>hourAgo) recent++;
  if (recent >= 3) { logEvent(s.email,'forgot_rate_limited',recent+' codes/hour'); return generic; }
  var code = String(Math.floor(100000 + Math.random()*900000));
  var salt = Utilities.getUuid().replace(/-/g,'').slice(0,16), now = new Date();
  sh.appendRow([s.email, salt, hashPw(salt, code), now, new Date(now.getTime()+900000), 0, 'no']);
  MailApp.sendEmail(s.email, 'Budol Staff Platform — password reset code',
    'Your password reset code is: ' + code + '\n\nIt expires in 15 minutes. ' +
    'Open https://cadlumedward.github.io/staff/ and tap Forgot password to enter the code.\n' +
    'If you did not request this, ignore this email and tell your workspace owner.');
  logEvent(s.email,'forgot_code_sent','');
  return generic;
}
function resetPassword(req){
  if (!req.newPassword || String(req.newPassword).length < 8)
    return {ok:false,error:'password must be 8+ characters'};
  var s = findStaff(req.email);
  if (!s) return {ok:false,error:'invalid or expired code'};
  var sh = ensureSheet('ResetCodes',['email','salt','hash','created','expires','attempts','used']);
  var v = readCols(sh, 7), idx = -1;
  for (var i=v.length-1;i>=1;i--) if (v[i][0]===s.email && String(v[i][6])!=='yes') { idx=i; break; }
  if (idx<0 || new Date(v[idx][4]).getTime() < Date.now())
    return {ok:false,error:'invalid or expired code'};
  if (Number(v[idx][5]) >= 3) { sh.getRange(idx+1,7).setValue('yes');
    logEvent(s.email,'reset_code_burned','3 attempts'); return {ok:false,error:'invalid or expired code'}; }
  if (hashPw(v[idx][1], String(req.code||'').trim()) !== v[idx][2]) {
    sh.getRange(idx+1,6).setValue(Number(v[idx][5])+1);
    logEvent(s.email,'reset_wrong_code','attempt '+(Number(v[idx][5])+1));
    return {ok:false,error:'invalid or expired code'};
  }
  sh.getRange(idx+1,7).setValue('yes');
  setPassword(s, req.newPassword, false);
  logEvent(s.email,'password_reset_via_code','sessions invalidated');
  return {ok:true, message:'Password reset. Please log in with your new password.'};
}
function ownerResetPassword(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var t = findStaff(req.staffEmail); if (!t) return {ok:false,error:'staff not found'};
  var chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789', temp='';
  for (var i=0;i<10;i++) temp += chars[Math.floor(Math.random()*chars.length)];
  setPassword(t, temp, true);
  logEvent(t.email,'owner_reset','by '+s.email+'; sessions invalidated');
  return {ok:true, staffEmail:t.email, tempPassword:temp,
          message:'Shown once. Staff must change it on next login.'};
}
function dailyBackup(){
  var folders = DriveApp.getFoldersByName('Budol Staff Backups'), folder;
  folder = folders.hasNext() ? folders.next() : DriveApp.createFolder('Budol Staff Backups');
  var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  DriveApp.getFileById(LOG_ID).makeCopy('Staff Logs backup '+stamp, folder);
  DriveApp.getFileById(TRACKER_ID).makeCopy('Product Tracker backup '+stamp, folder);
  var files = folder.getFiles(), cutoff = Date.now()-14*86400000;
  while (files.hasNext()) { var f = files.next();
    if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true); }
  logEvent('','daily_backup','log sheet + tracker copied, >14d pruned');
  return {ok:true, message:'Backup done: log sheet + tracker copied to "Budol Staff Backups" ('+stamp+').'};
}
function setupBackups(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  ScriptApp.getProjectTriggers().forEach(function(t){
    if (t.getHandlerFunction()==='dailyBackup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(2).create();
  logEvent(s.email,'backup_trigger_created','daily ~02:00');
  return {ok:true, message:'Daily backup trigger set (~2:00 AM).'};
}
function runBackup(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  return dailyBackup();
}


// ===== Payroll: cutoff Saturday 00:01 Asia/Manila, payday Saturday =====
function cutoffInfo(){
  var now = new Date();
  var parts = Utilities.formatDate(now, TZ, 'yyyy-MM-dd-HH-mm').split('-');
  var y=+parts[0], mo=+parts[1]-1, d=+parts[2], hh=+parts[3], mm=+parts[4];
  // Manila wall-clock as UTC-anchored date for weekday math
  var wall = new Date(Date.UTC(y,mo,d,hh,mm));
  var dow = wall.getUTCDay(); // 0 Sun .. 6 Sat
  var daysSinceSat = (dow+1)%7;
  var startWall = new Date(Date.UTC(y,mo,d-daysSinceSat,0,1));
  if (wall < startWall) startWall = new Date(startWall.getTime()-7*86400000);
  var endWall = new Date(startWall.getTime()+7*86400000);
  function toReal(w){ return new Date(w.getTime()-8*3600000); } // Manila = UTC+8
  return {periodStart:toReal(startWall), periodEnd:toReal(endWall),
          periodStartStr:Utilities.formatDate(toReal(startWall),TZ,'yyyy-MM-dd HH:mm'),
          periodEndStr:Utilities.formatDate(toReal(endWall),TZ,'yyyy-MM-dd HH:mm'),
          paydayStr:Utilities.formatDate(toReal(endWall),TZ,'EEEE, MMM d, yyyy')};
}
function paymentsFor(email){
  var sh = ensureSheet('Payments',['datetime','staffEmail','periodStart','periodEnd','hours','rate','amount','paidBy','paymentId']);
  var v = memoRange('payments', function(){ return readCols(sh, 9); }), out=[];
  for (var i=1;i<v.length;i++) if (String(v[i][1]).toLowerCase()===email)
    out.push({row:i+1, datetime:v[i][0], periodStart:v[i][2], periodEnd:v[i][3],
              hours:Number(v[i][4])||0, rate:Number(v[i][5])||0, amount:Number(v[i][6])||0, paidBy:v[i][7],
              paymentId:String(v[i][8]||'')});
  return out;
}
function payrollFor(staff){
  var pays = paymentsFor(staff.email);
  var last = pays.length ? pays[pays.length-1] : null;
  var lastTime = last ? new Date(last.datetime).getTime() : 0;
  // Closed sessions only, capped per day/week + owner adjustments.
  var daily = dailyPaid(staff, lastTime, false);
  var hours=daily.totalPaidMinutes/60, amount=daily.totalPay;
  var c = cutoffInfo();
  return {unpaidHours:Math.round(hours*100)/100, amountDue:Math.round(amount*100)/100,
    periodStart:c.periodStartStr, periodEnd:c.periodEndStr, nextPayday:c.paydayStr,
    lastPaid: last ? {datetime:Utilities.formatDate(new Date(last.datetime),TZ,'yyyy-MM-dd HH:mm'),
                      amount:last.amount, hours:last.hours} : null,
    history: pays.slice(-8).reverse().map(function(p){
      return {paymentId:p.paymentId||'',
              datetime:Utilities.formatDate(new Date(p.datetime),TZ,'yyyy-MM-dd HH:mm'),
              periodStart:String(p.periodStart), periodEnd:String(p.periodEnd),
              hours:p.hours, rate:p.rate, amount:p.amount}; })};
}
function ownerPayroll(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var c = cutoffInfo();
  return {ok:true, periodStart:c.periodStartStr, periodEnd:c.periodEndStr, nextPayday:c.paydayStr,
    staff: staffRows().filter(function(x){return x.role==='staff';}).map(function(x){
      return {email:x.email, rate:x.rate, payroll:payrollFor(x)}; })};
}
function archiveSheet(){
  return ensureSheet('Archive',['paymentId','archivedAt','staffEmail','type','detail']);
}
function paidPeriodLogs(email, since, until){
  // Snapshot of exactly what this payment covers: closed sessions whose
  // logout is after the previous payment, + link insertions in the window.
  var ses = memoRange('sessions', function(){ return readCols(sheet('Sessions'), 6); }), sessions=[];
  for (var i=1;i<ses.length;i++){
    if (String(ses[i][0]).toLowerCase()!==email || !ses[i][2]) continue;
    var outT=(ses[i][2] instanceof Date)?ses[i][2].getTime():new Date(ses[i][2]).getTime();
    if (outT>since && outT<=until) sessions.push({login:fmtDT(ses[i][1]),logout:fmtDT(ses[i][2]),
      hours:Number(ses[i][3])||0, rate:Number(ses[i][4])||0, pay:Number(ses[i][5])||0});
  }
  var ins = memoRange('insertions', function(){ return readCols(sheet('Insertions'), 5); }), insertions=[];
  for (var j=1;j<ins.length;j++){
    if (String(ins[j][0]).toLowerCase()!==email || !/^https?:\/\//.test(String(ins[j][4]||''))) continue;
    var it=(ins[j][1] instanceof Date)?ins[j][1].getTime():new Date(ins[j][1]).getTime();
    if (it>since && it<=until) insertions.push({datetime:fmtDT(ins[j][1]),
      product:String(ins[j][2]||''), row:Number(ins[j][3])||'', link:String(ins[j][4]||'')});
  }
  return {sessions:sessions, insertions:insertions};
}
function markPaid(req){
  var s = auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var t = findStaff(req.staffEmail); if (!t) return {ok:false,error:'staff not found'};
  var since = lastPaymentTime(t.email), now = new Date();
  var logs = paidPeriodLogs(t.email, since, now.getTime());
  var p = payrollFor(t), c = cutoffInfo();
  var paymentId = Utilities.getUuid();
  var sh = ensureSheet('Payments',['datetime','staffEmail','periodStart','periodEnd','hours','rate','amount','paidBy','paymentId']);
  sh.appendRow([now, t.email, c.periodStartStr, c.periodEndStr,
                p.unpaidHours, t.rate, p.amountDue, s.email, paymentId]);
  var arch = archiveSheet(), rows=[];
  logs.sessions.forEach(function(x){ rows.push([paymentId, now, t.email, 'session', JSON.stringify(x)]); });
  logs.insertions.forEach(function(x){ rows.push([paymentId, now, t.email, 'insertion', JSON.stringify(x)]); });
  if (rows.length) arch.getRange(arch.getLastRow()+1, 1, rows.length, 5).setValues(rows);
  logEvent(t.email,'marked_paid','$'+p.amountDue+' for '+p.unpaidHours+'h by '+s.email+
    ' paymentId='+paymentId+' archived '+logs.sessions.length+' session(s), '+
    logs.insertions.length+' insertion(s)');
  return {ok:true, staffEmail:t.email, hours:p.unpaidHours, amount:p.amountDue,
          paymentId:paymentId, archivedSessions:logs.sessions.length,
          archivedInsertions:logs.insertions.length,
          message:'Marked paid: $'+p.amountDue+' ('+p.unpaidHours+'h) for '+t.email+
            '. Previous logs archived ('+logs.sessions.length+' sessions, '+
            logs.insertions.length+' links); new period logs start now.'};
}
function getPaymentArchive(req){
  var s = auth(req);
  var paymentId = String(req.paymentId||'').trim();
  if (!paymentId) return {ok:false,error:'paymentId required'};
  var pay = null;
  staffRows().forEach(function(x){ paymentsFor(x.email).forEach(function(p){
    if (p.paymentId===paymentId) pay = {staffEmail:x.email, p:p}; }); });
  if (!pay) return {ok:false,error:'payment not found'};
  if (s.role!=='owner' && s.email!==pay.staffEmail) return {ok:false,error:'not your payment'};
  var v = archiveSheet().getDataRange().getValues(), sessions=[], insertions=[];
  for (var i=1;i<v.length;i++) if (String(v[i][0])===paymentId){
    var detail; try { detail = JSON.parse(String(v[i][4]||'{}')); } catch(e){ detail = {raw:String(v[i][4]||'')}; }
    if (v[i][3]==='session') sessions.push(detail);
    else if (v[i][3]==='insertion') insertions.push(detail);
  }
  return {ok:true, paymentId:paymentId, staffEmail:pay.staffEmail,
    paidAt:Utilities.formatDate(new Date(pay.p.datetime),TZ,'yyyy-MM-dd HH:mm'),
    hours:pay.p.hours, amount:pay.p.amount, sessions:sessions, insertions:insertions};
}

// ===== Presence / idle / force-logout =====
function presenceSheet(){ return ensureSheet('Presence',['email','last_seen','idle_seconds','session_start']); }
function setPresence(email, idleSeconds, sessionStart){
  var sh=presenceSheet(), v=memoRange('presence', function(){ return readCols(sh, 4); });
  for (var i=1;i<v.length;i++) if (String(v[i][0]).toLowerCase()===email){
    sh.getRange(i+1,2,1,2).setValues([[new Date(), idleSeconds||0]]);
    if (sessionStart) sh.getRange(i+1,4).setValue(sessionStart);
    return;
  }
  sh.appendRow([email, new Date(), idleSeconds||0, sessionStart||'']);
}
function getPresence(email){
  var v=memoRange('presence', function(){ return readCols(presenceSheet(), 4); });
  for (var i=1;i<v.length;i++) if (String(v[i][0]).toLowerCase()===email)
    return {lastSeen:v[i][1], idleSeconds:Number(v[i][2])||0, sessionStart:v[i][3]};
  return null;
}
function openSession(email){
  var v=memoRange('sessions', function(){ return readCols(sheet('Sessions'), 6); });
  for (var i=v.length-1;i>=1;i--) if (String(v[i][0]).toLowerCase()===email && !v[i][2])
    return {row:i+1, login:v[i][1], rate:Number(v[i][4])};
  return null;
}
function fmtDT(v){
  if (!v) return '';
  var d = (v instanceof Date) ? v : new Date(v);
  return isNaN(d.getTime()) ? String(v) : Utilities.formatDate(d, TZ, 'yyyy-MM-dd HH:mm');
}
function closeOpenSessions(email, reason){
  var sh=sheet('Sessions'), v=memoRange('sessions', function(){ return readCols(sh, 6); }), closed=0;
  for (var i=1;i<v.length;i++){
    if (String(v[i][0]).toLowerCase()!==email || v[i][2]) continue;
    closeSessionRow(i+1, new Date(), reason);
    closed++;
  }
  if (closed) logEvent(email,'sessions_closed',reason+': '+closed+' open session(s)');
  return closed;
}
function closeOpenSession(email, reason){
  var o=openSession(email); if(!o) return null;
  var r=closeSessionRow(o.row, new Date(), reason);
  logEvent(email,'session_closed',reason+' '+r.hours+'h $'+r.pay+(r.capped?' (capped)':''));
  return r;
}
function heartbeat(req){
  var s=auth(req);
  var idle=Number(req.idleSeconds)||0;
  // No idle auto-logout (Edward, Dec 14) and NO cap auto-logout (Edward,
  // Dec 16): at assigned hours/day or hours/week only the paid timer stops
  // and work actions pause; session/token/presence stay logged in.
  setPresence(s.email, idle, null);
  if (s.role==='staff'){
    var block=capBlockReason(s);
    return {ok:true, cap:capInfo(s), capReached:!!block,
      timerStopped:!!block, sessionStaysLoggedIn:true,
      message:block?block.message:''};
  }
  return {ok:true, cap:null, capReached:false, timerStopped:false};
}
function presenceFor(staff, capIn){
  var p=getPresence(staff.email), o=openSession(staff.email);
  var now=Date.now(), status='Offline', lastSeenStr='', elapsed=null, startStr='';
  if (p && p.lastSeen){
    var ls=new Date(p.lastSeen).getTime();
    lastSeenStr=Utilities.formatDate(new Date(ls),TZ,'yyyy-MM-dd HH:mm:ss');
    if (o && now-ls < 180000) status = p.idleSeconds>=120 ? 'Idle ('+Math.floor(p.idleSeconds/60)+' min)' : 'Online';
    else if (o) status='Idle ('+Math.floor((now-ls)/60000)+' min)';
  }
  if (o){ var lt=(o.login instanceof Date)?o.login:new Date(o.login);
    startStr=Utilities.formatDate(lt,TZ,'yyyy-MM-dd HH:mm:ss');
    elapsed=Math.round((now-lt.getTime())/36000)/100; }
  var cap=capIn||capInfo(staff);
  if (o && cap.timerStopped && status!=='Offline')
    status += ' · timer stopped at cap — still logged in';
  return {status:status, lastSeen:lastSeenStr, sessionStart:startStr,
    elapsedHours:elapsed, actualElapsedHours:elapsed,
    timerHoursToday:Math.round(cap.timerTodayMinutes/60*100)/100,
    capReached:cap.capReached, timerStopped:cap.timerStopped,
    sessionStaysLoggedIn:!!o, cap:cap};
}
function ownerForceLogout(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var t=findStaff(req.staffEmail); if (!t) return {ok:false,error:'staff not found'};
  var closed=closeOpenSession(t.email,'force-logout by '+s.email);
  invalidateSessions(t);
  logEvent(t.email,'owner_force_logout','by '+s.email);
  return {ok:true, staffEmail:t.email, closed:closed,
          message:t.email+' logged out'+(closed?' — session closed '+closed.hours+'h, $'+closed.pay:' (no open session)')};
}

// ===== Top Performing Products (Edward, Dec 14) =====
function getTopProducts(req){
  auth(req);
  var v = trackerSheet('Post Performance').getDataRange().getValues();
  var links = {};
  trackerRows().forEach(function(r){ if (r.link) links[String(r.name).toLowerCase()] = r.link; });
  var byKey = {};
  for (var i=1;i<v.length;i++){
    var product = String(v[i][2]||'').trim(); if (!product) continue;
    var page = String(v[i][1]||''), key = product.toLowerCase()+'|'+page;
    var p = byKey[key] || (byKey[key] = {product:product, page:page, views:0, reactions:0,
      comments:0, shares:0, posts:0, postLink:'', datePosted:'',
      shopeeLink: links[product.toLowerCase()]||''});
    p.views += Number(v[i][5])||0; p.reactions += Number(v[i][6])||0;
    p.comments += Number(v[i][7])||0; p.shares += Number(v[i][8])||0; p.posts++;
    var d = (v[i][0] instanceof Date) ? Utilities.formatDate(v[i][0], TZ, 'yyyy-MM-dd') : String(v[i][0]||'');
    if (d >= p.datePosted) { p.datePosted = d; if (v[i][4]) p.postLink = String(v[i][4]); }
  }
  var top = Object.keys(byKey).map(function(k){ return byKey[k]; })
    .sort(function(a,b){ return b.views-a.views || b.reactions-a.reactions; }).slice(0,10);
  return {ok:true, top:top};
}

// ===== Video category/lane remap (Edward, Dec 14) =====
var LANES = ['GadgetBudol PH','BahayBudol PH','TalyerBudol PH','RegaloBudol PH'];
function remapLane(req){
  var s = auth(req); // staff + owner
  var capErr=guardCap(s); if (capErr) return capErr;
  var lane = String(req.lane||'').trim();
  if (LANES.indexOf(lane) < 0) return {ok:false,error:'invalid category/lane'};
  var row = Number(req.row);
  if (!row || row < 2 || Math.floor(row) !== row) return {ok:false,error:'invalid row'};
  return withClaimLock(function(){
  var sh = trackerSheet('Sheet1');
  var cells = sh.getRange(row,1,1,13).getValues()[0]; // PERF: 1 read, was 3 getValue
  var name = cells[0];
  if (!name) return {ok:false,error:'row not found'};
  var claim=claimForRow(row);
  if (claim && claim.email!==s.email)
    return {ok:false,error:'Reserved by '+claim.holder+' until '+fmtDT(claim.expiresAt)+' — cannot remap while they work on it.',claim:publicClaim(claim,s.email)};
  if (!claim && s.role!=='owner')
    return {ok:false,error:'This product is not reserved by you. Reserve your batch first — you can only remap your own reserved products.'};
  var from = String(cells[4]||'');
  if (from === lane) return {ok:true, product:name, from:from, to:lane, unchanged:true};
  sh.getRange(row,5).setValue(lane);
  var note = cells[12];
  sh.getRange(row,13).setValue((note?note+' | ':'')+'remapped by '+s.email+' '+(from||'Unassigned')+'→'+lane+' '+nowStr());
  var readBack = String(sh.getRange(row,5).getValue()||'');
  sheet('Insertions').appendRow([s.email, new Date(), name, row, 'remap: '+(from||'Unassigned')+'→'+lane]);
  logEvent(s.email,'lane_remap',name+' (row '+row+') '+(from||'Unassigned')+'→'+lane);
  invalidatePool(); // lane order in the pool snapshot changed
  return {ok:readBack===lane, product:name, from:from, to:lane, verified:readBack===lane};
  });
}


// ===== Daily/weekly cap + owner log edits (Edward, Dec 15-16, 2026) =====
// Cap follows the OWNER DASHBOARD settings per staff: paid timer max =
// assigned hours/day, weekly max = hours/week (Mon-Sun, Asia/Manila).
// At the cap ONLY the timer stops + work actions pause (reserve/insert/
// remap/skip/dispute). Staff MAY stay logged in / log in again; session,
// token and presence are never auto-closed/invalidated by the cap, and
// Sessions.logout records the ACTUAL logout when they finally log out.
// Next daily timer starts after 12:01 AM next day Manila; next weekly
// timer after 12:01 AM next Monday. Owner can edit logs:
// deduct/add minutes per staff per day (reason required, audited) and
// edit a session's duration. Pay = clamp(min(raw,dailyCap)+adjustment,
// 0, dailyCap), then allocated within the weekly cap chronologically.
function dailyCapMinutes(staff){
  var h=Number(staff && staff.hrsDay);
  return isNaN(h) ? 120 : Math.max(0, Math.round(h*60));
}
function weeklyCapMinutes(staff){
  var h=Number(staff && staff.hrsWeek);
  return isNaN(h) ? 600 : Math.max(0, Math.round(h*60));
}
function manilaDateStr(d){ return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function manilaTimeStr(d){ return Utilities.formatDate(d, TZ, 'HH:mm:ss'); }
function dateStrToUTCms(ds){ var p=ds.split('-'); return Date.UTC(+p[0],+p[1]-1,+p[2]); }
function addDaysStr(ds,n){
  var d=new Date(dateStrToUTCms(ds)+n*86400000), p=function(x){return ('0'+x).slice(-2);};
  return d.getUTCFullYear()+'-'+p(d.getUTCMonth()+1)+'-'+p(d.getUTCDate());
}
function weekStartStr(ds){ // Monday of the week containing ds
  var dow=new Date(dateStrToUTCms(ds)).getUTCDay(); // 0 Sun..6 Sat
  return addDaysStr(ds, -((dow+6)%7));
}
function manilaDayStartMs(ds){ return dateStrToUTCms(ds)-8*3600000; } // Manila=UTC+8
function sessionSegments(loginD, endD, storedMinutes){
  // Split [login,end] into Manila-day segments. Closed stored minutes =
  // paid-timer minutes: allocate CHRONOLOGICALLY from login (timer stops
  // at cap/edit limit; later stayed-logged-in time earns 0), never
  // proportionally across midnight. Stored > actual (owner edit up)
  // scales proportionally.
  var totalMin=Math.max(0,(endD-loginD)/60000), segs=[];
  if (!(totalMin>0)) return segs;
  var stored=(storedMinutes===null||storedMinutes===undefined)?null:Math.max(0,storedMinutes);
  var scale=(stored===null||stored<=totalMin)?1:stored/totalMin;
  var remaining=stored, cur=loginD.getTime();
  while (cur<endD.getTime()){
    var ds=manilaDateStr(new Date(cur));
    var nextMidnight=manilaDayStartMs(addDaysStr(ds,1));
    var segEnd=Math.min(endD.getTime(), nextMidnight);
    var mins=(segEnd-cur)/60000*scale;
    if (stored!==null && stored<=totalMin){ mins=Math.min(mins,remaining); remaining-=mins; }
    segs.push({date:ds, minutes:mins, startMs:cur, endMs:segEnd});
    cur=segEnd;
  }
  return segs;
}
function sessionRows(email){
  var sh=sheet('Sessions');
  var v=sh.getRange(1,1,Math.max(1,sh.getLastRow()),6).getValues(), out=[];
  for (var i=1;i<v.length;i++) if (String(v[i][0]).toLowerCase()===email){
    var login=(v[i][1] instanceof Date)?v[i][1]:new Date(v[i][1]);
    var open=!v[i][2];
    var logout=open?null:((v[i][2] instanceof Date)?v[i][2]:new Date(v[i][2]));
    out.push({sheetRow:i+1,email:email,login:login,logout:logout,open:open,
      hours:Number(v[i][3])||0,rate:Number(v[i][4])||0,pay:Number(v[i][5])||0});
  }
  return out;
}
function rawMinutesByDay(email, includeOpen, now){
  now=now||new Date();
  var map={};
  sessionRows(email).forEach(function(sr){
    if (sr.open && !includeOpen) return;
    var end=sr.open?now:sr.logout;
    var stored=sr.open?null:sr.hours*60;
    sessionSegments(sr.login,end,stored).forEach(function(seg){
      map[seg.date]=(map[seg.date]||0)+seg.minutes; });
  });
  return map;
}
function adjustmentsSheet(){
  return ensureSheet('LogAdjustments',['datetime','staffEmail','date','minutes','reason','adjustedBy','id']);
}
function adjustmentsFor(email, sinceMs){
  var sh=adjustmentsSheet();
  var v=sh.getRange(1,1,Math.max(1,sh.getLastRow()),7).getValues(), out=[];
  for (var i=1;i<v.length;i++) if (String(v[i][1]).toLowerCase()===email){
    var dt=(v[i][0] instanceof Date)?v[i][0]:new Date(v[i][0]);
    if (sinceMs && !(dt.getTime()>sinceMs)) continue;
    out.push({datetime:dt,date:String(v[i][2]).slice(0,10),
      minutes:Number(v[i][3])||0,reason:String(v[i][4]||''),by:String(v[i][5]||'')});
  }
  return out;
}
function dailyPaid(staff, sinceMs, includeOpen){
  // Paid minutes/pay per Manila day for sessions in the unpaid window
  // (closed logout > sinceMs; open included only when includeOpen).
  // Adjustment applies only if recorded after sinceMs (before payday).
  var capD=dailyCapMinutes(staff), capW=weeklyCapMinutes(staff), now=new Date();
  var days={}, sessionPaid={};
  function dayRec(date){ return days[date]||(days[date]={date:date,rawMinutes:0,
    adjMinutes:0,paidMinutes:0,pay:0,rateMin:0,rateWeighted:0,parts:[]}); }
  sessionRows(staff.email).forEach(function(sr){
    if (sr.open && !includeOpen) return;
    if (!sr.open && sinceMs && !(sr.logout.getTime()>sinceMs)) return;
    var end=sr.open?now:sr.logout, stored=sr.open?null:sr.hours*60;
    var rate=sr.rate||staff.rate||0;
    sessionSegments(sr.login,end,stored).forEach(function(seg){
      var d=dayRec(seg.date);
      d.rawMinutes+=seg.minutes;
      d.parts.push({sheetRow:sr.sheetRow,minutes:seg.minutes,rate:rate,open:sr.open});
    });
  });
  adjustmentsFor(staff.email, sinceMs||0).forEach(function(a){
    if (days[a.date]) days[a.date].adjMinutes+=a.minutes;
    else if (a.minutes>0){ var d=dayRec(a.date); d.adjMinutes+=a.minutes;
      d.parts.push({sheetRow:0,minutes:0,rate:staff.rate||0,open:false}); }
    // negative adjustment on a day with no unpaid sessions: no-op here
    // (already-paid day); it is still in the audit log.
  });
  var dates=Object.keys(days).sort(), weekUsed={};
  dates.forEach(function(date){
    var d=days[date];
    var paid=Math.max(0,Math.min(capD, Math.min(d.rawMinutes,capD)+d.adjMinutes));
    var wk=weekStartStr(date), used=weekUsed[wk]||0;
    paid=Math.max(0,Math.min(paid, capW-used));
    weekUsed[wk]=used+paid;
    d.paidMinutes=paid;
    // Allocate paid minutes to session parts proportionally (rate-weighted pay).
    var rawTotal=d.parts.reduce(function(a,p){return a+p.minutes;},0);
    d.parts.forEach(function(p){
      var share=rawTotal>0 ? paid*(p.minutes/rawTotal)
        : (p.sheetRow===0?paid:0);
      if (p.sheetRow){
        var sp=sessionPaid[p.sheetRow]||(sessionPaid[p.sheetRow]={paidMinutes:0,pay:0});
        sp.paidMinutes+=share; sp.pay+=share/60*p.rate;
      }
      d.pay+=share/60*p.rate;
    });
    d.pay=Math.round(d.pay*100)/100;
  });
  var totalPaid=0,totalPay=0;
  dates.forEach(function(date){ totalPaid+=days[date].paidMinutes; totalPay+=days[date].pay; });
  return {days:days,sessionPaid:sessionPaid,
    totalPaidMinutes:Math.round(totalPaid*100)/100,
    totalPay:Math.round(totalPay*100)/100};
}
function capInfo(staff){
  var now=new Date(), today=manilaDateStr(now), wk=weekStartStr(today);
  var raw=rawMinutesByDay(staff.email,true,now);
  var todayRaw=Math.round((raw[today]||0)*10)/10, weekRaw=0;
  for (var i=0;i<7;i++) weekRaw+=raw[addDaysStr(wk,i)]||0;
  weekRaw=Math.round(weekRaw*10)/10;
  var capD=dailyCapMinutes(staff), capW=weeklyCapMinutes(staff);
  // Paid TIMER minutes from chronological daily/weekly allocation
  // (dailyPaid): stayed-logged-in actual elapsed beyond cap / overnight
  // must NOT consume today's or this week's timer.
  var paid=dailyPaid(staff,0,true).days;
  var timerToday=paid[today]?Math.round(paid[today].paidMinutes*10)/10:0;
  var timerWeek=0;
  for (var j=0;j<7;j++){ var pd=paid[addDaysStr(wk,j)]; if(pd) timerWeek+=pd.paidMinutes; }
  timerWeek=Math.round(timerWeek*10)/10;
  var yest=addDaysStr(today,-1);
  var yesterdayTimer=paid[yest]?Math.round(paid[yest].paidMinutes*10)/10:0;
  var reached=timerToday>=capD||timerWeek>=capW;
  return {date:today,weekStart:wk,dailyCapMinutes:capD,weeklyCapMinutes:capW,
    // todayMinutes/weekMinutes = paid TIMER minutes (stops at assigned cap);
    // actual* = stayed-logged-in elapsed incl. beyond cap.
    todayMinutes:timerToday,weekMinutes:timerWeek,
    timerTodayMinutes:timerToday,timerWeekMinutes:timerWeek,
    actualTodayMinutes:todayRaw,actualWeekMinutes:weekRaw,
    yesterdayTimerMinutes:yesterdayTimer,
    yesterdayActualMinutes:Math.round((raw[yest]||0)*10)/10,
    yesterdayCapReached:(raw[yest]||0)>=capD,
    remainingTodayMinutes:Math.max(0,Math.round((capD-timerToday)*10)/10),
    remainingWeekMinutes:Math.max(0,Math.round((capW-timerWeek)*10)/10),
    remainingMinutes:Math.max(0,Math.round(Math.min(capD-timerToday,capW-timerWeek)*10)/10),
    dailyReached:timerToday>=capD,weeklyReached:timerWeek>=capW,
    capReached:reached,timerStopped:reached,actionsBlocked:reached,
    sessionStaysLoggedIn:true};
}
function capMessage(staff, kind, cap){
  var today=manilaDateStr(new Date());
  if (kind==='weekly')
    return 'Weekly limit reached ('+(cap.weeklyCapMinutes/60)+'h this week). Your timer has stopped at your assigned hours — you may stay logged in, but work actions are paused. '+
      'Next timer can start after 12:01 AM on Monday '+addDaysStr(cap.weekStart,7)+' (Philippine time).';
  return 'Daily limit reached ('+(cap.dailyCapMinutes/60)+'h today). Your timer has stopped at your assigned hours — you may stay logged in, but work actions are paused. '+
    'Next timer can start after 12:01 AM tomorrow '+addDaysStr(today,1)+' (Philippine time).';
}
function capBlockReason(staff){
  // Returns {message,cap} if WORK ACTIONS are paused at cap. Never closes
  // the session or invalidates the token (Edward, Dec 16).
  var now=new Date(), cap=capInfo(staff), today=cap.date;
  var earlyMorning = manilaTimeStr(now) < '00:01:00';
  if (earlyMorning && !cap.dailyReached){
    // Yesterday capped: next hours only after 12:01 AM today.
    if (cap.yesterdayCapReached)
      return {message:'Daily limit was reached yesterday. Your timer is stopped — you may stay logged in, but work actions resume after 12:01 AM today (Philippine time).',cap:cap};
  }
  if (!cap.dailyReached && !cap.weeklyReached) return null;
  return {message:capMessage(staff, cap.weeklyReached&&!cap.dailyReached?'weekly':'daily', cap),
          cap:capInfo(staff)};
}
function guardCap(s){
  if (s.role!=='staff') return null;
  var block=capBlockReason(s);
  if (!block) return null;
  logEvent(s.email,'cap_blocked_action',block.message);
  // No invalidateSessions / session close: staff stays logged in.
  return {ok:false,error:block.message,capReached:true,timerStopped:true,
    sessionStaysLoggedIn:true,cap:block.cap};
}
function closeSessionRow(sheetRow, outDate, reason){
  var sh=sheet('Sessions');
  var v=sh.getRange(sheetRow,1,1,6).getValues()[0];
  var email=String(v[0]).toLowerCase();
  var login=(v[1] instanceof Date)?v[1]:new Date(v[1]);
  var staff=findStaff(email)||{email:email,rate:Number(v[4])||0,hrsDay:2,hrsWeek:10};
  var rate=Number(v[4])||staff.rate||0;
  var capD=dailyCapMinutes(staff), capW=weeklyCapMinutes(staff);
  // Other sessions' raw minutes per day/week (this row excluded).
  var otherDay={}, otherWeek={};
  sessionRows(email).forEach(function(sr){
    if (sr.sheetRow===sheetRow || sr.open) return;
    sessionSegments(sr.login,sr.logout,sr.hours*60).forEach(function(seg){
      otherDay[seg.date]=(otherDay[seg.date]||0)+seg.minutes;
      var wk=weekStartStr(seg.date);
      otherWeek[wk]=(otherWeek[wk]||0)+seg.minutes;
    });
  });
  var allowed=0, capped=false, capMoment=null, usedDay={}, usedWeek={};
  sessionSegments(login,outDate,null).forEach(function(seg){
    var wk=weekStartStr(seg.date);
    var roomD=capD-(otherDay[seg.date]||0)-(usedDay[seg.date]||0);
    var roomW=capW-(otherWeek[wk]||0)-(usedWeek[wk]||0);
    var allow=Math.max(0,Math.min(seg.minutes,roomD,roomW));
    if (allow<seg.minutes-0.001 && !capMoment)
      capMoment=new Date(seg.startMs+allow*60000);
    if (allow<seg.minutes-0.001) capped=true;
    usedDay[seg.date]=(usedDay[seg.date]||0)+allow;
    usedWeek[wk]=(usedWeek[wk]||0)+allow;
    allowed+=allow;
  });
  var hours=Math.round(allowed/60*100)/100;
  var pay=Math.round(hours*rate*100)/100;
  // Sessions.logout = ACTUAL logout (staff may have stayed logged in long
  // past cap); hours/pay = paid timer only, stopped at assigned cap.
  var logoutAt=outDate;
  sh.getRange(sheetRow,3,1,4).setValues([[logoutAt,hours,rate,pay]]);
  if (capped) logEvent(email,'session_capped',(reason||'')+' timer stored '+hours+'h (cap '+
    (capD/60)+'h/day, '+(capW/60)+'h/week); stayed logged in until actual logout '+fmtDT(logoutAt)+
    (capMoment?'; timer stopped '+fmtDT(capMoment):''));
  return {hours:hours,pay:pay,capped:capped,timerStopped:capped,
    timerStoppedAt:capMoment?fmtDT(capMoment):'',logout:fmtDT(logoutAt)};
}
function ownerAdjustLog(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var t=findStaff(req.staffEmail);
  if (!t||t.role!=='staff') return {ok:false,error:'staff not found'};
  var date=String(req.date||manilaDateStr(new Date())).slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return {ok:false,error:'invalid date (yyyy-MM-dd)'};
  var minutes;
  if (req.minutes!==undefined && req.minutes!=='') minutes=Math.round(Number(req.minutes));
  else minutes=(req.mode==='add'?1:-1)*
    (Math.round(Number(req.hours)||0)*60+Math.round(Number(req.mins)||0));
  if (!minutes || isNaN(minutes) || Math.abs(minutes)>480)
    return {ok:false,error:'enter hours/minutes to deduct or add (max 8h per adjustment)'};
  var reason=String(req.reason||'').trim();
  if (!reason) return {ok:false,error:'reason is required for log edits'};
  var id=Utilities.getUuid();
  adjustmentsSheet().appendRow([new Date(),t.email,date,minutes,reason,s.email,id]);
  logEvent(t.email,'log_adjusted',(minutes<0?'deducted ':'added ')+Math.abs(minutes)+
    ' min for '+date+' by '+s.email+': '+reason);
  var staff=findStaff(t.email);
  return {ok:true,staffEmail:t.email,date:date,minutes:minutes,
    payroll:payrollFor(staff),cap:capInfo(staff),
    message:(minutes<0?'Deducted ':'Added ')+Math.abs(minutes)+' minute(s) '+
      (minutes<0?'from ':'to ')+t.email+' log for '+date+'. Pay updated.'};
}
function ownerEditSession(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var row=Number(req.sessionRow);
  if (!row||row<2) return {ok:false,error:'invalid session row'};
  var reason=String(req.reason||'').trim();
  if (!reason) return {ok:false,error:'reason is required for log edits'};
  var minutes=Math.round(Number(req.hours)||0)*60+Math.round(Number(req.mins)||0);
  if (req.minutes!==undefined&&req.minutes!=='') minutes=Math.round(Number(req.minutes));
  if (isNaN(minutes)||minutes<0||minutes>720)
    return {ok:false,error:'session duration must be 0 to 12 hours'};
  var sh=sheet('Sessions'), v=sh.getRange(row,1,1,6).getValues()[0];
  var email=String(v[0]).toLowerCase(), t=findStaff(email);
  if (!t) return {ok:false,error:'session staff not found'};
  if (!v[2]) return {ok:false,error:'session is still open — log them out first, then edit'};
  var oldHours=Number(v[3])||0, rate=Number(v[4])||t.rate||0;
  var hours=Math.round(minutes/60*100)/100, pay=Math.round(hours*rate*100)/100;
  sh.getRange(row,4,1,3).setValues([[hours,rate,pay]]);
  logEvent(email,'session_edited','row '+row+' '+oldHours+'h -> '+hours+'h by '+s.email+': '+reason);
  return {ok:true,staffEmail:email,sessionRow:row,oldHours:oldHours,hours:hours,pay:pay,
    payroll:payrollFor(t),
    message:'Session edited: '+email+' '+oldHours+'h → '+hours+'h (pay capped per day/week settings).'};
}
function welcomeEmailBody_(staffName, staffEmail, tempPassword, ownerName){
  return 'Hello '+staffName+',\n\n'+
    'Your staff dashboard is ready.\n\n'+
    'Dashboard: https://cadlumedward.github.io/staff/\n'+
    'Username: '+staffEmail+'\n'+
    'Temporary password: '+tempPassword+'\n\n'+
    'Steps:\n'+
    '1. Open the dashboard link and choose your workspace (Edward or REM).\n'+
    '2. Log in with the username and temporary password above.\n'+
    '3. You will be asked to set a new password. Enter the temporary password as the current password, then choose a new password of 8 or more characters.\n'+
    '4. If you forget your password later, tap Forgot password on the login screen. A 6-digit code is emailed to this address and expires in 15 minutes.\n\n'+
    'Do not share this email or your password. If you did not expect this message, tell your workspace owner.\n\n'+
    '— '+ownerName;
}
function randomTempPassword_(){
  var chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789', temp='';
  for (var i=0;i<12;i++) temp+=chars[Math.floor(Math.random()*chars.length)];
  return temp;
}
function staffDisplayName_(s){ return (s && s.name) ? s.name : holderName(s && s.email); }
/**
 * Owner-only when called from the dashboard. From the Apps Script editor,
 * run sendWelcomeEmails(true) first. dryRun defaults to true.
 * dryRun true: log names only, send nothing, change no passwords.
 */
function sendWelcomeEmails(dryRun){
  if (dryRun !== false) dryRun = true;
  var ownerName='Workspace Owner';
  try{
    var owners=staffRows().filter(function(x){return x.role==='owner';});
    if (owners.length) ownerName=staffDisplayName_(owners[0]);
  }catch(e){}
  var staff=staffRows().filter(function(x){return x.role==='staff';});
  var names=staff.map(staffDisplayName_);
  if (dryRun){
    Logger.log('sendWelcomeEmails dryRun: would email '+names.length+' staff: '+names.join(', '));
    return {ok:true, dryRun:true, count:names.length, names:names};
  }
  var sent=[];
  staff.forEach(function(s){
    var temp=randomTempPassword_();
    setPassword(s, temp, true);
    MailApp.sendEmail(s.email, 'Your staff dashboard login',
      welcomeEmailBody_(staffDisplayName_(s), s.email, temp, ownerName));
    sent.push(staffDisplayName_(s));
  });
  logEvent('','welcome_emails_sent', sent.length+' staff');
  return {ok:true, dryRun:false, count:sent.length, names:sent};
}
function ownerSendWelcomeEmails(req){
  var s=auth(req); if (s.role!=='owner') return {ok:false,error:'owner only'};
  var dryRun=!(req && (req.dryRun===false || req.dryRun==='false'));
  return sendWelcomeEmails(dryRun);
}
