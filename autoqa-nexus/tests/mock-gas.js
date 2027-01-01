function createMockGas(opts) {
  opts = opts || {};
  const sheets = {};
  const cache = {};
  const props = Object.assign({
    SPREADSHEET_ID: "sheet-1",
    GUIDELINES_DOC_ID: "doc-1",
    OWNER_EMAIL: "owner@example.com",
    TEAM_ALLOWLIST: "reviewer@example.com,owner@example.com",
    SESSION_SECRET: "test-secret",
    AI_ENABLED: "false"
  }, opts.props || {});

  function makeSheet(name, headers) {
    const rows = [headers.slice()];
    return {
      name,
      rows,
      getLastColumn() { return rows[0] ? rows[0].length : 0; },
      getLastRow() { return rows.length; },
      getRange(r, c, nr, nc) {
        nr = nr || 1; nc = nc || 1;
        return {
          getValues() {
            const out = [];
            for (let i = 0; i < nr; i++) {
              const row = [];
              for (let j = 0; j < nc; j++) row.push((rows[r - 1 + i] || [])[c - 1 + j] || "");
              out.push(row);
            }
            return out;
          },
          setValues(vals) {
            for (let i = 0; i < vals.length; i++) {
              rows[r - 1 + i] = rows[r - 1 + i] || [];
              for (let j = 0; j < vals[i].length; j++) rows[r - 1 + i][c - 1 + j] = vals[i][j];
            }
          },
          setValue(v) {
            rows[r - 1] = rows[r - 1] || [];
            rows[r - 1][c - 1] = v;
          }
        };
      },
      appendRow(row) { rows.push(row.slice()); }
    };
  }

  const Q = ["question_id","timestamp_ph","session_id","request_id","asker","project","project_lane","p0_lane","original_language","original_question","question_en","answer_en","answer_spoken","spoken_language","confidence","confidence_score","answer_mode","source_citations","guidelines_version","audit_status","related_ticket_id","episode_id","dispute_submitted_at","dispute_due_at","cutoff_date","is_test","dispute_type","lane","p0_reason"];
  const T = ["ticket_id","timestamp_ph","updated_at_ph","session_id","request_id","asker","project","project_lane","p0_lane","ticket_type","severity","original_language","original_description","description_en","suggested_improvement_en","episode_id","related_question_id","status","assignee","resolution_en","resolved_at_ph","is_test","dispute_type","lane","p0_reason"];
  const A = ["audit_id","timestamp_ph","question_id","auditor","verdict","grounding_score","lane_correct","translation_correct","findings_en","corrected_answer_en","guidelines_version","action_taken","is_test"];
  const I = ["instruction_id","timestamp_ph","session_id","request_id","author","project_id","scope","original_language","original_instruction","instruction_en","brain_sources","routing_status","result_en","is_test"];
  sheets.Questions = makeSheet("Questions", Q);
  sheets.Tickets = makeSheet("Tickets", T);
  sheets.Audit = makeSheet("Audit", A);
  sheets.Instructions = makeSheet("Instructions", I);

  const tabs = opts.tabs || [
    { title: "Daily Operational logs", text: "Shared daily workflow notes for every lane." },
    { title: "Mono/MC/Insta 360", text: "Children in Frame requires a timestamp on Multicam and Mono lanes.\n\nDevice Usage is a P0 for Mono." },
    { title: "Business P0 dropdown", text: "Bad Angle | Main Cam Bad Angle\nSide Camera Unusable | Side Camera Unusable" },
    { title: "Home External AutoQA Guidelines", text: "Home External inactivity is idle for 10 seconds or more." },
    { title: "EGO EXO", text: "Ego Exo inactivity is 50 percent or more of the video. Preview not complete, do not review yet." },
    { title: "Bakugo Home External", text: "Bakugo task H1.1 laundry must match the exact task named on the card." },
    { title: "Workspace Dispute", text: "Workspace queue is a separate project." },
    { title: "Brand New Tab", text: "Unclassified future notes should stay in review." }
  ];

  function bodyFrom(text) {
    const paras = String(text).split("\n");
    return {
      getNumChildren() { return paras.length; },
      getChild(i) {
        return {
          getType() { return "PARAGRAPH"; },
          asText() { return { getText() { return paras[i]; } }; }
        };
      }
    };
  }

  const mails = [];
  const gas = {
    sheets,
    mails,
    cache,
    props,
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(k) { return props[k] == null ? null : String(props[k]); },
          setProperty(k, v) { props[k] = String(v); }
        };
      }
    },
    SpreadsheetApp: {
      flush() {},
      openById() {
        return {
          getSheetByName(n) { return sheets[n] || null; },
          insertSheet(n) { sheets[n] = makeSheet(n, [""]); return sheets[n]; },
          copy() { return { getId() { return "copy"; } }; }
        };
      }
    },
    DocumentApp: {
      ElementType: { PARAGRAPH: "PARAGRAPH", LIST_ITEM: "LIST_ITEM", TABLE: "TABLE" },
      openById() {
        return {
          getTabs() {
            return tabs.map((t) => ({
              getTitle() { return t.title; },
              asDocumentTab() { return { getBody() { return bodyFrom(t.text); } }; },
              getChildTabs() { return []; }
            }));
          },
          getName() { return "Guidelines"; },
          getBody() { return bodyFrom(""); }
        };
      }
    },
    DriveApp: {
      getFileById() {
        return { getLastUpdated() { return new Date("2026-12-29T00:00:00Z"); } };
      },
      getFolderById() { return { createFile() {} }; }
    },
    CacheService: {
      getScriptCache() {
        return {
          get(k) { return cache[k] == null ? null : cache[k]; },
          put(k, v) { cache[k] = String(v); },
          remove(k) { delete cache[k]; }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return { tryLock() { return !opts.lockBusy; }, waitLock() {}, releaseLock() {} };
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      formatDate(d, tz, fmt) {
        const dt = d instanceof Date ? d : new Date(d);
        const manila = new Date(dt.getTime() + 8 * 3600000);
        const y = manila.getUTCFullYear();
        const m = String(manila.getUTCMonth() + 1).padStart(2, "0");
        const day = String(manila.getUTCDate()).padStart(2, "0");
        const hh = String(manila.getUTCHours()).padStart(2, "0");
        const mm = String(manila.getUTCMinutes()).padStart(2, "0");
        const ss = String(manila.getUTCSeconds()).padStart(2, "0");
        return fmt.replace("yyyy", y).replace("MM", m).replace("dd", day).replace("HH", hh).replace("mm", mm).replace("ss", ss).replace("yyyyMMddHH", y + m + day + hh);
      },
      computeDigest(_alg, text) {
        const crypto = require("crypto");
        return Array.from(crypto.createHash("sha256").update(String(text)).digest());
      },
      computeHmacSha256Signature(text, secret) {
        const crypto = require("crypto");
        return Array.from(crypto.createHmac("sha256", String(secret)).update(String(text)).digest());
      },
      base64EncodeWebSafe(bytes) {
        return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
      },
      getUuid() { return "uuid-" + Math.random().toString(16).slice(2); }
    },
    LanguageApp: {
      calls: 0,
      translate(text, from, to) {
        gas.LanguageApp.calls += 1;
        if (opts.failTranslate) throw new Error("translate fail");
        const map = {
          "kailangan ba ng timestamp?": "do I need a timestamp?",
          "kailangan ba ng timestamp": "do I need a timestamp"
        };
        if (to === "en") return map[String(text).toLowerCase()] || ("EN:" + text);
        if (to === "tl") return "TL:" + text;
        return text;
      }
    },
    MailApp: { sendEmail(to, sub, body) { mails.push({ to, sub, body }); } },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput(s) { return { setMimeType() { return { text: s }; }, text: s }; }
    },
    UrlFetchApp: {
      fetch() { return { getResponseCode() { return 500; }, getContentText() { return "{}"; } }; }
    },
    MimeType: { PLAIN_TEXT: "text/plain" },
    console
  };
  return gas;
}

module.exports = { createMockGas };
