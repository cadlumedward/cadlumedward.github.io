(function (root) {
  var Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
  var rec = null;
  var mode = "idle"; // idle | listening | thinking | speaking
  var locale = "fil-PH";
  var onFinal = null;
  var onInterim = null;
  var onError = null;
  var restartTimer = 0;
  var watchdog = 0;
  var backoff = 250;
  var held = "";
  var interimNow = "";
  var finalizeTimer = 0;
  var lastSpeechAt = 0;
  var SILENCE_MS = 2800;
  var utterHold = [];
  var speakLang = "en";
  var voicesReady = false;
  var resumeTimer = 0;
  var wantListen = false;

  function setMode(next) {
    mode = next;
    if (root.AutoQAVoice) root.AutoQAVoice.mode = next;
  }

  function clearTimers() {
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = 0; }
    if (finalizeTimer) { clearTimeout(finalizeTimer); finalizeTimer = 0; }
    if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = 0; }
  }

  function abortRec() {
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = 0; }
    if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = 0; }
    if (!rec) return;
    try { rec.onresult = null; rec.onend = null; rec.onerror = null; rec.abort(); } catch (e) {
      try { rec.stop(); } catch (e2) {}
    }
    rec = null;
  }

  function resetUtterance() {
    held = "";
    interimNow = "";
    if (finalizeTimer) { clearTimeout(finalizeTimer); finalizeTimer = 0; }
  }

  function liveText() {
    return (held + " " + interimNow).replace(/\s+/g, " ").trim();
  }

  function wordCount(text) {
    return String(text || "").trim().split(/\s+/).filter(Boolean).length;
  }

  function isEndPhrase(text) {
    return /\b(tapos|yun lang|that's it|thats it|go ahead)\b/i.test(text);
  }

  function stripEndPhrase(text) {
    return String(text || "").replace(/\b(tapos|yun lang|that's it|thats it|go ahead)\b/ig, " ").replace(/\s+/g, " ").trim();
  }

  function isShortAllowed(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    if (/@/.test(t) || /^\d[\d\s]{4,}$/.test(t)) return true;
    if (/\?$/.test(t)) return true;
    if (/^(yes|yeah|yep|oo|sige|no|nope|hindi|huwag|bakit|why|next|ulitin|repeat|pause|tuloy|continue|resume)\b/i.test(t)) return true;
    if (/\b(new scene|next scene|that's it|thats it|tapos|yun lang|go ahead)\b/i.test(t)) return true;
    if (root.AutoQAParse && AutoQAParse.detectCommand(t)) return true;
    return false;
  }

  function showLive() {
    if (onInterim) onInterim(liveText());
  }

  function fatal(err) {
    return err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture" || err === "language-not-supported";
  }

  function flushFinal() {
    if (mode !== "listening") return;
    finalizeTimer = 0;
    var said = liveText();
    if (!said) return;
    if (isEndPhrase(said)) said = stripEndPhrase(said) || said;
    if (wordCount(said) < 4 && !isShortAllowed(said) && !isShortAllowed(liveText())) {
      resetUtterance();
      if (onInterim) onInterim(said);
      return;
    }
    resetUtterance();
    if (onFinal) onFinal(said);
  }

  function bumpSilence() {
    lastSpeechAt = Date.now();
    if (finalizeTimer) clearTimeout(finalizeTimer);
    if (isEndPhrase(liveText())) {
      finalizeTimer = setTimeout(flushFinal, 80);
      return;
    }
    finalizeTimer = setTimeout(flushFinal, SILENCE_MS);
  }

  function scheduleRestart() {
    if (mode !== "listening" || !wantListen) return;
    var wait = backoff;
    backoff = Math.min(5000, Math.round(backoff * 2));
    restartTimer = setTimeout(startRec, wait);
  }

  function startRec() {
    if (!Rec || mode !== "listening" || !wantListen) return;
    abortRec();
    rec = new Rec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = locale;
    rec.onresult = function (ev) {
      if (mode !== "listening") return;
      var interim = "", fin = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var txt = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) fin += txt;
        else interim += txt;
      }
      if (fin) {
        var piece = fin.replace(/\s+/g, " ").trim();
        if (piece && held.toLowerCase().slice(-piece.toLowerCase().length) !== piece.toLowerCase()) {
          held = (held + " " + piece).replace(/\s+/g, " ").trim();
        }
        interimNow = "";
      }
      if (interim) interimNow = interim.replace(/\s+/g, " ").trim();
      showLive();
      if (interim || fin) bumpSilence();
    };
    rec.onerror = function (ev) {
      var err = ev && ev.error;
      if (mode !== "listening") return;
      if (err === "aborted" || err === "no-speech") return;
      if (err === "language-not-supported" && locale !== "en-US") {
        locale = "en-US";
        scheduleRestart();
        return;
      }
      if (fatal(err)) {
        wantListen = false;
        setMode("idle");
        if (onError) onError(err);
        return;
      }
      scheduleRestart();
    };
    rec.onend = function () {
      if (mode !== "listening" || !wantListen) return;
      if (interimNow) {
        var tail = interimNow;
        if (held.toLowerCase().slice(-tail.toLowerCase().length) !== tail.toLowerCase()) {
          held = (held + " " + tail).replace(/\s+/g, " ").trim();
        }
        interimNow = "";
        showLive();
        bumpSilence();
      }
      rec = null;
      scheduleRestart();
    };
    try {
      rec.start();
      backoff = 250;
    } catch (e) {
      scheduleRestart();
    }
  }

  function loadVoices(done) {
    if (!root.speechSynthesis) { done(); return; }
    var voices = root.speechSynthesis.getVoices();
    if (voices && voices.length) { voicesReady = true; done(); return; }
    var finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      voicesReady = true;
      done();
    }
    root.speechSynthesis.onvoiceschanged = finish;
    setTimeout(finish, 700);
  }

  function pickVoice(lang) {
    var voices = root.speechSynthesis ? root.speechSynthesis.getVoices() : [];
    var want = (lang === "tl" || lang === "fil") ? ["fil-ph", "fil", "tl-ph", "tl"] : ["en-us", "en-ph", "en-gb", "en"];
    for (var i = 0; i < want.length; i++) {
      for (var j = 0; j < voices.length; j++) {
        if ((voices[j].lang || "").toLowerCase().indexOf(want[i]) === 0) return { voice: voices[j], fallbackEnglish: false };
      }
    }
    if (lang === "tl" || lang === "fil") {
      for (var k = 0; k < voices.length; k++) {
        if ((voices[k].lang || "").toLowerCase().indexOf("en") === 0) return { voice: voices[k], fallbackEnglish: true };
      }
      return { voice: voices[0] || null, fallbackEnglish: true };
    }
    return { voice: voices[0] || null, fallbackEnglish: false };
  }

  function chunkText(text) {
    var raw = String(text || "").trim();
    if (!raw) return [""];
    var sentences = raw.split(/(?<=[.!?])\s+/);
    var out = [];
    sentences.forEach(function (s) {
      var part = s.trim();
      while (part.length > 200) {
        var cut = part.lastIndexOf(" ", 200);
        if (cut < 40) cut = 200;
        out.push(part.slice(0, cut).trim());
        part = part.slice(cut).trim();
      }
      if (part) out.push(part);
    });
    return out.length ? out : [raw];
  }

  var audioCtx = null;
  var grokSource = null;
  var analyserRaf = 0;

  function unlockAudio() {
    try {
      var Ctx = root.AudioContext || root.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch (e) {}
  }

  function stopAnalyser() {
    if (analyserRaf) { cancelAnimationFrame(analyserRaf); analyserRaf = 0; }
    if (root.AutoQAOrb) root.AutoQAOrb.setLevel(0);
  }

  function watchAnalyser(analyser) {
    var data = new Uint8Array(analyser.fftSize);
    function tick() {
      analyser.getByteTimeDomainData(data);
      var sum = 0;
      for (var i = 0; i < data.length; i++) {
        var v = (data[i] - 128) / 128;
        sum += v * v;
      }
      var rms = Math.sqrt(sum / data.length);
      if (root.AutoQAOrb) root.AutoQAOrb.setLevel(Math.min(1, rms * 4.2));
      analyserRaf = requestAnimationFrame(tick);
    }
    tick();
  }

  function speakBrowser(text, lang, done) {
    var chunks = chunkText(text);
    var idx = 0;
    var usedFallback = false;
    function finishSpeak() {
      utterHold = [];
      if (watchdog) { clearTimeout(watchdog); watchdog = 0; }
      if (root.AutoQAOrb) root.AutoQAOrb.talkEnd();
      setMode("idle");
      resumeTimer = setTimeout(function () {
        if (done) done({ fallbackEnglish: usedFallback, engine: "browser" });
      }, 400);
    }
    function next() {
      if (idx >= chunks.length) { finishSpeak(); return; }
      var piece = chunks[idx++];
      var u = new SpeechSynthesisUtterance(piece);
      utterHold.push(u);
      var picked = pickVoice(lang);
      if (picked.voice) u.voice = picked.voice;
      if (picked.fallbackEnglish) usedFallback = true;
      u.lang = picked.fallbackEnglish ? "en-US" : ((lang === "tl" || lang === "fil") ? "fil-PH" : "en-US");
      u.rate = 1;
      u.onstart = function () { if (root.AutoQAOrb) root.AutoQAOrb.talkStart(); };
      u.onboundary = function () { if (root.AutoQAOrb) root.AutoQAOrb.pulse(); };
      u.onend = next;
      u.onerror = next;
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(function () {
        try { root.speechSynthesis.cancel(); } catch (e) {}
        next();
      }, Math.max(3500, piece.length * 90));
      try { root.speechSynthesis.speak(u); } catch (e) { next(); }
    }
    loadVoices(function () {
      try { root.speechSynthesis.cancel(); } catch (e) {}
      next();
    });
  }

  function speakGrok(text, lang, done) {
    var cfg = root.AUTOQA_CONFIG || {};
    var base = String(cfg.grokWorkerUrl || "").replace(/\/$/, "");
    if (!base) return Promise.reject(new Error("no worker"));
    unlockAudio();
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, cfg.grokTimeoutMs || 12000);
    return fetch(base + "/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: String(text || "").slice(0, 2000),
        voice_id: cfg.grokVoiceId || "eve",
        language: (lang === "tl" || lang === "fil") ? "tl" : "en"
      }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) throw new Error("tts " + res.status);
      return res.arrayBuffer();
    }).then(function (buf) {
      if (!audioCtx) throw new Error("no audio");
      return audioCtx.decodeAudioData(buf.slice(0));
    }).then(function (audioBuf) {
      return new Promise(function (resolve, reject) {
        try {
          var src = audioCtx.createBufferSource();
          var analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.buffer = audioBuf;
          src.connect(analyser);
          analyser.connect(audioCtx.destination);
          grokSource = src;
          if (root.AutoQAOrb) root.AutoQAOrb.talkStart();
          watchAnalyser(analyser);
          src.onended = function () {
            stopAnalyser();
            grokSource = null;
            resolve();
          };
          src.start();
        } catch (e) { reject(e); }
      });
    }).then(function () {
      if (root.AutoQAOrb) root.AutoQAOrb.talkEnd();
      setMode("idle");
      resumeTimer = setTimeout(function () {
        if (done) done({ fallbackEnglish: false, engine: "grok" });
      }, 400);
    });
  }

  function speak(text, lang, done) {
    wantListen = false;
    abortRec();
    resetUtterance();
    setMode("speaking");
    speakLang = lang || "en";
    speakGrok(text, speakLang, done).catch(function () {
      speakBrowser(text, speakLang, done);
    });
  }

  function setLocale(next) {
    locale = next === "fil-PH" || next === "tl" || next === "fil" ? "fil-PH" : "en-US";
  }

  root.AutoQAVoice = {
    mode: mode,
    supported: !!Rec && !!root.speechSynthesis,
    hasRecognizer: !!Rec,
    start: function (finalCb, interimCb, errCb) {
      onFinal = finalCb; onInterim = interimCb; onError = errCb;
      wantListen = true;
      backoff = 250;
      setMode("listening");
      startRec();
    },
    stop: function () {
      wantListen = false;
      abortRec();
      resetUtterance();
      if (mode === "listening") setMode("idle");
    },
    think: function () {
      wantListen = false;
      abortRec();
      resetUtterance();
      setMode("thinking");
    },
    silenceMs: SILENCE_MS,
    speak: speak,
    setLocale: setLocale,
    getLocale: function () { return locale; },
    isSpeaking: function () { return mode === "speaking"; },
    cancelSpeak: function () {
      try { root.speechSynthesis.cancel(); } catch (e) {}
      try { if (grokSource) grokSource.stop(); } catch (e) {}
      grokSource = null;
      stopAnalyser();
      utterHold = [];
      if (root.AutoQAOrb) root.AutoQAOrb.talkEnd();
      setMode("idle");
    },
    unlockAudio: unlockAudio,
    chunkText: chunkText
  };
})(window);
