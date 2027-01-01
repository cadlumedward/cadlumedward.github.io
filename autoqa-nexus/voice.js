(function (root) {
  var Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
  var rec = null;
  var listening = false;
  var speaking = false;
  var locale = "en-US";
  var onFinal = null;
  var onInterim = null;
  var onError = null;
  var restartTimer = 0;
  var watchdog = 0;
  var failCount = 0;
  var pausedStandby = false;
  var lastFinal = "";
  var finalizeTimer = 0;
  var utterHold = null;
  var supported = !!Rec && !!root.speechSynthesis;

  function pickVoice(lang) {
    var voices = root.speechSynthesis ? root.speechSynthesis.getVoices() : [];
    var want = lang === "tl" || lang === "fil" ? ["fil-PH", "fil", "tl-PH", "tl"] : ["en-US", "en-PH", "en-GB", "en"];
    for (var i = 0; i < want.length; i++) {
      for (var j = 0; j < voices.length; j++) {
        if ((voices[j].lang || "").toLowerCase().indexOf(want[i].toLowerCase()) === 0) return voices[j];
      }
    }
    return voices[0] || null;
  }

  function stopRec() {
    listening = false;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = 0; }
    if (finalizeTimer) { clearTimeout(finalizeTimer); finalizeTimer = 0; }
    if (rec) {
      try { rec.onresult = null; rec.onend = null; rec.onerror = null; rec.stop(); } catch (e) {}
    }
  }

  function startRec() {
    if (!Rec || speaking) return;
    if (!Rec) return;
    stopRec();
    rec = new Rec();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = locale;
    rec.onresult = function (ev) {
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
          var said = lastFinal;
          lastFinal = "";
          if (said && onFinal) onFinal(said);
        }, 1200);
      }
    };
    rec.onerror = function (ev) {
      var err = ev && ev.error;
      if (err === "no-speech" || err === "aborted") return;
      if (err === "not-allowed" || err === "service-not-allowed") {
        if (onError) onError("mic-denied");
        return;
      }
      failCount += 1;
      if (failCount > 2) {
        if (onError) onError(err || "listen-failed");
        return;
      }
      restartTimer = setTimeout(startRec, 800 * failCount);
    };
    rec.onend = function () {
      if (finalizeTimer) return;
      if (lastFinal) {
        var said = lastFinal;
        lastFinal = "";
        if (said && onFinal) onFinal(said);
        return;
      }
      if (!speaking && listening) restartTimer = setTimeout(startRec, 350);
    };
    try {
      rec.start();
      listening = true;
      failCount = 0;
    } catch (e) {
      restartTimer = setTimeout(startRec, 600);
    }
  }

  function speak(text, lang, done) {
    stopRec();
    speaking = true;
    var chunks = String(text || "").split(/(?<=[.!?])\s+/).filter(Boolean);
    if (!chunks.length) chunks = [String(text || "")];
    var idx = 0;
    function next() {
      if (idx >= chunks.length) {
        speaking = false;
        utterHold = null;
        if (watchdog) { clearTimeout(watchdog); watchdog = 0; }
        setTimeout(function () {
          if (done) done();
        }, 600);
        return;
      }
      var u = new SpeechSynthesisUtterance(chunks[idx++]);
      utterHold = u;
      var v = pickVoice(lang);
      if (v) u.voice = v;
      u.lang = (lang === "tl" || lang === "fil") ? "fil-PH" : "en-US";
      u.rate = 1;
      u.onboundary = function () {
        if (root.AutoQAOrb) root.AutoQAOrb.pulse();
      };
      u.onend = next;
      u.onerror = next;
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(function () {
        try { root.speechSynthesis.cancel(); } catch (e) {}
        next();
      }, Math.max(4000, chunks[idx - 1].length * 90));
      try { root.speechSynthesis.speak(u); } catch (e) { next(); }
    }
    try { root.speechSynthesis.cancel(); } catch (e) {}
    next();
  }

  function setLocale(next) {
    locale = next === "fil-PH" || next === "tl" ? "fil-PH" : "en-US";
  }

  root.AutoQAVoice = {
    supported: supported,
    hasRecognizer: !!Rec,
    start: function (finalCb, interimCb, errCb) {
      onFinal = finalCb; onInterim = interimCb; onError = errCb;
      pausedStandby = false;
      startRec();
    },
    stop: stopRec,
    speak: speak,
    setLocale: setLocale,
    getLocale: function () { return locale; },
    isSpeaking: function () { return speaking; },
    cancelSpeak: function () {
      try { root.speechSynthesis.cancel(); } catch (e) {}
      speaking = false;
    }
  };
})(window);
