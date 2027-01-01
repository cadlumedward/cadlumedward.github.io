(function (root) {
  var PROJECTS = [
    { id: "Business CWC", aliases: ["multicam plus cwc", "mc+cwc", "mc + cwc", "multicam and cwc", "business cwc", "cwc"] },
    { id: "Ego Exo", aliases: ["ego exo", "ego-exo", "egoexo", "ego"] },
    { id: "Home External", aliases: ["home external", "home-external"] },
    { id: "Bakugo", aliases: ["bakugo"] },
    { id: "Mono", aliases: ["mono"] },
    { id: "Multicam", aliases: ["business multicam", "multicam", "multi cam", "mc"] }
  ];

  var P0_BY_LANE = {
    "Multicam": ["Children in Frame", "Illegal Substance/Activity", "NSFW", "Other", "Violent / Gory Imagery", "Image Quality", "Excessive Shaking", "Bad Lighting", "Camera Broken", "Camera Covered", "Tripod / Non Headmount", "Screen recording", "AI Generated", "Device Usage", "Fake Task", "Inactivity / Test Video", "PII", "General"],
    "Business CWC": ["Children in Frame", "Illegal Substance/Activity", "NSFW", "Other", "Violent / Gory Imagery", "Image Quality", "Excessive Shaking", "Bad Lighting", "Camera Broken", "Camera Covered", "Tripod / Non Headmount", "Screen recording", "AI Generated", "Device Usage", "Fake Task", "Inactivity / Test Video", "PII", "General"],
    "Mono": ["Children in Frame", "Illegal Substance/Activity", "NSFW", "Other", "Violent / Gory Imagery", "Image Quality", "Excessive Shaking", "Bad Lighting", "Camera Broken", "Camera Covered", "Tripod / Non Headmount", "Screen recording", "AI Generated", "Device Usage", "Fake Task", "Inactivity / Test Video", "PII", "General"],
    "Ego Exo": ["Bad Task / No Movement", "Repetitive Task", "Non Sensical", "Unethical Behavior", "Device Usage", "Image Quality", "No animals allowed", "Camera not set properly", "Inactivity", "Camera Covered", "Fake Task", "Going outside the box or scene area", "Hitting a tripod or any exo camera shaking", "Broken Hardware", "General"],
    "Home External": ["Fake Task", "Wrong Task", "Inactivity/Test Video", "Low efficiency/Productivity", "Oversaturated Task", "Not Home", "PII", "Children in Frame", "No goal progress", "Device usage", "NSFW", "Hands not in frame", "Violent Gory/ Imagery", "Animal Interaction", "Illegal Substance/Activity", "Camera Covered/Obstructed", "Tripod/non-headmount", "Wrong Camera Orientation", "Dirty Lens", "General"],
    "Bakugo": ["Task Match", "Quality Bar", "Fake Task", "Wrong Task", "Inactivity/Test Video", "PII", "Children in Frame", "Device usage", "NSFW", "General"]
  };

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
    if (/\bgeneral\b/.test(t)) return "General";
    var list = P0_BY_LANE[lane] || [];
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
      ["inactivity", lane === "Ego Exo" ? "Inactivity" : (lane === "Home External" || lane === "Bakugo" ? "Inactivity/Test Video" : "Inactivity / Test Video")],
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
    P0_BY_LANE: P0_BY_LANE,
    parseSlots: parseSlots,
    matchProject: matchProject,
    matchP0: matchP0,
    detectCommand: detectCommand,
    detectLanguage: detectLanguage,
    p0Examples: p0Examples,
    looksLikeQuestion: looksLikeQuestion
  };
})(typeof window !== "undefined" ? window : globalThis);
