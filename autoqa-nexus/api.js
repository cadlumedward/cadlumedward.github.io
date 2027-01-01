(function (root) {
  var chain = Promise.resolve();

  function cfg() {
    return root.AUTOQA_CONFIG || { backendUrl: "", requestTimeoutMs: 45000 };
  }
  function isDemo() {
    return !cfg().backendUrl;
  }
  function rid() {
    return "r-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }
  function clientKey() {
    try {
      var k = localStorage.getItem("autoqa.nexus.client");
      if (!k) {
        k = "c-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem("autoqa.nexus.client", k);
      }
      return k;
    } catch (e) { return "anon"; }
  }
  function parseJsonSafe(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  function postLive(body) {
    var url = cfg().backendUrl;
    var timeout = cfg().requestTimeoutMs || 45000;
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeout);
    return fetch(url, {
      method: "POST",
      redirect: "follow",
      credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) { return res.text(); }).then(function (text) {
      clearTimeout(timer);
      var json = parseJsonSafe(text);
      if (!json) throw new Error("Backend did not return JSON");
      return json;
    }).catch(function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function call(action, payload, requestId) {
    payload = payload || {};
    var body = Object.assign({ action: action, request_id: requestId || rid(), client_key: clientKey() }, payload);
    if (isDemo()) return Promise.resolve(root.AutoQADemo.handle(action, body));
    var run = function () {
      return postLive(body).catch(function () { return postLive(body); });
    };
    var next = chain.then(run, run);
    chain = next.catch(function () { return null; });
    return next;
  }

  function health() {
    if (isDemo()) return Promise.resolve(root.AutoQADemo.handle("health", {}));
    var url = cfg().backendUrl + (cfg().backendUrl.indexOf("?") >= 0 ? "&" : "?") + "action=health";
    return fetch(url, { method: "GET", redirect: "follow", credentials: "omit" })
      .then(function (r) { return r.text(); })
      .then(function (t) {
        var json = parseJsonSafe(t);
        if (!json) throw new Error("Health check failed");
        return json;
      });
  }

  root.AutoQAApi = { call: call, health: health, isDemo: isDemo, rid: rid };
})(window);
