(function (root) {
  var PROJECTS = [
    { id: "Business CWC", aliases: ["multicam plus cwc", "mc+cwc", "mc + cwc", "multicam and cwc", "business cwc", "cwc"] },
    { id: "Ego Exo", aliases: ["ego exo", "ego-exo", "egoexo", "ego"] },
    { id: "Home External", aliases: ["home external", "home-external"] },
    { id: "Bakugo", aliases: ["bakugo"] },
    { id: "Mono", aliases: ["mono"] },
    { id: "Multicam", aliases: ["business multicam", "multicam", "multi cam", "mc"] }
  ];

  var DISPUTE_TYPES = [
    { id: "business", label: "Business AutoQA Dispute" },
    { id: "home", label: "Home External Partner Dispute (Bakugo)" },
    { id: "workspace", label: "Workspace Dispute (not available yet)", disabled: true }
  ];
  var LANES_BY_DISPUTE = {
    business: ["Multicam", "Multicam + CWC", "Ego Exo", "Mono"],
    home: ["Mono"]
  };
  var P0_BUSINESS = ["Wrist Camera Palm Not Visible", "Bad Angle", "Blurry Lens / Defocus", "Oversaturated Task", "Fake Task", "Violent/Gory Imagery", "Camera Dark", "Device Usage", "Children in Frame", "Bad Lighting", "Inactivity and Test Video", "Side Camera Unusable", "Umi Gripper Tags Not Visible", "NSFW", "Unethical"];
  var P0_HOME = ["Fake Task", "Wrong Task", "Low Efficiency Or Productivity", "Inactivity and Test Video", "Not Home", "Oversaturated Task", "No Goal Progress", "Children in Frame"];
  var ALL_REASONS = "All reasons / not sure";

  var P0_BY_LANE = {
    "Multicam": P0_BUSINESS.concat([ALL_REASONS]),
    "Business CWC": P0_BUSINESS.concat([ALL_REASONS]),
    "Multicam + CWC": P0_BUSINESS.concat([ALL_REASONS]),
    "Mono": P0_BUSINESS.concat([ALL_REASONS]),
    "Ego Exo": P0_BUSINESS.concat([ALL_REASONS]),
    "Home External": P0_HOME.concat([ALL_REASONS]),
    "Bakugo": P0_HOME.concat([ALL_REASONS])
  };

  function p0For(disputeType) {
    return (disputeType === "home" ? P0_HOME : P0_BUSINESS).concat([ALL_REASONS]);
  }

  function laneKey(disputeType, lane) {
    if (disputeType === "home") return "Bakugo";
    if (lane === "Multicam + CWC") return "Business CWC";
    return lane;
  }

  var COMMANDS = [
    { id: "change_project", re: /\b(change project|ibang project|switch project|different project)\b/i },
    { id: "change_p0", re: /\b(change p0|change p0 lane|ibang p0|switch p0)\b/i },
    { id: "repeat", re: /\b(repeat|ulitin|say that again|repeat that)\b/i },
    { id: "stop_talking", re: /\b(stop talking|tumigil|stop speaking)\b/i },
    { id: "pause", re: /\b(pause|hintay|stand by|standby)\b/i },
    { id: "resume", re: /\b(resume|nexus[, ]+continue|tuloy|continue)\b/i },
    { id: "end", re: /\b(end session|next user|salamat[, ]+tapos na|tapos na|goodbye|that's all)\b/i },
    { id: "ticket", re: /\b(create a ticket|create ticket|gumawa ng ticket|suggestion|i'?m blocked|i am blocked|blocker)\b/i },
    { id: "english", re: /\b(speak english|english please|in english|^english$)\b/i },
    { id: "tagalog", re: /\b(speak tagalog|tagalog please|tagalog tayo|filipino|^tagalog$|^filipino$)\b/i },
    { id: "instruction", re: /\b(nexus[, ]+new instruction|new instruction|owner instruction)\b/i },
    { id: "yes", re: /^(yes|yeah|yep|oo|sige|confirm|please do)\b/i },
    { id: "no", re: /^(no|nope|hindi|huwag|cancel)\b/i }
  ];

  function norm(s) {
    return String(s || "").toLowerCase().replace(/[^\w\s+\-\/]/g, " ").replace(/\s+/g, " ").trim();
  }

  function detectLanguage(text, locale) {
    var t = " " + norm(text) + " ";
    var markers = [" ang ", " ng ", " mga ", " ba ", " po ", " opo ", " hindi ", " kailangan ", " paano ", " bakit ", " saan ", " yung ", " naman ", " ako ", " ko ", " mo ", " ito ", " yan ", " ulitin ", " tumigil ", " tuloy ", " salamat "];
    var hits = 0;
    for (var i = 0; i < markers.length; i++) if (t.indexOf(markers[i]) >= 0) hits++;
    var hasEn = /\b(the|what|when|should|need|timestamp|frame|ticket)\b/i.test(text);
    if (hits && hasEn) return "tl-en";
    if (hits || (locale && locale.indexOf("fil") === 0)) return hits ? "tl" : (locale && locale.indexOf("fil") === 0 ? "tl" : "en");
    return "en";
  }

  function matchProject(text) {
    var t = norm(text);
    if (!t) return { project: null, businessOnly: false };
    if (/\bbusiness\b/.test(t) && !/(multicam|cwc|mono|ego|mc)/.test(t)) {
      return { project: null, businessOnly: true };
    }
    for (var i = 0; i < PROJECTS.length; i++) {
      var aliases = PROJECTS[i].aliases.slice().sort(function (a, b) { return b.length - a.length; });
      for (var j = 0; j < aliases.length; j++) {
        var a = aliases[j];
        var re = new RegExp("(^|\\s)" + a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s|$)", "i");
        if (re.test(t)) return { project: PROJECTS[i].id, businessOnly: false };
      }
    }
    return { project: null, businessOnly: false };
  }

  function matchP0(text, lane) {
    var t = norm(text);
    if (!t) return null;
    if (/\ball reasons\b|\bnot sure\b/.test(t)) return ALL_REASONS;
    var list = P0_BY_LANE[lane] || P0_BUSINESS.concat([ALL_REASONS]);
    var best = null, bestLen = 0;
    for (var i = 0; i < list.length; i++) {
      var name = list[i];
      var n = norm(name);
      if (n && t.indexOf(n) >= 0 && n.length > bestLen) {
        best = name;
        bestLen = n.length;
      }
    }
    if (best) return best;
    var extras = [
      ["children in frame", "Children in Frame"],
      ["child in frame", "Children in Frame"],
      ["device usage", "Device Usage"],
      ["inactivity", "Inactivity and Test Video"],
      ["bad angle", "Bad Angle"],
      ["blurry", "Blurry Lens / Defocus"],
      ["wrist", "Wrist Camera Palm Not Visible"],
      ["dirty lens", "Dirty Lens"],
      ["camera covered", lane === "Home External" ? "Camera Covered/Obstructed" : "Camera Covered"],
      ["pii", "PII"]
    ];
    for (var k = 0; k < extras.length; k++) {
      if (t.indexOf(extras[k][0]) >= 0) return extras[k][1];
    }
    return null;
  }

  function detectCommand(text) {
    var t = String(text || "").trim();
    for (var i = 0; i < COMMANDS.length; i++) {
      if (COMMANDS[i].re.test(t)) return COMMANDS[i].id;
    }
    return null;
  }

  function looksLikeQuestion(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    if (/\?$/.test(t)) return true;
    return /\b(what|when|where|why|how|do i|should i|kailangan|paano|ano|bakit|need a|timestamp)\b/i.test(t);
  }

  function parseSlots(text, currentLane) {
    var command = detectCommand(text);
    var proj = matchProject(text);
    var p0 = matchP0(text, proj.project || currentLane);
    var question = null;
    if (looksLikeQuestion(text) && command !== "ticket" && command !== "instruction") question = String(text).trim();
    return {
      command: command,
      project: proj.project,
      businessOnly: proj.businessOnly,
      p0: p0,
      question: question,
      language: detectLanguage(text),
      raw: String(text || "").trim()
    };
  }

  function p0Examples(lane) {
    var list = (P0_BY_LANE[lane] || []).filter(function (x) { return x !== "General"; });
    return list.slice(0, 4);
  }

  root.AutoQAParse = {
    PROJECTS: PROJECTS,
    DISPUTE_TYPES: DISPUTE_TYPES,
    LANES_BY_DISPUTE: LANES_BY_DISPUTE,
    P0_BUSINESS: P0_BUSINESS,
    P0_HOME: P0_HOME,
    ALL_REASONS: ALL_REASONS,
    P0_BY_LANE: P0_BY_LANE,
    p0For: p0For,
    laneKey: laneKey,
    parseSlots: parseSlots,
    matchProject: matchProject,
    matchP0: matchP0,
    detectCommand: detectCommand,
    detectLanguage: detectLanguage,
    p0Examples: p0Examples,
    looksLikeQuestion: looksLikeQuestion
  };
})(typeof window !== "undefined" ? window : globalThis);
