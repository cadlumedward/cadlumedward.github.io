(function (root) {
  var canvas, ctx, sprite;
  var MAX = 300, MIN = 80;
  var count = 180;
  var ang, rad, size, tw, spin;
  var state = "idle";
  var target = { rot: 0.12, pulse: 0, glow: 0.7, floatAmp: 3, inward: 0 };
  var cur = { rot: 0.12, pulse: 0, glow: 0.7, floatAmp: 3, inward: 0 };
  var t0 = performance.now();
  var lastDraw = 0;
  var fpsCap = 30;
  var frames = 0, late = 0, workMs = 0, adaptAt = 0;
  var reduced = false;
  var hidden = false;
  var pulseBoost = 0;
  var envelope = 0;
  var talking = false;
  var talkStarted = 0;
  var stats = { fps: 0, particles: 180, frames: 0, state: "idle", workMs: 0 };
  var fpsWindow = [];

  function makeSprite() {
    var c = document.createElement("canvas");
    c.width = 32; c.height = 32;
    var gtx = c.getContext("2d");
    var grd = gtx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, "rgba(255,255,255,0.95)");
    grd.addColorStop(0.28, "rgba(140,200,255,0.9)");
    grd.addColorStop(0.62, "rgba(120,140,255,0.28)");
    grd.addColorStop(1, "rgba(120,140,255,0)");
    gtx.fillStyle = grd;
    gtx.fillRect(0, 0, 32, 32);
    return c;
  }

  function alloc(n) {
    count = Math.max(MIN, Math.min(MAX, n | 0));
    ang = new Float32Array(MAX);
    rad = new Float32Array(MAX);
    size = new Float32Array(MAX);
    tw = new Float32Array(MAX);
    spin = new Float32Array(MAX);
    for (var i = 0; i < MAX; i++) {
      ang[i] = (i / count) * Math.PI * 2 + (i % 7) * 0.012;
      rad[i] = 150 + (i % 9) * 1.8;
      size[i] = 7 + (i % 5);
      tw[i] = (i % 13) / 13;
      spin[i] = 0.15 + (i % 9) * 0.02;
    }
    stats.particles = count;
  }

  function setState(next) {
    state = next || "idle";
    stats.state = state;
    if (state === "listening") target = { rot: 0.18, pulse: 0.04, glow: 0.85, floatAmp: 7, inward: 0 };
    else if (state === "talking") target = { rot: 0.55, pulse: 1, glow: 1, floatAmp: 2, inward: 0 };
    else if (state === "thinking") target = { rot: -0.28, pulse: 0.08, glow: 0.75, floatAmp: 2, inward: 1 };
    else if (state === "paused" || state === "error") target = { rot: 0.06, pulse: 0, glow: 0.35, floatAmp: 2, inward: 0 };
    else if (state === "success") target = { rot: 0.2, pulse: 0.2, glow: 1, floatAmp: 3, inward: 0 };
    else target = { rot: 0.1, pulse: 0.02, glow: 0.6, floatAmp: 4, inward: 0 };
    fpsCap = (state === "listening" || state === "talking") ? 30 : 22;
    if (reduced) fpsCap = 8;
  }

  function lerp(a, b, k) { return a + (b - a) * k; }

  function draw(now) {
    if (hidden) return;
    var minDelta = 1000 / fpsCap;
    if (now - lastDraw < minDelta) {
      requestAnimationFrame(draw);
      return;
    }
    var dt = now - lastDraw;
    lastDraw = now;
    var workStart = performance.now();
    var t = (now - t0) / 1000;
    cur.rot = lerp(cur.rot, target.rot, 0.08);
    cur.pulse = lerp(cur.pulse, target.pulse, 0.12);
    cur.glow = lerp(cur.glow, target.glow, 0.1);
    cur.floatAmp = lerp(cur.floatAmp, target.floatAmp, 0.08);
    cur.inward = lerp(cur.inward, target.inward, 0.08);

    var w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2, cy = h / 2;
    if (!reduced) {
      cy += Math.sin(t * (Math.PI * 2) / 5) * cur.floatAmp;
      cx += Math.sin(t * (Math.PI * 2) / 4.2) * (cur.floatAmp * 0.4);
    }

    if (talking && envelope < 0.04) {
      var elapsed = (now - talkStarted) / 1000;
      envelope = 0.28 + 0.22 * (0.5 + 0.5 * Math.sin(elapsed * 7.2));
    } else if (!talking) {
      envelope *= 0.82;
    }
    var speak = state === "talking" ? Math.min(1, envelope + pulseBoost) : 0;
    pulseBoost *= 0.84;
    var ring = 1 + (state === "talking" ? (0.04 + 0.04 * speak) * cur.pulse : 0);
    if (reduced) ring = 1;

    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < count; i++) {
      var a = ang[i] + t * cur.rot * spin[i] * 4;
      var inward = cur.inward ? (8 * Math.sin(t * 1.4 + i)) : 0;
      var wave = state === "talking" && !reduced ? Math.sin(a * 3 + t * 6) * 6 * speak : 0;
      var r = (rad[i] + inward + wave) * ring;
      var x = cx + Math.cos(a) * r;
      var y = cy + Math.sin(a) * r;
      var twinkle = reduced ? 0.85 : (0.65 + 0.35 * Math.sin(t * 2 + tw[i] * 12));
      var s = size[i] * (0.85 + 0.3 * twinkle) * cur.glow;
      ctx.globalAlpha = Math.min(1, 0.35 + 0.65 * cur.glow * twinkle);
      ctx.drawImage(sprite, x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    var work = performance.now() - workStart;
    workMs = workMs * 0.9 + work * 0.1;
    stats.workMs = workMs;
    frames++;
    stats.frames = frames;
    if (dt > minDelta * 1.6) late++;
    fpsWindow.push(now);
    while (fpsWindow.length && now - fpsWindow[0] > 1000) fpsWindow.shift();
    stats.fps = fpsWindow.length;

    if (now - adaptAt > 2000) {
      adaptAt = now;
      if ((late > 8 || workMs > 8) && count > MIN) alloc(Math.round(count * 0.75));
      else if (late < 2 && workMs < 5 && count < 180) alloc(Math.min(180, count + 10));
      late = 0;
    }
    requestAnimationFrame(draw);
  }

  function start(el) {
    canvas = el;
    canvas.width = 480;
    canvas.height = 480;
    ctx = canvas.getContext("2d", { alpha: true });
    sprite = makeSprite();
    reduced = !!(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
    alloc(reduced ? 80 : 180);
    document.addEventListener("visibilitychange", function () {
      hidden = document.hidden;
      if (!hidden) {
        lastDraw = 0;
        requestAnimationFrame(draw);
      }
    });
    setState("idle");
    requestAnimationFrame(draw);
  }

  function pulse() { pulseBoost = 1; }
  function setLevel(v) { envelope = Math.max(0, Math.min(1, Number(v) || 0)); }
  function talkStart() { talking = true; talkStarted = performance.now(); setState("talking"); }
  function talkEnd() { talking = false; envelope = 0; }

  root.AutoQAOrb = {
    start: start,
    setState: setState,
    pulse: pulse,
    setLevel: setLevel,
    talkStart: talkStart,
    talkEnd: talkEnd,
    stats: stats,
    getParticleCount: function () { return count; }
  };
})(window);
