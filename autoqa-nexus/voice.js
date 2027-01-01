(function (root) {
  var Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
  var rec = null;
  var mode = "idle"; // idle | listening | thinking | speaking
  var locale = "en-US";
  var onFinal = null;
  var onInterim = null;
  var onError = null;
  var restartTimer = 0;
  var watchdog = 0;
  var backoff = 250;
  var lastFinal = "";
  var finalizeTimer = 0;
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
    clearTimers();
    lastFinal = "";
    if (!rec) return;
    try { rec.onresult = null; rec.onend = null; rec.onerror = null; rec.abort(); } catch (e) {
      try { rec.stop(); } catch (e2) {}
    }
    rec = null;
  }

  function fatal(err) {
    return err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture" || err === "language-not-supported";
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
    rec.continuous = false;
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
      if (interim && onInterim) onInterim(interim);
      if (fin) {
        lastFinal = (lastFinal + " " + fin).trim();
        if (finalizeTimer) clearTimeout(finalizeTimer);
        finalizeTimer = setTimeout(function () {
          if (mode !== "listening") return;
          var said = lastFinal;
          lastFinal = "";
          if (said && onFinal) onFinal(said);
        }, 1200);
      }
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
      if (finalizeTimer) return;
      if (mode !== "listening") return;
      if (lastFinal) {
        var said = lastFinal;
        lastFinal = "";
        if (said && onFinal) onFinal(said);
        return;
      }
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

  function speak(text, lang, done) {
    wantListen = false;
    abortRec();
    setMode("speaking");
    speakLang = lang || "en";
    var chunks = chunkText(text);
    var idx = 0;
    var usedFallback = false;

    function finishSpeak() {
      utterHold = [];
      if (watchdog) { clearTimeout(watchdog); watchdog = 0; }
      if (root.AutoQAOrb) root.AutoQAOrb.talkEnd();
      setMode("idle");
      resumeTimer = setTimeout(function () {
        if (done) done({ fallbackEnglish: usedFallback });
      }, 400);
    }

    function next() {
      if (idx >= chunks.length) { finishSpeak(); return; }
      var piece = chunks[idx++];
      var u = new SpeechSynthesisUtterance(piece);
      utterHold.push(u);
      var picked = pickVoice(speakLang);
      if (picked.voice) u.voice = picked.voice;
      if (picked.fallbackEnglish) usedFallback = true;
      u.lang = picked.fallbackEnglish ? "en-US" : ((speakLang === "tl" || speakLang === "fil") ? "fil-PH" : "en-US");
      u.rate = 1;
      u.onstart = function () {
        if (root.AutoQAOrb) root.AutoQAOrb.talkStart();
      };
      u.onboundary = function () {
        if (root.AutoQAOrb) root.AutoQAOrb.pulse();
      };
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
      if (mode === "listening") setMode("idle");
    },
    think: function () {
      wantListen = false;
      abortRec();
      setMode("thinking");
    },
    speak: speak,
    setLocale: setLocale,
    getLocale: function () { return locale; },
    isSpeaking: function () { return mode === "speaking"; },
    cancelSpeak: function () {
      try { root.speechSynthesis.cancel(); } catch (e) {}
      utterHold = [];
      if (root.AutoQAOrb) root.AutoQAOrb.talkEnd();
      setMode("idle");
    },
    chunkText: chunkText
  };
})(window);
