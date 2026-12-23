// Small dependency-free WebGL2 viewer. Works in centimetres internally; project files are in millimetres.
import { area, circle, roundRect, triangulate } from './polygon.js';

export const Bench = (() => {
  const D = Math.PI / 180;
  const hex = (c) => [1, 3, 5].map((i) => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2.2); // sRGB to linear
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
  const cm = (a) => (a || [0, 0, 0]).map((v) => v / 10);
  const ZERO = [0, 0, 0];
  function rot(v, r) { // x, then y, then z
    let [x, y, z] = v, c, s;
    if (r[0]) { c = Math.cos(r[0] * D); s = Math.sin(r[0] * D); [y, z] = [y * c - z * s, y * s + z * c]; }
    if (r[1]) { c = Math.cos(r[1] * D); s = Math.sin(r[1] * D); [x, z] = [x * c + z * s, -x * s + z * c]; }
    if (r[2]) { c = Math.cos(r[2] * D); s = Math.sin(r[2] * D); [x, y] = [x * c - y * s, x * s + y * c]; }
    return [x, y, z];
  }
  // how a surface answers light: [metalness, gloss]
  const FINISH = { matte: [0, .06], plastic: [0, .3], gloss: [0, .7], rubber: [0, 0], metal: [1, .75], brushed: [1, .4] };

  // ---- geometry. Every shape becomes triangles (11 floats a corner: place, normal, colour, finish) and edge lines.
  const STRIDE = 11;
  // Every copy of a shape: where its points go and which way its directions turn.
  // repeat: one rule or a list of rules, each {count, step} or {count, turn}
  function copies(m, group) {
    const at = cm(m.at), r = m.rotate || ZERO, gr = group.rotate || ZERO, gp = cm(group.at), rules = [].concat(m.repeat || []), out = [];
    const ax = (v) => m.axis === 'x' ? [v[1], -v[0], v[2]] : m.axis === 'z' ? [v[0], -v[2], v[1]] : v;
    const walk = (i, turns, shift) => {
      if (i === rules.length) {
        out.push({ dir: (v) => { let q = rot(ax(v), r); for (const t of turns) q = rot(q, t); return rot(q, gr); },
          place: (v) => { let q = add(rot(ax(v), r), at); for (const t of turns) q = rot(q, t); return add(rot(add(q, shift), gr), gp); } });
        return;
      }
      const u = rules[i];
      for (let k = 0; k < u.count; k++) walk(i + 1, u.turn ? [...turns, u.turn.map((v) => v * k)] : turns, u.step ? add(shift, cm(u.step.map((v) => v * k))) : shift);
    };
    walk(0, [], ZERO); return out;
  }
  // fine: more facets, for printing
  function copyMesh(m, { dir, place }, V, L, fine) {
    const col = hex(m.color || '#a9b0bb'), fin = FINISH[m.finish] || FINISH.plastic;
    const tri = (a, b, c, na, nb, nc) => { // counterclockwise from outside, which the cut view counts on
      const q = [[a, na], [b, nb], [c, nc]].map(([p, n]) => [place(p), norm(dir(n))]), [x, y, z] = q; if (dot(cross(sub(y[0], x[0]), sub(z[0], x[0])), add(add(x[1], y[1]), z[1])) < 0) q.reverse();
      for (const [p, n] of q) V.push(...p, ...n, ...col, ...fin);
    };
    const quad = (a, b, c, d, na, nb, nc, nd) => { tri(a, b, c, na, nb, nc); tri(a, c, d, na, nc, nd); };
    const line = (a, b) => { if (L) L.push(...place(a), 0, 1, 0, ...col, 0, 0, ...place(b), 0, 1, 0, ...col, 0, 0); };
    const flat = profile(m, fine);
    if (flat) prismMesh(flat, m, tri, quad, line);
    else if (m.shape === 'box') boxMesh(cm(m.size), (m.round || 0) / 10, quad, tri, line);
    else if (m.shape === 'sphere') ballMesh(m.radius / 10, quad, fine);
    else if (m.shape === 'tube') tubeMesh(curve(m.path).map(cm), m.radius / 10, quad, tri, m.radius < 1.5 ? 8 : fine ? 24 : 12);
    else cylMesh((m.radiusBottom ?? m.radius) / 10, (m.radiusTop ?? m.radius) / 10, m.height / 10, (m.wall || 0) / 10, m.open, quad, tri, line, fine);
  }
  const around = (mm, fine) => fine ? Math.max(24, Math.min(144, Math.ceil(Math.PI / Math.acos(1 - Math.min(.9, .04 / mm)) / 4) * 4)) : mm < 1.2 ? 8 : mm < 4 ? 16 : mm < 15 ? 28 : 48;
  // The outline of a plate, or of a box or cylinder with holes, in mm. Null for shapes that need none.
  function profile(m, fine) {
    if (m.shape !== 'plate' && !(m.holes || []).length) return null;
    const outline = m.shape === 'plate' ? m.outline : m.shape === 'box' ? roundRect([0, 0], m.size[0], m.size[2], m.round || 0, fine ? 10 : 6) : circle([0, 0], m.radius, around(m.radius, fine));
    const holes = (m.holes || []).map((h) => h.outline ? h.outline : h.radius ? circle(h.at, h.radius, around(h.radius, fine)) : roundRect(h.at, h.size[0], h.size[1], h.round || 0, fine ? 8 : 4));
    return { outline, holes };
  }
  function prismMesh({ outline, holes }, m, tri, quad, line) {
    const y = (m.shape === 'box' ? m.size[1] : m.height) / 20, at = (p, h) => [p[0] / 10, h, p[1] / 10], U = [0, 1, 0], W = [0, -1, 0];
    for (const [a, b, c] of triangulate(outline, holes)) { tri(at(a, y), at(b, y), at(c, y), U, U, U); tri(at(a, -y), at(b, -y), at(c, -y), W, W, W); }
    [outline, ...holes].forEach((p, k) => {
      const s = (area(p) > 0 ? 1 : -1) * (k ? -1 : 1), n = p.map((a, i) => { const b = p[(i + 1) % p.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l * s, 0, -(b[0] - a[0]) / l * s]; });
      p.forEach((a, i) => {
        const j = (i + 1) % p.length, b = p[j], soft = (x, z) => dot(x, z) > .8 ? norm(add(x, z)) : z, na = soft(n[(i + p.length - 1) % p.length], n[i]), nb = soft(n[j], n[i]);
        quad(at(a, -y), at(b, -y), at(b, y), at(a, y), na, nb, nb, na);
        line(at(a, y), at(b, y)); line(at(a, -y), at(b, -y)); if (dot(n[(i + p.length - 1) % p.length], n[i]) <= .8) line(at(a, -y), at(a, y));
      });
    });
  }
  function boxMesh([w, h, d], round, quad, tri, line) {
    const x = w / 2, y = h / 2, z = d / 2, R = Math.min(round, x, z);
    if (!R) {
      const H = [x, y, z];
      for (let i = 0; i < 3; i++) for (const s of [-1, 1]) {
        const n = [0, 0, 0]; n[i] = s; const u = (i + 1) % 3, v = (i + 2) % 3;
        const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = [0, 0, 0]; p[i] = s * H[i]; p[u] = a * H[u]; p[v] = b * H[v]; return p; });
        quad(...q, n, n, n, n);
        if (i !== 1) line(q[0], q[1]), line(q[2], q[3]); else for (let k = 0; k < 4; k++) line(q[k], q[(k + 1) % 4]);
      }
      return;
    }
    const ring = [], N = R > .25 ? 7 : 4; // rounded corners as seen from above
    for (const [cx, cz, a0] of [[x - R, z - R, 0], [-x + R, z - R, 90], [-x + R, -z + R, 180], [x - R, -z + R, 270]]) for (let k = 0; k <= N; k++) { const a = (a0 + 90 * k / N) * D; ring.push([cx + R * Math.cos(a), cz + R * Math.sin(a), Math.cos(a), Math.sin(a)]); }
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], na = [a[2], 0, a[3]], nb = [b[2], 0, b[3]], U = [0, 1, 0], W = [0, -1, 0];
      quad([a[0], -y, a[1]], [b[0], -y, b[1]], [b[0], y, b[1]], [a[0], y, a[1]], na, nb, nb, na);
      tri([0, y, 0], [a[0], y, a[1]], [b[0], y, b[1]], U, U, U); tri([0, -y, 0], [a[0], -y, a[1]], [b[0], -y, b[1]], W, W, W);
      line([a[0], y, a[1]], [b[0], y, b[1]]); line([a[0], -y, a[1]], [b[0], -y, b[1]]);
    });
  }
  function cylMesh(r1, r2, H, wall, open, quad, tri, line, fine) {
    const h = H / 2, S = around(Math.max(r1, r2) * 10, fine), sl = (r1 - r2) / H;
    for (let k = 0; k < S; k++) {
      const a = k / S * 2 * Math.PI, b = (k + 1) / S * 2 * Math.PI, A = [Math.cos(a), Math.sin(a)], B = [Math.cos(b), Math.sin(b)];
      const p = (q, r, y) => [q[0] * r, y, q[1] * r], n = (q, s) => [q[0] * s, sl * s, q[1] * s], U = [0, 1, 0], W = [0, -1, 0];
      quad(p(A, r1, -h), p(B, r1, -h), p(B, r2, h), p(A, r2, h), n(A, 1), n(B, 1), n(B, 1), n(A, 1));
      line(p(A, r1, -h), p(B, r1, -h)); line(p(A, r2, h), p(B, r2, h));
      if (wall) {
        const i1 = Math.max(0, r1 - wall), i2 = Math.max(0, r2 - wall);
        quad(p(A, i1, -h), p(B, i1, -h), p(B, i2, h), p(A, i2, h), n(A, -1), n(B, -1), n(B, -1), n(A, -1));
        quad(p(A, i2, h), p(B, i2, h), p(B, r2, h), p(A, r2, h), U, U, U, U); quad(p(A, i1, -h), p(B, i1, -h), p(B, r1, -h), p(A, r1, -h), W, W, W, W);
        line(p(A, i1, -h), p(B, i1, -h)); line(p(A, i2, h), p(B, i2, h));
      } else if (!open) { tri([0, h, 0], p(A, r2, h), p(B, r2, h), U, U, U); tri([0, -h, 0], p(A, r1, -h), p(B, r1, -h), W, W, W); }
    }
  }
  function ballMesh(q, quad, fine) {
    const R = fine ? 32 : q < .4 ? 8 : 20, S = R * 2, pt = (i, j) => { const a = i / R * Math.PI, b = j / S * 2 * Math.PI; return [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]; };
    for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) { const n = [pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j)]; quad(...n.map((v) => mul(v, q)), ...n); }
  }
  // A smooth line through every point of a tube's path (centripetal Catmull-Rom, so it does not loop between uneven points).
  function curve(p) {
    if (p.length < 3) return p;
    const q = [sub(mul(p[0], 2), p[1]), ...p, sub(mul(p[p.length - 1], 2), p[p.length - 2])], out = [p[0]], mix = (a, b, s, e, t) => add(mul(a, (e - t) / (e - s)), mul(b, (t - s) / (e - s)));
    for (let i = 1; i < q.length - 2; i++) {
      const [a, b, c, d] = q.slice(i - 1, i + 3), gap = (u, v) => Math.sqrt(Math.hypot(...sub(u, v))), s = gap(a, b), e = s + gap(b, c), f = e + gap(c, d), n = Math.max(2, Math.min(12, Math.ceil(Math.hypot(...sub(b, c)) / 6)));
      for (let k = 1; k <= n; k++) {
        const t = s + (e - s) * k / n, x = mix(a, b, 0, s, t), y = mix(b, c, s, e, t), z = mix(c, d, e, f, t);
        out.push(k === n ? c : mix(mix(x, y, 0, e, t), mix(y, z, s, f, t), s, e, t));
      }
    }
    return out;
  }
  function tubeMesh(p, r, quad, tri, k) {
    const way = p.map((_, i) => norm(sub(p[Math.min(p.length - 1, i + 1)], p[Math.max(0, i - 1)])));
    let side = norm(cross(way[0], Math.abs(way[0][1]) > .9 ? [1, 0, 0] : [0, 1, 0]));
    const ring = p.map((c, i) => { side = norm(sub(side, mul(way[i], dot(side, way[i])))); const up = cross(way[i], side); return Array.from({ length: k }, (_, j) => { const a = j / k * 2 * Math.PI, n = add(mul(side, Math.cos(a)), mul(up, Math.sin(a))); return [add(c, mul(n, r)), n]; }); }); // each ring follows the last, so the tube does not twist
    ring.forEach((a, i) => a.forEach((v, j) => {
      const w = a[(j + 1) % k];
      if (i < ring.length - 1) { const [x, y] = [ring[i + 1][(j + 1) % k], ring[i + 1][j]]; quad(v[0], w[0], x[0], y[0], v[1], w[1], x[1], y[1]); }
      if (!i || i === ring.length - 1) { const n = mul(way[i], i ? 1 : -1); tri(p[i], v[0], w[0], n, n, n); }
    }));
  }
  const smallest = (m) => m.shape === 'plate' ? m.height * 2 : m.shape === 'box' ? Math.min(...m.size) * 2 : m.shape === 'sphere' || m.shape === 'tube' ? 0 : Math.min(2 * (m.radiusBottom ?? m.radius), m.height * 2);
  function buildMesh(shapes, group) {
    const V = [], L = [], fills = new Map(); // fills: the closed shapes of each colour, as [first corner, corners], and their volume
    for (const s of shapes) for (const c of copies(s, group)) {
      const from = V.length; copyMesh(s, c, V, smallest(s) >= 3 ? L : null); // no outlines on tiny details
      if (s.open && !s.wall && !(s.holes || []).length) continue;
      const k = s.color || '#a9b0bb', f = fills.get(k) || { color: hex(k), runs: [], volume: 0 }, last = f.runs[f.runs.length - 1], n = (V.length - from) / STRIDE; fills.set(k, f);
      if (last && last[0] + last[1] === from / STRIDE) last[1] += n; else f.runs.push([from / STRIDE, n]);
      for (let i = from; i < V.length; i += STRIDE * 3) { const j = i + STRIDE, l = j + STRIDE; f.volume += (V[i] * (V[j + 1] * V[l + 2] - V[j + 2] * V[l + 1]) + V[i + 1] * (V[j + 2] * V[l] - V[j] * V[l + 2]) + V[i + 2] * (V[j] * V[l + 1] - V[j + 1] * V[l])) / 6; }
    }
    return { V: new Float32Array(V), L: new Float32Array(L), fills: [...fills.values()] };
  }
  // Each shape and copy on its own, in mm, with its place as three axes and an origin. For printing.
  function solids(shapes) {
    return shapes.flatMap((m) => copies(m, {}).map((c) => { const V = []; copyMesh(m, c, V, null, true); return { shape: m, V, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(c.dir), at: mul(c.place(ZERO), 10) }; }));
  }
  function bounds(list) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const V of list) for (let i = 0; i < V.length; i += STRIDE) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i + k]); hi[k] = Math.max(hi[k], V[i + k]); }
    return { lo, hi, mid: mul(add(lo, hi), .5) };
  }

  // ---- GPU
  let gl, glc, main, depth, shadowBuf, shadowMap, dead = false;
  const SH = 2048, LIGHT = norm([-.45, 1, .55]);
  const VS = `#version 300 es
  in vec3 p,n,c; in vec2 f; uniform mat4 M,T,S; uniform vec3 eye; uniform vec4 cut; uniform float bias; out vec3 vn,vc,ve; out vec2 vf,vp; out vec4 vs; out float vk;
  void main(){ vec4 w=T*vec4(p,1.); vk=dot(cut,w); vp=p.xz; vn=mat3(T)*n; vc=c; vf=f; ve=eye-w.xyz; vs=S*w; gl_Position=M*w; gl_Position.z-=bias*gl_Position.w; }`;
  const FS = `#version 300 es
  precision highp float; precision highp sampler2DShadow;
  in vec3 vn,vc,ve; in vec2 vf,vp; in vec4 vs; in float vk; uniform vec4 tint; uniform vec3 hatch; uniform int mode; uniform sampler2DShadow map; uniform vec3 sun; out vec4 o;
  float lit(float b){ vec3 q=vs.xyz*.5+.5; if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))) return 1.; float s=0.;
    for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++) s+=texture(map,vec3(q.xy+vec2(i,j)*1.3/${SH}.,q.z-b)); return s/25.; }
  vec3 room(vec3 r,float g){ float t=r.y*.5+.5, e=mix(.35,.06,g);
    vec3 k=mix(vec3(.16,.165,.18),vec3(.8,.83,.88),smoothstep(.5-e*1.6,.5+e*2.,t)); // floor to ceiling
    k+=vec3(1.5)*smoothstep(.93-e,.97,dot(r,normalize(vec3(-.5,.75,.6)))); k+=vec3(.5)*smoothstep(.86-e,.95,dot(r,normalize(vec3(.9,.35,.25)))); return k; }
  void main(){
    if(vk<0.) discard;                                                                       // cut away
    if(mode==1){ float a=tint.a; o=vec4(pow(tint.rgb,vec3(1./2.2))*a,a); return; }         // flat line or grid
    if(mode==2){ float a=(1.-lit(.002))*tint.a; o=vec4(vec3(.07,.09,.13)*a,a); return; }    // shadow on the ground
    if(mode==3){ o=vec4(pow(vc*.18,vec3(1./2.2))*.5,.5); return; }                          // edge of a part
    if(mode==4){ float x=(vp.x*hatch.y+vp.y*hatch.z)*hatch.x, w=fwidth(x), l=1.-smoothstep(.07,.07+w*1.2,abs(fract(x)-.5)); // the face of the cut, hatched
      vec3 b=mix(tint.rgb,vec3(1.),.12), h=dot(tint.rgb,vec3(.21,.72,.07))<.05?b+.11:b*.42; o=vec4(pow(mix(b,h,l*.8),vec3(1./2.2)),1.); return; }
    vec3 n=normalize(vn), v=normalize(ve); if(dot(n,v)<0.) n=-n;
    float d=max(dot(n,sun),0.), s=d>0.?lit(.0012+.004*(1.-d)):0., m=vf.x, g=vf.y;
    vec3 base=mix(vc,tint.rgb,tint.a), amb=mix(vec3(.3,.3,.32),vec3(.62,.65,.7),n.y*.5+.5);
    vec3 r=reflect(-v,n), e=room(r,g); float fr=pow(1.-max(dot(n,v),0.),5.);
    vec3 body=base*(amb+vec3(1.02,1.,.96)*d*s*.85)+e*g*(.05+.5*fr)*(.5+.5*s);
    vec3 metal=base*(e*1.15+vec3(.35)*d*s)*(.72+.28*s)+e*fr*.3;
    vec3 k=mix(body,metal,m); k=k/(1.+max(k-.8,0.)*.6); o=vec4(pow(k,vec3(1./2.2)),1.); }`;
  const DVS = `#version 300 es
  in vec3 p; uniform mat4 T,S; uniform vec4 cut; out float vk; void main(){ vec4 w=T*vec4(p,1.); vk=dot(cut,w); gl_Position=S*w; }`;
  const DFS = `#version 300 es
  precision highp float; in float vk; out vec4 o; void main(){ if(vk<0.) discard; o=vec4(1.); }`;
  function program(vs, fs, names) {
    const prog = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(prog, x); }
    ['p', 'n', 'c', 'f'].forEach((k, i) => gl.bindAttribLocation(prog, i, k)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    return { prog, ...Object.fromEntries(names.map((k) => [k, gl.getUniformLocation(prog, k)])) };
  }
  function boot() {
    if (gl || dead) return;
    glc = document.createElement('canvas'); glc.width = 1200; glc.height = 900;
    gl = glc.getContext('webgl2', { antialias: true, alpha: true, stencil: true, preserveDrawingBuffer: true });
    if (!gl) { dead = true; return; }
    main = program(VS, FS, ['M', 'T', 'S', 'eye', 'bias', 'tint', 'mode', 'map', 'sun', 'cut', 'hatch']); depth = program(DVS, DFS, ['T', 'S', 'cut']);
    const tex = shadowMap = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SH, SH, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    shadowBuf = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0); gl.drawBuffers([gl.NONE]); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
  }
  const bufs = new WeakMap();
  const buf = (arr) => { let b = bufs.get(arr); if (!b) { b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); bufs.set(arr, b); } return b; };
  const drop = (arr) => { const b = arr && bufs.get(arr); if (b) { gl.deleteBuffer(b); bufs.delete(arr); } };
  function put(arr, kind, runs) {
    if (!arr.length) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf(arr));
    [[3, 0], [3, 12], [3, 24], [2, 36]].forEach(([n, o], i) => gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, o));
    if (runs) for (const [from, n] of runs) gl.drawArrays(kind, from, n); else gl.drawArrays(kind, 0, arr.length / STRIDE);
  }

  // ---- scenes
  const cache = new Map(), built = (id) => cache.get(id);
  // Register or replace a scene. parts: [{id, shapes, at, rotate}] in mm, or {id, mesh} with a finished mesh in cm.
  // A screw also has {kind, follows, out}: it moves with the part "follows", is selected by its kind, and leaves along "out" (mm) when exploded.
  // Shapes marked "moving" (a shaft, a servo horn) turn on their own; without any, the whole part turns.
  function load(id, list) {
    const old = cache.get(id); if (old) for (const p of old.parts) for (const m of [p.fixed, p.moving]) if (m) { drop(m.V); drop(m.L); }
    const parts = list.map((p) => {
      if (p.mesh) return { id: p.id, at: ZERO, rotate: ZERO, fixed: p.mesh, moving: null, box: bounds([p.mesh.V]) };
      const mv = p.shapes.filter((s) => s.moving), fixed = buildMesh(p.shapes.filter((s) => !s.moving), p), moving = mv.length ? buildMesh(mv, p) : null;
      return { id: p.id, kind: p.kind, follows: p.follows, out: p.out && cm(p.out), at: cm(p.at), rotate: p.rotate || ZERO, fixed, moving, box: bounds(moving ? [fixed.V, moving.V] : [fixed.V]) };
    });
    for (const p of parts) if (p.follows) p.host = parts.find((q) => q.id === p.follows);
    const lo = [0, 1, 2].map((k) => Math.min(...parts.map((p) => p.box.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...parts.map((p) => p.box.hi[k])));
    cache.set(id, { parts, mid: mul(add(lo, hi), .5), rad: Math.hypot(...sub(hi, lo)) / 2, floor: lo[1], size: sub(hi, lo).map((v) => Math.round(v * 10)) });
  }
  const flat = (pts) => new Float32Array(pts.flatMap((p) => [...p, 0, 1, 0, 0, 0, 0, 0, 0]));
  const GRID = (() => { const L = [], R = 60; for (let i = -R; i <= R; i += 5) L.push([i, 0, -R], [i, 0, R], [-R, 0, i], [R, 0, i]); return flat(L); })();
  const FLOOR = flat([[-400, 0, -400], [400, 0, -400], [400, 0, 400], [-400, 0, -400], [400, 0, 400], [-400, 0, 400]]);
  // A square in the plane y = 0 and its outline, stretched over the cut.
  const SHEET = flat([[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, -1], [1, 0, 1], [-1, 0, 1]]), RIM = flat([[-1, 0, -1], [1, 0, -1], [1, 0, -1], [1, 0, 1], [1, 0, 1], [-1, 0, 1], [-1, 0, 1], [-1, 0, -1]]);
  const lay = (u, a, n, w, b, at) => new Float32Array([...mul(u, a), 0, ...n, 0, ...mul(w, b), 0, ...at, 1]);
  const WHOLE = [0, 0, 0, 1]; // a cut that takes nothing
  const shift = (v) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0], v[1], v[2], 1]);
  function turn(axis, deg, pivot, move) { // rotate about an axis through pivot, then shift
    const [x, y, z] = norm(axis), c = Math.cos(deg * D), s = Math.sin(deg * D), k = 1 - c;
    const m = [c + x * x * k, y * x * k + z * s, z * x * k - y * s, x * y * k - z * s, c + y * y * k, z * y * k + x * s, x * z * k + y * s, y * z * k - x * s, c + z * z * k];
    const q = [m[0] * pivot[0] + m[3] * pivot[1] + m[6] * pivot[2], m[1] * pivot[0] + m[4] * pivot[1] + m[7] * pivot[2], m[2] * pivot[0] + m[5] * pivot[1] + m[8] * pivot[2]], t = add(sub(pivot, q), move);
    return new Float32Array([m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, t[0], t[1], t[2], 1]);
  }
  // A cable along points in cm.
  function tube(pts, color, radius) {
    const V = [], c = hex(color), k = 8, ring = pts.map((p, i) => {
      const d = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)])), s = norm(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), u = cross(s, d);
      return Array.from({ length: k }, (_, j) => { const q = j / k * 2 * Math.PI, m = add(mul(s, Math.cos(q)), mul(u, Math.sin(q))); return [add(p, mul(m, radius)), m]; });
    });
    for (let i = 0; i < ring.length - 1; i++) for (let j = 0; j < k; j++) { const q = [ring[i][j], ring[i][(j + 1) % k], ring[i + 1][(j + 1) % k], ring[i + 1][j]]; for (const x of [0, 1, 2, 0, 2, 3]) V.push(...q[x][0], ...q[x][1], ...c, 0, .35); }
    return new Float32Array(V);
  }
  // A loose cable, for the exploded view.
  function sag(a, b) {
    const top = Math.max(a[1], b[1]) + 2, c1 = [a[0] * .8 + b[0] * .2, top, a[2] * .8 + b[2] * .2], c2 = [a[0] * .2 + b[0] * .8, top, a[2] * .2 + b[2] * .8];
    return Array.from({ length: 25 }, (_, i) => { const t = i / 24, u = 1 - t; return add(add(mul(a, u * u * u), mul(c1, 3 * u * u * t)), add(mul(c2, 3 * u * t * t), mul(b, t * t * t))); });
  }

  // One view = one 2D canvas; all views share one WebGL context.
  // o: {model, yaw, pitch, zoom, ground, grid, tool(), offsets(), apart(), selected(), hidden(), cables(), onPick, onMove, onDrawn}
  function view(cv, o) {
    boot();
    // explode: 0 is together, 1 is every part where apart() puts it: {id: [x, y, z]} in mm
    // cut: {n, t, whole(id), rim}. n points to the side that is taken away, null means towards the viewer; t is how deep, from 0 to 1
    const v = { yaw: o.yaw ?? 38, pitch: o.pitch ?? 24, zoom: o.zoom ?? 1, explode: 0, cut: null, depth: 0, model: o.model, pose: null, line: null };
    let cam = {}, spots = new Map(), knife = null;
    const own = (p) => (o.offsets && o.offsets()[(p.host || p).id]) || ZERO;
    // Where everything is now: spots holds how far the exploded view moves each part. Everything rises until the lowest part clears the floor.
    function place() {
      const g = built(v.model), k = v.explode; spots = new Map(); if (!k) return { mid: g.mid, rad: g.rad };
      let low = g.floor; const to = o.apart ? o.apart() : {}, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const p of g.parts) { const e = mul(p.host ? add(cm(to[p.host.id]), p.out) : cm(to[p.id]), k); spots.set(p, e); if (!lost(p)) low = Math.min(low, p.box.lo[1] + e[1]); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p.box.lo[i] + e[i]); hi[i] = Math.max(hi[i], p.box.hi[i] + e[i]); } }
      const up = g.floor - low; for (const e of spots.values()) e[1] += up;
      const c = mul(add(lo, hi), .5), t = Math.min(1, k * 2); let r = 0; // the far corners of an open model are often empty, so measure to the parts themselves
      for (const p of g.parts) r = Math.max(r, Math.hypot(...[0, 1, 2].map((i) => Math.abs(p.box.mid[i] + spots.get(p)[i] - (i === 1 ? up : 0) - c[i]) + (p.box.hi[i] - p.box.lo[i]) / 2)));
      return { mid: add(c, [0, up, 0]), rad: Math.hypot(...sub(hi, lo)) / 2 * (1 - t) + r * t };
    }
    const far = (p) => spots.get(p) || ZERO, off = (p) => add(own(p), far(p));
    const lost = (p) => { const h = o.hidden && o.hidden(); return !!h && (h.has(p.id) || h.has(p.kind) || h.has(p.follows)); };
    // pose: {partId: {angle, axis, pivot, slide}} with axis and pivot in the part's own frame, mm and degrees
    const mats = (p) => {
      const q = p.host || p, u = off(p), a = v.pose && v.pose[q.id]; if (!a) { const t = shift(u); return [t, t]; }
      const s = add(u, cm(a.slide)); if (!a.angle) { const t = shift(s); return [t, t]; }
      const t = turn(rot(a.axis, q.rotate), a.angle, add(q.at, rot(cm(a.pivot), q.rotate)), s); if (p.host) return q.moving ? [shift(s), t] : [t, t]; return [p.moving ? shift(s) : t, t];
    };
    function setup() {
      const W = cv.clientWidth || 200, H = cv.clientHeight || 150, g = place(), a = W / H, f = Math.tan(14 * D);
      const dist = g.rad / Math.sin(14 * D) / Math.min(1, a * .95) / v.zoom * (o.fit ?? .95);
      const cy = Math.cos(v.yaw * D), sy = Math.sin(v.yaw * D), cp = Math.cos(v.pitch * D), sp = Math.sin(v.pitch * D);
      const back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = cross(back, right), eye = add(g.mid, mul(back, dist));
      const n = dist * .05, fr = dist * 8, X = 1 / (f * a), Y = 1 / f, A = (fr + n) / (n - fr), B = 2 * fr * n / (n - fr), tx = -dot(right, eye), ty = -dot(up, eye), tz = -dot(back, eye);
      cam = { W, H, a, f, dist, back, right, up, eye };
      cam.M = new Float32Array([right[0] * X, up[0] * Y, back[0] * A, -back[0], right[1] * X, up[1] * Y, back[1] * A, -back[1], right[2] * X, up[2] * Y, back[2] * A, -back[2], tx * X, ty * Y, tz * A + B, -tz]);
      const e = g.rad * 1.25, lr = norm(cross([0, 0, 1], LIGHT)), lu = cross(LIGHT, lr), k = 1 / e, z = 1 / (e * 2.5), c = g.mid; // light camera
      cam.S = new Float32Array([lr[0] * k, lu[0] * k, -LIGHT[0] * z, 0, lr[1] * k, lu[1] * k, -LIGHT[1] * z, 0, lr[2] * k, lu[2] * k, -LIGHT[2] * z, 0, -dot(lr, c) * k, -dot(lu, c) * k, dot(LIGHT, c) * z, 1]);
      cam.rad = g.rad; knife = v.cut && slice();
    }
    function slice() {
      // the cut runs through the model as it stands together, so in the exploded view every part keeps its own piece of it
      const n = v.cut.n ? norm(v.cut.n) : cam.back, u = norm(cross(Math.abs(n[1]) > .9 ? [0, 0, 1] : [0, 1, 0], n)), q = cross(n, u), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const p of built(v.model).parts) if (!p.host && !lost(p)) { const m = add(p.box.mid, own(p)), h = mul(sub(p.box.hi, p.box.lo), .5); [n, u, q].forEach((x, i) => { const c = dot(x, m), r = Math.abs(x[0]) * h[0] + Math.abs(x[1]) * h[1] + Math.abs(x[2]) * h[2]; lo[i] = Math.min(lo[i], c - r); hi[i] = Math.max(hi[i], c + r); }); }
      if (lo[0] > hi[0]) return null;
      const d = hi[0] + .01 - v.cut.t * (hi[0] - lo[0] + .02); v.depth = Math.max(0, hi[0] - d) * 10;
      return { n, u, q, d, size: [hi[1] - lo[1], hi[2] - lo[2]].map((x) => x / 2 + cam.rad * .04), at: add(mul(n, d), add(mul(u, (lo[1] + hi[1]) / 2), mul(q, (lo[2] + hi[2]) / 2))) };
    }
    // What stays of a part, as a plane: the side where a*x + b*y + c*z + d is above zero.
    const kept = (p) => !knife || (v.cut.whole && v.cut.whole(p.host ? null : p.id)) ? WHOLE : [...mul(knife.n, -1), knife.d + dot(knife.n, far(p))];
    v.project = (p) => { const d = sub(p, cam.eye), z = -dot(d, cam.back); return [cam.W / 2 * (1 + dot(d, cam.right) / (z * cam.f * cam.a)), cam.H / 2 * (1 - dot(d, cam.up) / (z * cam.f))]; };
    v.partPoint = (id, p) => { const q = built(v.model).parts.find((k) => k.id === id), a = v.pose && v.pose[id]; return add(add(p || q.box.mid, off(q)), a ? cm(a.slide) : ZERO); };
    v.pick = (x, y) => {
      const d = norm(add(add(mul(cam.right, (x / cam.W * 2 - 1) * cam.f * cam.a), mul(cam.up, (1 - y / cam.H * 2) * cam.f)), mul(cam.back, -1)));
      let best = null;
      for (const q of built(v.model).parts) {
        if (lost(q)) continue;
        const e = sub(cam.eye, off(q)); // skip parts whose bounding box the ray misses
        let t0 = 0, t1 = 1e9; for (let k = 0; k < 3; k++) { const i = 1 / (d[k] || 1e-9), a = (q.box.lo[k] - e[k]) * i, b = (q.box.hi[k] - e[k]) * i; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
        if (t0 > t1) continue;
        const cut = kept(q), c0 = dot(cut, cam.eye) + cut[3], c1 = dot(cut, d), tc = c0 < 0 && c1 > 0 ? -c0 / c1 : 0; let deep = 0; // tc: where the ray meets the cut, deep: how many solids it is in there
        for (const m of [q.fixed, q.moving]) for (let i = 0, V = m ? m.V : []; i < V.length; i += STRIDE * 3) {
          const j = i + STRIDE, l = j + STRIDE, a = [V[i], V[i + 1], V[i + 2]], e1 = sub([V[j], V[j + 1], V[j + 2]], a), e2 = sub([V[l], V[l + 1], V[l + 2]], a);
          const h = cross(d, e2), k = dot(e1, h); if (Math.abs(k) < 1e-12) continue;
          const s = sub(e, a), u = dot(s, h) / k; if (u < 0 || u > 1) continue;
          const w = cross(s, e1), t2 = dot(d, w) / k; if (t2 < 0 || u + t2 > 1) continue;
          const t = dot(e2, w) / k; if (tc && t > tc) deep += k < 0 ? 1 : -1; if (t > 0 && c0 + c1 * t >= 0 && (!best || t < best.t)) best = { t, id: q.kind || q.id, on: q.follows, p: add(e, mul(d, t)) };
        }
        if (deep > 0 && (!best || tc <= best.t)) best = { t: tc, id: q.kind || q.id, on: q.follows, p: add(e, mul(d, tc)) };
      }
      return best;
    };
    const AX = [[1, 0, 0, '#e23b2a'], [0, 1, 0, '#17181c'], [0, 0, 1, '#1b5fd9']];
    const gizmo = () => {
      const id = o.selected && o.selected(); if (!id || v.pose || !o.tool || o.tool() !== 'move' || !built(v.model).parts.some((p) => p.id === id)) return null;
      const c = v.partPoint(id), len = cam.dist * .085, s = v.project(c);
      return { id, s, len, ends: AX.map((a) => v.project(add(c, mul(a, len)))) };
    };
    // cables(): [{points (mm), from, to, color, radius (mm)}], the same array as long as nothing changed
    let wires = { of: null, explode: 0, list: [] };
    const cables = () => {
      const list = o.cables ? o.cables() : null; if (list === wires.of && v.explode === wires.explode) return wires.list;
      wires.list.forEach(drop);
      const parts = built(v.model).parts, ease = Math.min(1, v.explode * 2.5), mix = ease * ease * (3 - 2 * ease); // the routed cable turns into a loose one as its ends move apart
      const loose = (w) => {
        const p = w.points.map(cm); if (!v.explode) return p;
        const [a, b] = [w.from, w.to].map((id) => far(parts.find((k) => k.id === id))), len = p.map(() => 0); for (let i = 1; i < p.length; i++) len[i] = len[i - 1] + Math.hypot(...sub(p[i], p[i - 1]));
        const soft = sag(add(p[0], a), add(p[p.length - 1], b)), all = len[len.length - 1] || 1; if (mix === 1) return soft;
        return p.map((q, i) => { const t = len[i] / all, x = t * (soft.length - 1), j = Math.min(soft.length - 2, Math.floor(x)); return add(mul(add(q, add(mul(a, 1 - t), mul(b, t))), 1 - mix), mul(add(mul(soft[j], j + 1 - x), mul(soft[j + 1], x - j)), mix)); });
      };
      wires = { of: list, explode: v.explode, list: (list || []).map((w) => tube(loose(w), w.color, w.radius / 10)) };
      return wires.list;
    };
    // Closes the solids that the cut opened. Per part and colour: count into how many solids each pixel looks, and paint the cut where it is not zero.
    function caps(draws, pass) {
      const U = main, list = [], { n, u, q, d } = knife, px = 2 * cam.dist * cam.f / cam.H, lines = 1 / 2 ** Math.round(Math.log2(px * 8)), blue = hex('#2f6fed'), R = cam.rad * 4;
      draws.forEach(([m, T, on, , cut, p]) => {
        if (cut === WHOLE || !m.fills || !p) return; const w = p.box, h = mul(sub(w.hi, w.lo), .5), e = dot(n, add(w.mid, own(p))) - d; if (!v.pose && Math.abs(e) > Math.abs(n[0]) * h[0] + Math.abs(n[1]) * h[1] + Math.abs(n[2]) * h[2]) return;
        const i = built(v.model).parts.indexOf(p); for (const f of m.fills) list.push({ m, T, cut, f, at: far(p), way: i % 2 ? 1 : -1, wide: i % 4 > 1 ? .72 : 1, color: on ? add(mul(f.color, .3), mul(blue, .7)) : f.color });
      });
      list.sort((a, b) => b.f.volume - a.f.volume); gl.enable(gl.STENCIL_TEST); gl.depthFunc(gl.LEQUAL); // small things inside big ones come last
      for (const c of list) {
        gl.colorMask(false, false, false, false); gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.stencilFunc(gl.ALWAYS, 0, 255); gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.DECR_WRAP); gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
        gl.uniform4f(U.cut, ...c.cut); gl.uniformMatrix4fv(U.T, false, c.T); pass(1, [0, 0, 0, 1]); put(c.m.V, gl.TRIANGLES, c.f.runs);
        gl.colorMask(true, true, true, true); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.stencilFunc(gl.NOTEQUAL, 0, 255); gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
        gl.uniform4f(U.cut, ...WHOLE); gl.uniformMatrix4fv(U.T, false, lay(u, R, n, q, R, add(knife.at, c.at))); gl.uniform3f(U.hatch, lines * R * c.wide * .707, 1, c.way); pass(4, [...c.color, 1]); put(SHEET, gl.TRIANGLES);
      }
      gl.disable(gl.STENCIL_TEST); gl.depthFunc(gl.LESS);
    }
    // The direction towards the viewer, for a cut that has to stay where it is.
    v.facing = () => cam.back.slice();
    v.draw = () => {
      if (!cv.isConnected || !built(v.model)) return;
      setup();
      const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(cam.W * dpr), h = Math.round(cam.H * dpr);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const g2 = cv.getContext('2d'); g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, w, h);
      if (dead) { g2.font = 16 * dpr + 'px sans-serif'; g2.fillText('3D needs WebGL 2 in this browser', 20 * dpr, 40 * dpr); return; }
      if (glc.width < w || glc.height < h) { glc.width = Math.max(glc.width, w); glc.height = Math.max(glc.height, h); }
      const g = built(v.model), sel = o.selected && o.selected(), still = shift(ZERO), draws = [];
      for (const p of g.parts) { if (lost(p)) continue; const [a, b] = mats(p); const cut = kept(p); draws.push([p.fixed, a, !!sel && (p.id === sel || p.kind === sel), !!sel && p.kind === sel, cut, p]); if (p.moving) draws.push([p.moving, b, p.id === sel, false, cut, p]); }
      const cord = knife && !v.explode && !v.cut.whole ? [...mul(knife.n, -1), knife.d] : WHOLE; const ends = knife && v.explode ? o.cables && o.cables() : null; // a loose cable goes when one of its ends is cut away
      cables().forEach((V, i) => { const w = ends && ends[i], q = w && w.points; if (!w || [[w.from, q[0]], [w.to, q[q.length - 1]]].every(([id, x]) => { const c = kept(g.parts.find((p) => p.id === id)); return dot(c, add(cm(x), far(g.parts.find((p) => p.id === id)))) + c[3] >= 0; })) draws.push([{ V }, still, false, false, cord]); });
      // what the light sees
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuf); gl.viewport(0, 0, SH, SH); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(depth.prog); gl.uniformMatrix4fv(depth.S, false, cam.S);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
      for (const [m, T, , , cut] of draws) { gl.uniform4f(depth.cut, ...cut); gl.uniformMatrix4fv(depth.T, false, T); put(m.V, gl.TRIANGLES); }
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      // what the camera sees
      const U = main; gl.useProgram(U.prog); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.uniformMatrix4fv(U.M, false, cam.M); gl.uniformMatrix4fv(U.S, false, cam.S); gl.uniform3f(U.eye, ...cam.eye); gl.uniform3f(U.sun, ...LIGHT); gl.uniform1i(U.map, 0); gl.uniform4f(U.cut, ...WHOLE);
      const pass = (mode, tint, bias = 0) => { gl.uniform1i(U.mode, mode); gl.uniform4f(U.tint, ...tint); gl.uniform1f(U.bias, bias); };
      gl.uniformMatrix4fv(U.T, false, shift([0, g.floor, 0])); gl.enable(gl.BLEND); gl.depthMask(false);
      if (o.grid) { pass(1, [...hex(o.grid), 1]); put(GRID, gl.LINES); }
      if (v.pitch > 0) { pass(2, [0, 0, 0, .34]); put(FLOOR, gl.TRIANGLES); }
      gl.disable(gl.BLEND); gl.depthMask(true);
      for (const [m, T, on, , cut] of draws) { gl.uniform4f(U.cut, ...cut); gl.uniformMatrix4fv(U.T, false, T); pass(0, [...hex('#2f6fed'), on ? .7 : 0]); put(m.V, gl.TRIANGLES); }
      if (knife) caps(draws, pass);
      gl.enable(gl.BLEND); gl.depthMask(false);
      for (const [m, T, , , cut] of draws) if (m.L) { gl.uniform4f(U.cut, ...cut); gl.uniformMatrix4fv(U.T, false, T); pass(3, [0, 0, 0, 0], .0002); put(m.L, gl.LINES); }
      gl.uniform4f(U.cut, ...WHOLE);
      if (knife && v.cut.rim && !v.explode) { gl.uniformMatrix4fv(U.T, false, lay(knife.u, knife.size[0], knife.n, knife.q, knife.size[1], knife.at)); pass(1, [...hex('#1f5fe0'), .55]); put(RIM, gl.LINES); }
      if (draws.some((x) => x[3])) { // chosen screws show through everything
        gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
        for (const [m, T, , through] of draws) if (through) { gl.uniformMatrix4fv(U.T, false, T); pass(0, [...hex('#2f6fed'), .7]); put(m.V, gl.TRIANGLES); }
        gl.enable(gl.BLEND); gl.depthMask(false);
      }
      if (v.line) { gl.uniformMatrix4fv(U.T, false, still); pass(1, [...hex('#1f5fe0'), .9]); put(v.line, gl.LINES); }
      gl.disable(gl.BLEND); gl.depthMask(true);
      g2.drawImage(glc, 0, glc.height - h, w, h, 0, 0, w, h);
      const z = gizmo();
      if (z) {
        g2.setTransform(dpr, 0, 0, dpr, 0, 0); g2.lineWidth = 3.5; g2.lineCap = 'round';
        z.ends.forEach((e, i) => { g2.strokeStyle = g2.fillStyle = AX[i][3]; g2.beginPath(); g2.moveTo(...z.s); g2.lineTo(...e); g2.stroke(); g2.beginPath(); g2.arc(e[0], e[1], 9, 0, 7); g2.fill(); g2.fillStyle = '#fff'; g2.font = '600 11px IBM Plex Sans, sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.fillText('XYZ'[i], e[0], e[1] + .5); });
      }
      if (o.onDrawn) o.onDrawn(v);
    };
    if (o.onPick) {
      let d = null;
      const xy = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cam.W / r.width, (e.clientY - r.top) * cam.H / r.height]; };
      cv.style.touchAction = 'none';
      cv.addEventListener('pointerdown', (e) => {
        if (!built(v.model) || !cam.M) return;
        const [x, y] = xy(e), z = gizmo(); d = { x0: x, y0: y, yaw: v.yaw, pitch: v.pitch };
        if (z) { const i = z.ends.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < 20); if (i >= 0) { d.axis = i; d.z = z; d.start = (o.offsets()[z.id] || ZERO).slice(); } }
        try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic events have no pointer to capture */ }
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
        if (k.axis != null) { if (k.now) o.onMove(k.z.id, k.now, true); } else if (Math.hypot(x - k.x0, y - k.y0) < 5 && e.type === 'pointerup') o.onPick(v.pick(x, y));
      };
      if (o.wheel !== false) cv.addEventListener('wheel', (e) => { e.preventDefault(); v.zoom = Math.max(.15, Math.min(8, v.zoom * Math.exp(-e.deltaY * .0015))); v.draw(); }, { passive: false });
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    }
    // dashed line through points in mm, or null to remove it
    v.trace = (pts) => { drop(v.line); v.line = pts ? flat(pts.slice(0, pts.length - pts.length % 2).map(cm)) : null; };
    v.ro = new ResizeObserver(() => v.draw()); v.ro.observe(cv);
    v.destroy = () => { v.ro.disconnect(); drop(v.line); v.line = null; wires.list.forEach(drop); wires = { of: null, explode: 0, list: [] }; };
    v.size = (id) => { const b = built(v.model).parts.find((k) => k.id === id).box; return sub(b.hi, b.lo).map((n) => Math.round(n * 10)); };
    v.draw(); return v;
  }
  // ---- line drawings for the assembly guide: black lines on white, seen without perspective
  // First every pixel's direction, part and depth are written down; then a line goes wherever they jump.
  const IFS = `#version 300 es
  precision highp float; in vec3 vn,vc,ve; uniform vec4 tint; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
  void main(){ vec3 n=normalize(vn); if(!gl_FrontFacing&&dot(n,ve)<0.) n=-n; float z=gl_FragCoord.z*255.; a=vec4(n*.5+.5,tint.x); b=vec4(floor(z)/255.,fract(z),tint.y,sqrt(dot(vc,vec3(.21,.72,.07)))); }`;
  const LVS = `#version 300 es
  in vec3 p; void main(){ gl_Position=vec4(p,1.); }`;
  const LFS = `#version 300 es
  precision highp float; uniform sampler2D A,B; uniform vec3 sun; uniform float jump; out vec4 o;
  void main(){ ivec2 q=ivec2(gl_FragCoord.xy), top=textureSize(A,0)-1; vec4 a=texelFetch(A,q,0), b=texelFetch(B,q,0); float z=b.x+b.y/255., line=0., near=z, fresh=b.z; bool some=a.w>0.; vec3 n=a.xyz*2.-1.;
    for(int w=1;w<=2;w++) for(int i=0;i<2;i++){ ivec2 d=i==0?ivec2(w,0):ivec2(0,w); float s=0.; bool same=true;
      for(int k=-1;k<=1;k+=2){ ivec2 r=clamp(q+d*k,ivec2(0),top); vec4 c=texelFetch(A,r,0), e=texelFetch(B,r,0); float y=e.x+e.y/255.; s+=y; float hit=0.;
        if(abs(c.w-a.w)>.001){ hit=1.; same=false; } else if(some&&dot(normalize(c.xyz*2.-1.),normalize(n))<.8) hit=1.;
        if(hit>0.){ if(c.w>0.&&(y<near||!some)){ near=y; fresh=e.z; } if(w==1||fresh>.5) line=1.; } }
      if(some&&same&&abs(s-2.*z)>jump*float(w)&&(w==1||fresh>.5)) line=1.; }
    if(line>0.){ o=vec4(vec3(fresh>.5?.05:.5),1.); return; }
    if(!some){ o=vec4(0.); return; }
    float l=max(dot(normalize(n),sun),0.); o=vec4(vec3(mix(b.z>.5?.72:.9,1.,smoothstep(0.,.8,b.w))*mix(b.z>.5?.86:.96,1.,smoothstep(0.,.75,l))),1.); }`;
  let ink = null; const inked = new Map();
  // A row of equal rings, such as a winding, becomes one cylinder, or its grooves would turn the drawing black.
  const plain = (m) => { const u = m.repeat; if (m.shape !== 'cylinder' || !u || Array.isArray(u) || !u.step || u.count < 12) return m; const l = Math.hypot(...u.step), k = (u.count - 1) / 2, { repeat, ...one } = m; return { ...one, radiusBottom: undefined, radiusTop: undefined, radius: Math.max(m.radius || 0, m.radiusBottom || 0, m.radiusTop || 0), height: l * u.count, open: false, at: add(m.at || ZERO, mul(u.step, k)) }; };
  // items: [{key, shapes, at, rotate, off (mm), fresh}]; arrows and dashes: [[from, to]] in mm. The finished drawing stays in the canvas.
  function sketch(cv, items, { yaw = 35, pitch = 25, arrows = [], dashes = [], width = 1200, height = 800 } = {}) {
    boot(); if (dead) return false;
    if (!ink) { ink = { draw: program(VS, IFS, ['M', 'T', 'S', 'eye', 'bias', 'tint']), line: program(LVS, LFS, ['A', 'B', 'sun', 'jump']), buf: gl.createFramebuffer(), tex: [gl.createTexture(), gl.createTexture()], z: gl.createRenderbuffer(), full: flat([[-1, -1, 0], [3, -1, 0], [-1, 3, 0]]), w: 0, h: 0 }; }
    const list = items.map((p) => { const key = JSON.stringify([p.key, p.at, p.rotate, p.shapes]); let m = inked.get(key); if (!m) { const V = buildMesh(p.shapes.map(plain), p).V; m = { V, box: bounds([V]) }; inked.set(key, m); } return { ...m, off: cm(p.off), fresh: p.fresh }; });
    const cy = Math.cos(yaw * D), sy = Math.sin(yaw * D), cp = Math.cos(pitch * D), sp = Math.sin(pitch * D), back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = cross(back, right);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], see = (p) => [right, up, back].forEach((a, k) => { const v = dot(a, p); if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; });
    for (const m of list) for (let i = 0; i < m.V.length; i += STRIDE) see([m.V[i] + m.off[0], m.V[i + 1] + m.off[1], m.V[i + 2] + m.off[2]]);
    for (const l of [...arrows, ...dashes]) for (const p of l) see(cm(p));
    const k = Math.min(width * .92 / (hi[0] - lo[0]), height * .92 / (hi[1] - lo[1])), mid = mul(add(lo, hi), .5), X = 2 * k / width, Y = 2 * k / height, deep = (hi[2] - lo[2]) * 1.02 || 1, Z = -2 / deep;
    const M = new Float32Array([right[0] * X, up[0] * Y, back[0] * Z, 0, right[1] * X, up[1] * Y, back[1] * Z, 0, right[2] * X, up[2] * Y, back[2] * Z, 0, -mid[0] * X, -mid[1] * Y, -mid[2] * Z, 1]);
    const W = width * 2, H = height * 2; // twice the size, for smooth lines
    if (ink.w !== W || ink.h !== H) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, ink.buf);
      ink.tex.forEach((t, i) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); });
      gl.bindRenderbuffer(gl.RENDERBUFFER, ink.z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ink.z); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); ink.w = W; ink.h = H;
    }
    if (glc.width < W || glc.height < H) { glc.width = Math.max(glc.width, W); glc.height = Math.max(glc.height, H); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, ink.buf); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND); gl.depthMask(true);
    const U = ink.draw; gl.useProgram(U.prog); gl.uniformMatrix4fv(U.M, false, M); gl.uniform1f(U.bias, 0); gl.uniform3f(U.eye, ...mul(back, 1e5));
    list.forEach((m, i) => { gl.uniformMatrix4fv(U.T, false, shift(m.off)); gl.uniform4f(U.tint, (i % 254 + 1) / 255, m.fresh ? 1 : 0, 0, 0); put(m.V, gl.TRIANGLES); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const E = ink.line; gl.useProgram(E.prog); ink.tex.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); gl.uniform1i(E.A, 0); gl.uniform1i(E.B, 1); gl.uniform3f(E.sun, ...norm(add(mul(back, .5), add(mul(up, .8), mul(right, -.35))))); gl.uniform1f(E.jump, (.08 + 1.5 / k) / deep);
    put(ink.full, gl.TRIANGLES); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadowMap);
    cv.width = width; cv.height = height; const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(glc, 0, glc.height - H, W, H, 0, 0, width, height);
    const spot = (p) => { const q = cm(p); return [width / 2 + (dot(right, q) - mid[0]) * k, height / 2 - (dot(up, q) - mid[1]) * k]; };
    g.strokeStyle = '#111'; g.fillStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = 2; g.setLineDash([9, 7]);
    for (const [a, b] of dashes) { g.beginPath(); g.moveTo(...spot(a)); g.lineTo(...spot(b)); g.stroke(); }
    g.setLineDash([]); g.lineWidth = 3;
    for (const [a, b] of arrows) {
      const p = spot(a), q = spot(b), l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 24) continue; // pointing at the reader
      const u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], s = Math.min(1, l / 70), at = (f, r) => [p[0] + u[0] * f - u[1] * r, p[1] + u[1] * f + u[0] * r], head = 30 * s;
      g.beginPath(); [[0, 9], [l - head, 9], [l - head, 23], [l, 0], [l - head, -23], [l - head, -9], [0, -9]].forEach(([f, r], i) => g[i ? 'lineTo' : 'moveTo'](...at(f, r * s))); g.closePath(); g.fill(); g.stroke();
    }
    return true;
  }
  const sketched = () => { for (const m of inked.values()) drop(m.V); inked.clear(); };
  // overall size of a list of shapes in mm, used by tests
  const measure = (shapes, group = {}) => { const b = bounds([buildMesh(shapes, group).V]); return { lo: mul(b.lo, 10), hi: mul(b.hi, 10), size: mul(sub(b.hi, b.lo), 10) }; };
  return { view, load, sketch, sketched, measure, mesh: buildMesh, solids, profile, curve, hex, rotate: rot, STRIDE, has: (id) => cache.has(id), size: (id) => cache.get(id).size };
})();
