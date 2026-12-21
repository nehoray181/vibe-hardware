// Small dependency-free WebGL viewer. Works in centimetres internally; project files are in millimetres.
export const Bench = (() => {
  const D = Math.PI / 180, SEG = 28;
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
  function rot(v, r) {
    let [x, y, z] = v, c, s;
    if (r[0]) { c = Math.cos(r[0] * D); s = Math.sin(r[0] * D); [y, z] = [y * c - z * s, y * s + z * c]; }
    if (r[1]) { c = Math.cos(r[1] * D); s = Math.sin(r[1] * D); [x, z] = [x * c + z * s, -x * s + z * c]; }
    if (r[2]) { c = Math.cos(r[2] * D); s = Math.sin(r[2] * D); [x, y] = [x * c - y * s, x * s + y * c]; }
    return [x, y, z];
  }
  // project shape (mm) -> renderer primitive (cm). `group` places the whole part.
  const cm = (a) => (a || [0, 0, 0]).map((v) => v / 10);
  function toPrim(m, group) {
    const base = { p: cm(m.at), r: m.rotate, c: m.color || '#a9b0bb', g: group };
    if (m.shape === 'box') return { ...base, t: 'b', s: cm(m.size) };
    if (m.shape === 'sphere') return { ...base, t: 's', q: m.radius / 10 };
    return { ...base, t: 'c', r1: (m.radiusBottom ?? m.radius) / 10, r2: (m.radiusTop ?? m.radius) / 10, h: m.height / 10, ax: m.axis, open: m.open };
  }

  function mesh(prims) {
    const V = [], L = [];
    for (const m of prims) {
      const col = hex(m.c), r = m.r || [0, 0, 0];
      const ax = (v) => m.ax === 'x' ? [v[1], -v[0], v[2]] : m.ax === 'z' ? [v[0], -v[2], v[1]] : v;
      const gr = (m.g && m.g.r) || [0, 0, 0], gp = (m.g && m.g.p) || [0, 0, 0];
      const P = (v) => add(rot(add(rot(ax(v), r), m.p), gr), gp), N = (v) => norm(rot(rot(ax(v), r), gr));
      const tri = (a, b, c, na, nb, nc) => { [[a, na], [b, nb], [c, nc]].forEach(([p, n]) => V.push(...P(p), ...N(n), ...col)); };
      const line = (a, b) => L.push(...P(a), 0, 0, 0, ...col, ...P(b), 0, 0, 0, ...col);
      if (m.t === 'b') {
        const [w, h, d] = m.s.map((q) => q / 2);
        for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
          const H = [w, h, d], n = [0, 0, 0]; n[i] = s;
          const u = (i + 1) % 3, v = (i + 2) % 3;
          const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = [0, 0, 0]; p[i] = s * H[i]; p[u] = a * H[u]; p[v] = b * H[v]; return p; });
          tri(q[0], q[1], q[2], n, n, n); tri(q[0], q[2], q[3], n, n, n);
          for (let k = 0; k < 4; k++) line(q[k], q[(k + 1) % 4]);
        }
      } else if (m.t === 'c') {
        const h = m.h / 2, sl = (m.r1 - m.r2) / m.h;
        for (let k = 0; k < SEG; k++) {
          const a = k / SEG * 2 * Math.PI, b = (k + 1) / SEG * 2 * Math.PI;
          const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
          const A = [ca * m.r1, -h, sa * m.r1], B = [cb * m.r1, -h, sb * m.r1], C = [cb * m.r2, h, sb * m.r2], E = [ca * m.r2, h, sa * m.r2];
          const na = [ca, sl, sa], nb = [cb, sl, sb];
          tri(A, B, C, na, nb, nb); tri(A, C, E, na, nb, na);
          if (!m.open) { tri([0, h, 0], E, C, [0, 1, 0], [0, 1, 0], [0, 1, 0]); tri([0, -h, 0], A, B, [0, -1, 0], [0, -1, 0], [0, -1, 0]); }
          line(A, B); line(E, C);
        }
      } else {
        const R = 12, S = 20, pt = (i, j) => { const a = i / R * Math.PI, b = j / S * 2 * Math.PI; return [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]; };
        for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) {
          const n = [pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j)], p = n.map((v) => mul(v, m.q));
          tri(p[0], p[1], p[2], n[0], n[1], n[2]); tri(p[0], p[2], p[3], n[0], n[2], n[3]);
        }
      }
    }
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < V.length; i += 9) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i + k]); hi[k] = Math.max(hi[k], V[i + k]); }
    return { V: new Float32Array(V), L: new Float32Array(L), lo, hi, mid: mul(add(lo, hi), .5) };
  }

  let gl, glc, prog, loc = {}, dead = false;
  function boot() {
    if (gl || dead) return;
    glc = document.createElement('canvas'); glc.width = 1200; glc.height = 900;
    gl = glc.getContext('webgl', { antialias: true, alpha: true, preserveDrawingBuffer: true });
    if (!gl) { dead = true; return; }
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `attribute vec3 p,n,c; uniform mat4 M; uniform vec3 o; uniform mediump float flat_; uniform float bias; uniform vec3 eye; varying vec3 vn,vc,ve;
      void main(){ vec3 w=p+o; ve=eye-w; if(flat_>1.5){ w=vec3(w.x-w.y*-.38, 0., w.z-w.y*.3); } vn=n; vc=c; gl_Position=M*vec4(w,1.); gl_Position.z-=bias*gl_Position.w; }`));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float; varying vec3 vn,vc,ve; uniform vec4 tint; uniform mediump float flat_;
      void main(){ if(flat_>.5){ gl_FragColor=vec4(tint.rgb,1.); return; }
      vec3 n=normalize(vn); if(dot(n,ve)<0.) n=-n; float d=max(dot(n,normalize(vec3(-.42,1.,.62))),0.);
      vec3 k=vc*(.7+.34*d+.05*n.y); gl_FragColor=vec4(mix(k,tint.rgb*(.7+.35*d),tint.a),1.); }`));
    gl.linkProgram(prog); gl.useProgram(prog);
    ['M', 'o', 'eye', 'tint', 'flat_', 'bias'].forEach((k) => loc[k] = gl.getUniformLocation(prog, k));
    ['p', 'n', 'c'].forEach((k) => { loc[k] = gl.getAttribLocation(prog, k); gl.enableVertexAttribArray(loc[k]); });
    gl.enable(gl.DEPTH_TEST);
  }
  const bufs = new WeakMap();
  const buf = (arr) => { let b = bufs.get(arr); if (!b) { b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); bufs.set(arr, b); } return b; };
  function put(arr, mode) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf(arr));
    gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 36, 0); gl.vertexAttribPointer(loc.n, 3, gl.FLOAT, false, 36, 12); gl.vertexAttribPointer(loc.c, 3, gl.FLOAT, false, 36, 24);
    gl.drawArrays(mode, 0, arr.length / 9);
  }

  const cache = new Map();
  const built = (id) => cache.get(id);
  const drop = (arr) => { const b = bufs.get(arr); if (b) { gl.deleteBuffer(b); bufs.delete(arr); } };
  // Register or replace a scene. parts: [{id, shapes, at, rotate}] in mm.
  function load(id, list) {
    const old = cache.get(id);
    if (old) old.parts.forEach((p) => { drop(p.mesh.V); drop(p.mesh.L); });
    const parts = list.map((p) => ({ id: p.id, mesh: mesh(p.shapes.map((s) => toPrim(s, { p: cm(p.at), r: p.rotate }))) }));
    const lo = [0, 1, 2].map((k) => Math.min(...parts.map((p) => p.mesh.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...parts.map((p) => p.mesh.hi[k])));
    cache.set(id, { parts, mid: mul(add(lo, hi), .5), rad: Math.hypot(...sub(hi, lo)) / 2, floor: lo[1], size: sub(hi, lo).map((v) => Math.round(v * 10)) });
  }
  // A sagging cable between two points (cm).
  function tube(a, b, color, lift, radius) {
    const V = [], c = hex(color), n = 18, k = 6, top = Math.max(a[1], b[1]) + lift;
    const c1 = [a[0] * .8 + b[0] * .2, top, a[2] * .8 + b[2] * .2], c2 = [a[0] * .2 + b[0] * .8, top, a[2] * .2 + b[2] * .8];
    const at = (t) => { const u = 1 - t; return add(add(mul(a, u * u * u), mul(c1, 3 * u * u * t)), add(mul(c2, 3 * u * t * t), mul(b, t * t * t))); };
    const ring = [];
    for (let i = 0; i <= n; i++) {
      const p = at(i / n), d = norm(sub(at(Math.min(1, (i + .5) / n)), at(Math.max(0, (i - .5) / n))));
      const s = norm(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), u = cross(s, d);
      ring.push(Array.from({ length: k }, (_, j) => { const q = j / k * 2 * Math.PI, m = add(mul(s, Math.cos(q)), mul(u, Math.sin(q))); return [add(p, mul(m, radius)), m]; }));
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) { const q = [ring[i][j], ring[i][(j + 1) % k], ring[i + 1][(j + 1) % k], ring[i + 1][j]]; for (const x of [0, 1, 2, 0, 2, 3]) V.push(...q[x][0], ...q[x][1], ...c); }
    return new Float32Array(V);
  }
  const GRID = (() => { const L = [], R = 60, a = (x, z) => L.push(x, 0, z, 0, 0, 0, 0, 0, 0); for (let i = -R; i <= R; i += 5) { a(i, -R); a(i, R); a(-R, i); a(R, i); } return new Float32Array(L); })();

  // One view = one 2D canvas. o: {model, yaw, pitch, zoom, shadow, grid, tool(), offsets(), selected(), onPick, onMove, onDrawn}
  function view(cv, o) {
    boot();
    const v = { yaw: o.yaw ?? 38, pitch: o.pitch ?? 24, zoom: o.zoom ?? 1, explode: 0, model: o.model, ball: null };
    let cam = {};
    const off = (p) => { const g = built(v.model), u = (o.offsets && o.offsets()[p.id]) || [0, 0, 0]; const e = mul(sub(p.mesh.mid, g.mid), v.explode); return [u[0] + e[0], u[1] + Math.max(e[1], v.explode ? -p.mesh.lo[1] : e[1]), u[2] + e[2]]; };
    function setup() {
      const W = cv.clientWidth || 200, H = cv.clientHeight || 150, g = built(v.model), a = W / H, f = Math.tan(14 * D);
      const dist = g.rad * (1 + v.explode * .55) / Math.sin(14 * D) / Math.min(1, a * .95) / v.zoom * (o.fit ?? .95);
      const cy = Math.cos(v.yaw * D), sy = Math.sin(v.yaw * D), cp = Math.cos(v.pitch * D), sp = Math.sin(v.pitch * D);
      const back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = cross(back, right), T = add(g.mid, o.shift || [0, 0, 0]), eye = add(T, mul(back, dist));
      cam = { W, H, a, f, dist, back, right, up, eye };
      const n = dist * .05, fr = dist * 6, X = 1 / (f * a), Y = 1 / f, A = (fr + n) / (n - fr), B = 2 * fr * n / (n - fr);
      const tx = -dot(right, eye), ty = -dot(up, eye), tz = -dot(back, eye);
      cam.M = new Float32Array([right[0] * X, up[0] * Y, back[0] * A, -back[0], right[1] * X, up[1] * Y, back[1] * A, -back[1], right[2] * X, up[2] * Y, back[2] * A, -back[2], tx * X, ty * Y, tz * A + B, -tz]);
    }
    v.project = (p) => { const d = sub(p, cam.eye), z = -dot(d, cam.back); return [cam.W / 2 * (1 + dot(d, cam.right) / (z * cam.f * cam.a)), cam.H / 2 * (1 - dot(d, cam.up) / (z * cam.f))]; };
    v.partPoint = (id, p) => { const q = built(v.model).parts.find((k) => k.id === id); return add(p || q.mesh.mid, off(q)); };
    v.pick = (x, y) => {
      const d = norm(add(add(mul(cam.right, (x / cam.W * 2 - 1) * cam.f * cam.a), mul(cam.up, (1 - y / cam.H * 2) * cam.f)), mul(cam.back, -1)));
      let best = null;
      for (const q of built(v.model).parts) {
        const e = sub(cam.eye, off(q)), V = q.mesh.V;
        for (let i = 0; i < V.length; i += 27) {
          const a = [V[i], V[i + 1], V[i + 2]], e1 = sub([V[i + 9], V[i + 10], V[i + 11]], a), e2 = sub([V[i + 18], V[i + 19], V[i + 20]], a);
          const h = cross(d, e2), k = dot(e1, h); if (Math.abs(k) < 1e-9) continue;
          const s = sub(e, a), u = dot(s, h) / k; if (u < 0 || u > 1) continue;
          const w = cross(s, e1), t2 = dot(d, w) / k; if (t2 < 0 || u + t2 > 1) continue;
          const t = dot(e2, w) / k; if (t > 0 && (!best || t < best.t)) best = { t, id: q.id, p: add(e, mul(d, t)) };
        }
      }
      return best;
    };
    const AX = [[1, 0, 0, '#e23b2a'], [0, 1, 0, '#17181c'], [0, 0, 1, '#1b5fd9']];
    const gizmo = () => {
      const id = o.selected && o.selected(); if (!id || !o.tool || o.tool() !== 'move' || !built(v.model).parts.some((p) => p.id === id)) return null;
      const c = v.partPoint(id), len = cam.dist * .085, s = v.project(c);
      return { id, s, len, ends: AX.map((a) => v.project(add(c, mul(a, len)))) };
    };
    let wires = { key: '', list: [] };
    const cables = () => {
      const list = o.cables ? o.cables() : [], g = built(v.model), top = (id) => { const p = g.parts.find((q) => q.id === id); return p && add([p.mesh.mid[0], p.mesh.hi[1], p.mesh.mid[2]], off(p)); };
      const key = v.model + v.explode + JSON.stringify([list, g.mid, list.length && o.offsets && o.offsets()]);
      if (key !== wires.key) {
        wires.list.forEach(drop);
        wires = { key, list: list.map((w, i) => { const a = top(w.from), b = top(w.to); if (!a || !b) return null; const s = (i % 5 - 2) * .28; return tube(add(a, [s, 0, s]), add(b, [s, 0, -s]), w.color, 1.6 + (i % 4) * .7, w.thick ? .2 : .12); }).filter(Boolean) };
      }
      gl.uniform3f(loc.o, 0, 0, 0); gl.uniform1f(loc.flat_, 0); gl.uniform1f(loc.bias, 0); gl.uniform4f(loc.tint, 0, 0, 0, 0);
      wires.list.forEach((m) => put(m, gl.TRIANGLES));
    };
    v.draw = () => {
      if (!cv.isConnected || !built(v.model)) return;
      setup();
      const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(cam.W * dpr), h = Math.round(cam.H * dpr);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const g2 = cv.getContext('2d'); g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, w, h);
      if (dead) { g2.font = 16 * dpr + 'px sans-serif'; g2.fillText('3D needs WebGL in this browser', 20 * dpr, 40 * dpr); return; }
      if (glc.width < w || glc.height < h) { glc.width = Math.max(glc.width, w); glc.height = Math.max(glc.height, h); }
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(loc.M, false, cam.M); gl.uniform3f(loc.eye, ...cam.eye);
      const g = built(v.model), sel = o.selected && o.selected();
      if (o.shadow) {
        gl.disable(gl.DEPTH_TEST);
        if (o.grid) { gl.uniform1f(loc.flat_, 1); gl.uniform1f(loc.bias, 0); gl.uniform4f(loc.tint, ...hex(o.grid), 1); gl.uniform3f(loc.o, 0, g.floor, 0); put(GRID, gl.LINES); }
        gl.uniform1f(loc.flat_, 2); gl.uniform1f(loc.bias, 0); gl.uniform4f(loc.tint, ...hex(o.shadow), 1);
        for (const p of g.parts) { const q = off(p); gl.uniform3f(loc.o, q[0], q[1] - g.floor, q[2]); put(p.mesh.V, gl.TRIANGLES); }
        if (v.ball) { gl.uniform3f(loc.o, ...v.ball); put(v.shot.V, gl.TRIANGLES); }
        gl.enable(gl.DEPTH_TEST);
      }
      const solid = (m, q, on) => {
        gl.uniform3f(loc.o, ...q); gl.uniform1f(loc.bias, 0); gl.uniform1f(loc.flat_, 0); gl.uniform4f(loc.tint, ...hex('#2f6fed'), on ? .72 : 0); put(m.V, gl.TRIANGLES);
        if (m.L.length) { gl.uniform1f(loc.flat_, 1); gl.uniform1f(loc.bias, .0006); gl.uniform4f(loc.tint, ...hex(on ? '#0a2f7a' : '#2a2c33'), 1); put(m.L, gl.LINES); }
      };
      for (const p of g.parts) solid(p.mesh, off(p), p.id === sel);
      cables();
      if (v.ball) solid(v.shot, v.ball, false);
      g2.drawImage(glc, 0, glc.height - h, w, h, 0, 0, w, h);
      const z = gizmo();
      if (z) {
        g2.setTransform(dpr, 0, 0, dpr, 0, 0); g2.lineWidth = 4; g2.lineCap = 'round';
        z.ends.forEach((e, i) => { g2.strokeStyle = g2.fillStyle = AX[i][3]; g2.beginPath(); g2.moveTo(...z.s); g2.lineTo(...e); g2.stroke(); g2.beginPath(); g2.arc(e[0], e[1], 9, 0, 7); g2.fill(); g2.fillStyle = '#fff'; g2.font = '600 11px IBM Plex Sans, sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.fillText('XYZ'[i], e[0], e[1] + .5); });
      }
      if (o.onDrawn) o.onDrawn(v);
    };
    if (o.onPick) {
      let d = null;
      const ready = () => built(v.model) && cam.M;
      const xy = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cam.W / r.width, (e.clientY - r.top) * cam.H / r.height]; };
      cv.style.touchAction = 'none';
      cv.addEventListener('pointerdown', (e) => {
        if (!ready()) return;
        const [x, y] = xy(e), z = gizmo(); d = { x, y, x0: x, y0: y, yaw: v.yaw, pitch: v.pitch };
        if (z) { const i = z.ends.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 20); if (i >= 0) { d.axis = i; d.z = z; d.start = ((o.offsets()[z.id]) || [0, 0, 0]).slice(); } }
        try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      });
      cv.addEventListener('pointermove', (e) => {
        if (!d) return; const [x, y] = xy(e);
        if (d.axis != null) {
          const a = d.z.ends[d.axis], q = [a[0] - d.z.s[0], a[1] - d.z.s[1]], l2 = q[0] ** 2 + q[1] ** 2 || 1;
          const t = ((x - d.x0) * q[0] + (y - d.y0) * q[1]) / l2 * d.z.len, n = d.start.slice(); n[d.axis] = Math.round((n[d.axis] + t) * 2) / 2;
          d.now = n; o.onMove(d.z.id, n, false);
        } else { v.yaw = d.yaw - (x - d.x0) * .4; v.pitch = Math.max(-5, Math.min(85, d.pitch + (y - d.y0) * .3)); }
        v.draw();
      });
      const end = (e) => {
        if (!d) return; const [x, y] = xy(e), k = d; d = null;
        if (k.axis != null) { if (k.now) o.onMove(k.z.id, k.now, true, k.start); }
        else if (Math.hypot(x - k.x0, y - k.y0) < 5 && e.type === 'pointerup') o.onPick(v.pick(x, y));
      };
      cv.addEventListener('wheel', (e) => { e.preventDefault(); v.zoom = Math.max(.4, Math.min(6, v.zoom * Math.exp(-e.deltaY * .0015))); v.draw(); }, { passive: false });
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    }
    v.ro = new ResizeObserver(() => v.draw()); v.ro.observe(cv);
    v.fire = (sim) => { // throw a ball along a simple parabola, mm in, cm inside
      if (v.shot) { drop(v.shot.V); }
      v.shot = mesh([{ t: 's', q: (sim.radius || 30) / 10, p: [0, 0, 0], c: sim.color || '#d6ee3f' }]);
      const s = cm(sim.from), u = cm(sim.velocity), g = (sim.gravity ?? 9810) / 20, t0 = performance.now(), pos = (t) => [s[0] + u[0] * t, s[1] + u[1] * t - g * t * t, s[2] + u[2] * t];
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { v.ball = pos(.25); v.draw(); setTimeout(() => { v.ball = null; v.draw(); }, 1200); return; }
      const step = (n) => { const t = Math.max(0, (n - t0) / 1000), p = pos(t); if (t > 2.5 || p[1] < v.shot.hi[1]) { v.ball = null; v.draw(); return; } v.ball = p; v.draw(); requestAnimationFrame(step); };
      requestAnimationFrame(step);
    };
    v.destroy = () => { v.ro.disconnect(); wires.list.forEach(drop); };
    v.size = (id) => { const m = built(v.model).parts.find((k) => k.id === id).mesh; return sub(m.hi, m.lo).map((n) => Math.round(n * 10)); };
    v.draw(); return v;
  }

  return { view, load, has: (id) => cache.has(id), size: (id) => cache.get(id).size };
})();
