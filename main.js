/* メニュー */
const menu = document.querySelector(".menu-btn"), nav = document.getElementById("nav");
const setMenu = open => { nav.classList.toggle("open", open); menu.setAttribute("aria-expanded", open); };
menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") !== "true"));
nav.addEventListener("click", e => { if (e.target.closest("a")) setMenu(false); });
document.addEventListener("keydown", e => { if (e.key === "Escape") setMenu(false); });
document.addEventListener("click", e => { if (!e.target.closest(".header")) setMenu(false); });

/* 点群表示（ライブラリ不使用の WebGL） */
(() => {
  const canvas = document.getElementById("cloud");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: true });
  const fail = () => document.documentElement.classList.add("no-gl");
  if (!gl) return fail();

  const N = 36000;
  const COUNT = Math.min(innerWidth, innerHeight) < 600 ? 24000 : N;
  /* pitch: 上下の傾き / swing: 自動で左右に振る幅 / size: 点の大きさ / fit: 画面に占める割合 */
  const SCENES = {
    bunkazai: { pitch: .16, swing: .55, size: 1.05, fit: 1.1, wave: 0 },
    map:      { pitch: -.75, swing: .22, size: 1.45, fit: 1.04, wave: 0 },
    nishiki:  { pitch: -.6, swing: .2, size: 1.35, fit: 1.02, wave: 1 },
    game:     { pitch: .05, swing: .8, size: 1.05, fit: .9, wave: 0 }
  };
  const ORDER = Object.keys(SCENES);

  const vs = `
    attribute vec3 a, b; attribute vec3 ca, cb;
    uniform float t, yaw, pitch, size, fit, aspect, wave, time;
    varying vec3 v;
    void main(){
      float k = clamp(t * 1.8 - (a.x * .5 + .5) * .8, 0., 1.);
      float e = k * k * (3. - 2. * k);
      vec3 p = mix(a, b, e);
      float burst = sin(e * 3.14159);
      p.z += burst * .35 * sin(a.y * 37. + a.x * 23.);
      p.z += wave * e * .018 * sin(p.x * 14. + p.y * 9. - time * 2.2);
      float cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
      p = vec3(cy * p.x + sy * p.z, p.y, -sy * p.x + cy * p.z);
      p = vec3(p.x, cp * p.y - sp * p.z, sp * p.y + cp * p.z);
      float w = 3.4 - p.z;
      float s = 3.3 * fit * min(1., aspect * .98);
      gl_Position = vec4(p.x * s / aspect, p.y * s, -p.z * .3 * w, w);
      gl_PointSize = size * s / w;
      v = mix(mix(ca, cb, e), vec3(.30, 1., .88), smoothstep(.55, 1., burst));
    }`;
  const fs = `precision mediump float; varying vec3 v; void main(){ gl_FragColor = vec4(v, 1.); }`;

  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return fail();
  gl.useProgram(prog);
  gl.enable(gl.DEPTH_TEST);

  const U = {};
  ["t", "yaw", "pitch", "size", "fit", "aspect", "wave", "time"].forEach(n => U[n] = gl.getUniformLocation(prog, n));
  const A = {};
  ["a", "b", "ca", "cb"].forEach(n => { A[n] = gl.getAttribLocation(prog, n); gl.enableVertexAttribArray(A[n]); });

  const cache = {};
  function load(name) {
    return cache[name] || (cache[name] = fetch(`data/${name}.bin`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(buf => ({ pos: new Int16Array(buf, 0, N * 3), col: new Uint8Array(buf, N * 6, N * 3) }))
      .catch(err => { delete cache[name]; throw err; }));
  }
  /* 最初の表示用：ばらばらの点から組み上げる */
  function scatter(target) {
    const pos = new Int16Array(N * 3), col = new Uint8Array(N * 3);
    for (let i = 0; i < N * 3; i++) pos[i] = (Math.random() - .5) * 52000;
    for (let i = 0; i < N; i++) col.set(i % 5 ? [77, 255, 225] : [255, 93, 143], i * 3);
    return { pos, col, from: target };
  }

  const buf = { a: gl.createBuffer(), b: gl.createBuffer(), ca: gl.createBuffer(), cb: gl.createBuffer() };
  function upload(key, data, type) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf[key]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.vertexAttribPointer(A[key], 3, type, true, 0, 0);
  }

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let paused = still, current = null, name = "bunkazai", start = 0, clock = 0, last = 0;
  let dragYaw = 0, dragX = null, visible = true, raf = 0, held = 0, request = 0;
  const view = { ...SCENES.bunkazai };

  async function show(next) {
    const id = ++request;
    let data;
    try { data = await load(next); } catch { if (!current) fail(); return; }
    if (id !== request) return;
    const from = current || scatter(data);
    upload("a", from.pos, gl.SHORT); upload("ca", from.col, gl.UNSIGNED_BYTE);
    upload("b", data.pos, gl.SHORT); upload("cb", data.col, gl.UNSIGNED_BYTE);
    current = data; name = next; dragYaw = 0; held = 0;
    start = paused ? -1e9 : performance.now();
    buttons.forEach(x => x.setAttribute("aria-pressed", x.dataset.scene === next));
    wake();
  }

  function resize() {
    const d = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvas.clientWidth * d);
    canvas.height = Math.round(canvas.clientHeight * d);
    gl.viewport(0, 0, canvas.width, canvas.height);
    wake();
  }

  function frame(now) {
    raf = 0;
    if (!current) return;
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now;
    const s = SCENES[name], t = Math.min(1, (now - start) / 1900);
    if (!paused && dragX === null) { clock += dt; held += dt; }
    const ease = paused ? 1 : Math.min(1, dt * 3.5);
    for (const k of ["pitch", "size", "fit", "swing", "wave"]) view[k] += (s[k] - view[k]) * ease;
    gl.uniform1f(U.t, t);
    gl.uniform1f(U.time, clock);
    gl.uniform1f(U.yaw, Math.sin(clock * .45) * view.swing + dragYaw);
    gl.uniform1f(U.pitch, view.pitch);
    gl.uniform1f(U.fit, view.fit);
    gl.uniform1f(U.wave, view.wave);
    gl.uniform1f(U.aspect, canvas.width / canvas.height);
    gl.uniform1f(U.size, view.size * Math.max(2.6, Math.min(canvas.width, canvas.height) / 140));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, COUNT);
    if (!paused && held > 8) { held = 0; show(ORDER[(ORDER.indexOf(name) + 1) % ORDER.length]); }
    if (!paused && visible && !document.hidden) wake();
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }

  const buttons = [...document.querySelectorAll("[data-scene]")];
  buttons.forEach(b => b.addEventListener("click", () => show(b.dataset.scene)));
  const pause = document.querySelector(".pause");
  const setPause = p => {
    paused = p; pause.setAttribute("aria-pressed", p);
    pause.textContent = p ? "動かす" : "動きを止める";
    if (p) start = -1e9;
    wake();
  };
  pause.addEventListener("click", () => setPause(!paused));
  setPause(paused);

  canvas.addEventListener("pointerdown", e => { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", e => {
    if (dragX === null) return;
    dragYaw += (e.clientX - dragX) * .008; dragX = e.clientX; held = 0; wake();
  });
  ["pointerup", "pointercancel"].forEach(n => canvas.addEventListener(n, () => { dragX = null; wake(); }));
  canvas.addEventListener("keydown", e => {
    const d = { ArrowLeft: -.2, ArrowRight: .2 }[e.key];
    if (d) { e.preventDefault(); dragYaw += d; held = 0; wake(); }
  });
  canvas.addEventListener("webglcontextlost", fail);

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake(); }).observe(canvas);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  new ResizeObserver(resize).observe(canvas);
  /* 文章の表示を先に済ませてから、点群のデータを読み込む */
  const begin = () => setTimeout(() => { if (!request) show("bunkazai"); }, 300);
  if (document.readyState === "complete") begin(); else addEventListener("load", begin);
})();
