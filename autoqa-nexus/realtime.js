(function (root) {
  var ws = null;
  var connectedAt = 0;
  var idleTimer = 0;
  var maxTimer = 0;
  var pending = null;
  var lookupSeen = false;
  var lastCitations = [];

  function cfg() { return root.AUTOQA_CONFIG || {}; }

  function instructions(sel) {
    sel = sel || {};
    return [
      "You are the AutoQA Dispute assistant for Atlas Capture QA/QC reviewers.",
      "Be conversational and short. Mirror the reviewer: Tagalog, Taglish, or English.",
      "Let the reviewer finish. Current selection: dispute type " + (sel.dispute_type || "") + ", lane " + (sel.lane || "") + ", P0 reason " + (sel.p0_reason || "") + ".",
      "Before every substantive answer, call lookup_guidelines with the scene, dispute type, lane, and P0 reason.",
      "Ground every answer in the returned guideline excerpts and the nearest scene. Never invent a rule.",
      "If the excerpts do not cover the scene, say so and suggest filing a ticket.",
      "Use verdict wording AutoQA Correct or Submitter Right.",
      "Business lanes: add every other applicable P0. Home External/Bakugo: review only the disputed P0.",
      "Ego Exo: the guideline says do not review yet. Workspace Dispute is not available.",
      "Name the affected camera when the guideline requires it.",
      "Bad Angle maps to Main Cam Bad Angle only. A missing hand on the secondary camera is not Bad Angle by itself; check Side Camera Unusable or Wrist Palm Not Visible."
    ].join(" ");
  }

  function disconnect() {
    clearTimeout(idleTimer); clearTimeout(maxTimer);
    idleTimer = 0; maxTimer = 0;
    if (ws) { try { ws.close(); } catch (e) {} }
    ws = null;
  }

  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(disconnect, 60000);
  }

  function connect(sel) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "session.update", session: { instructions: instructions(sel) } }));
      return Promise.resolve(true);
    }
    var base = String(cfg().grokWorkerUrl || "").replace(/\/$/, "");
    if (!base) return Promise.reject(new Error("no worker"));
    return fetch(base + "/realtime/token", { method: "POST" }).then(function (res) {
      if (!res.ok) throw new Error("token " + res.status);
      return res.json();
    }).then(function (tok) {
      var secret = tok.value || (tok.client_secret && tok.client_secret.value);
      if (!secret) throw new Error("no token");
      return new Promise(function (resolve, reject) {
        ws = new WebSocket("wss://api.x.ai/v1/realtime?model=grok-voice-latest", ["xai-client-secret." + secret]);
        var opened = false;
        ws.onopen = function () {
          opened = true;
          connectedAt = Date.now();
          ws.send(JSON.stringify({
            type: "session.update",
            session: {
              voice: cfg().grokVoiceId || "eve",
              instructions: instructions(sel),
              tools: [{
                type: "function",
                name: "lookup_guidelines",
                description: "Look up the nearest AutoQA guideline excerpts for this dispute type, lane, and P0 reason. Call before every substantive answer.",
                parameters: {
                  type: "object",
                  properties: {
                    query: { type: "string" },
                    dispute_type: { type: "string" },
                    lane: { type: "string" },
                    p0_reason: { type: "string" }
                  },
                  required: ["query"]
                }
              }],
              tool_choice: "auto",
              audio: { input: { format: { type: "audio/pcm", rate: 48000 } }, output: { format: { type: "audio/pcm", rate: 48000 } } },
              turn_detection: { type: "server_vad" }
            }
          }));
          clearTimeout(maxTimer);
          maxTimer = setTimeout(disconnect, 10 * 60 * 1000);
          armIdle();
          resolve(true);
        };
        ws.onerror = function () { if (!opened) reject(new Error("socket")); };
        ws.onclose = function () { ws = null; };
        ws.onmessage = onMessage;
      });
    });
  }

  function onMessage(ev) {
    var m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    armIdle();
    if (m.type === "response.function_call_arguments.done" && m.name === "lookup_guidelines") {
      lookupSeen = true;
      var args = {};
      try { args = JSON.parse(m.arguments || "{}"); } catch (e) {}
      var sel = pending && pending.sel ? pending.sel : {};
      root.AutoQAApi.call("retrieve", {
        session_token: pending && pending.token,
        query: args.query || (pending && pending.question) || "",
        dispute_type: args.dispute_type || sel.dispute_type,
        lane: args.lane || sel.lane,
        project_lane: sel.project_lane,
        p0_reason: args.p0_reason || sel.p0_reason,
        p0_lane: sel.p0_reason
      }).then(function (res) {
        var chunks = (res && res.ok && res.data && res.data.chunks) || [];
        lastCitations = chunks.map(function (c) { return c.tab + " · " + c.section; });
        if (root.AutoQARealtime) root.AutoQARealtime.lastLookup = { args: args, chunks: chunks };
        ws.send(JSON.stringify({ type: "conversation.item.create", item: { type: "function_call_output", call_id: m.call_id, output: JSON.stringify({ chunks: chunks }) } }));
        ws.send(JSON.stringify({ type: "response.create" }));
      });
      return;
    }
    if ((m.type === "response.output_audio_transcript.done" || m.type === "response.audio_transcript.done") && m.transcript && pending) {
      pending.answer = m.transcript;
    }
    if (m.type === "response.done" && pending && pending.answer) {
      var done = pending;
      pending = null;
      done.resolve({ answer: done.answer, citations: lastCitations, lookup: lookupSeen });
    }
    if (m.type === "error" && pending) {
      var fail = pending;
      pending = null;
      fail.reject(new Error((m.error && m.error.message) || "realtime error"));
    }
  }

  function ask(question, sel, token) {
    lookupSeen = false;
    lastCitations = [];
    return connect(sel).then(function () {
      return new Promise(function (resolve, reject) {
        pending = { question: question, sel: sel, token: token, resolve: resolve, reject: reject, answer: "" };
        ws.send(JSON.stringify({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: question }] } }));
        ws.send(JSON.stringify({ type: "response.create" }));
        setTimeout(function () {
          if (pending && pending.question === question) {
            pending = null;
            reject(new Error("realtime timeout"));
          }
        }, 25000);
      });
    });
  }

  root.AutoQARealtime = {
    ask: ask,
    connect: connect,
    disconnect: disconnect,
    instructions: instructions,
    lastLookup: null
  };
})(window);
