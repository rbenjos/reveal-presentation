// הפותר החי: אותו מודל כמו sim/model.py. מוצא את מצב שיווי המשקל של הכף והפיבולה.
// x = [כף: הזזה, סיבוב | פיבולה: הזזה, סיבוב | מקטע דיסטלי: הזזה, סיבוב (רק כשיש שבר)]
const DEG = 180 / Math.PI;

export function createSolver(data, decode) {
  const Z = data.live, C = data.center, O = data.fracture.p, N = data.fracture.n, F0 = Z.footAxis;
  const grid = g => ({ ...g, d: new Int8Array(decode(g.d)) });
  const tib = grid(Z.tibia), fib = grid(Z.fibula);
  const below = p => (p[0] - O[0]) * N[0] + (p[1] - O[1]) * N[1] + (p[2] - O[2]) * N[2] < 0;
  const ligs = Object.entries(data.ligaments).flatMap(([name, l]) => l.A.map((A, i) => ({
    name, i, A, B: l.B[i], a: l.a, b: l.b, L0: l.L0[i], k: Z.k[name], aLow: below(A), bLow: below(l.B[i])
  })));
  const fibLow = Z.fibTib.c.map((_, i) => below(Z.fibTib.p.slice(3 * i, 3 * i + 3)));
  const heading0 = Math.atan2(-F0[0], F0[2]);

  // דגימה טרילינארית של שדה המרחק
  function sample(g, x, y, z) {
    const { n, h, lo, d } = g, cl = (v, m) => v < 0 ? 0 : v > m - 1.001 ? m - 1.001 : v;
    const u = cl((x - lo[0]) / h, n[0]), v = cl((y - lo[1]) / h, n[1]), w = cl((z - lo[2]) / h, n[2]);
    const i = u | 0, j = v | 0, k = w | 0, a = u - i, b = v - j, c = w - k, sy = n[2], sx = n[1] * n[2], o = i * sx + j * sy + k;
    const e = (d[o] * (1 - c) + d[o + 1] * c) * (1 - b) + (d[o + sy] * (1 - c) + d[o + sy + 1] * c) * b;
    const f = (d[o + sx] * (1 - c) + d[o + sx + 1] * c) * (1 - b) + (d[o + sx + sy] * (1 - c) + d[o + sx + sy + 1] * c) * b;
    return (e * (1 - a) + f * a) / 10;
  }
  function frame(x, o, c) { // מטריצת סיבוב מווקטור סיבוב
    const a = x[o + 3], b = x[o + 4], d = x[o + 5], t = Math.hypot(a, b, d), s = t < 1e-9 ? 1 : Math.sin(t) / t, q = t < 1e-9 ? 0.5 : (1 - Math.cos(t)) / (t * t);
    return { c, t: [x[o] + c[0], x[o + 1] + c[1], x[o + 2] + c[2]], r: [
      1 - q * (b * b + d * d), q * a * b - s * d, q * a * d + s * b,
      q * a * b + s * d, 1 - q * (a * a + d * d), q * b * d - s * a,
      q * a * d - s * b, q * b * d + s * a, 1 - q * (a * a + b * b)] };
  }
  const P = [0, 0, 0], Q = [0, 0, 0], I = [0, 0, 0];
  function go(f, x, y, z, out) {
    const r = f.r, a = x - f.c[0], b = y - f.c[1], c = z - f.c[2];
    out[0] = r[0] * a + r[1] * b + r[2] * c + f.t[0]; out[1] = r[3] * a + r[4] * b + r[5] * c + f.t[1]; out[2] = r[6] * a + r[7] * b + r[8] * c + f.t[2];
  }
  function back(f, p, out) {
    const r = f.r, a = p[0] - f.t[0], b = p[1] - f.t[1], c = p[2] - f.t[2];
    out[0] = r[0] * a + r[3] * b + r[6] * c + f.c[0]; out[1] = r[1] * a + r[4] * b + r[7] * c + f.c[1]; out[2] = r[2] * a + r[5] * b + r[8] * c + f.c[2];
  }
  const angles = f => {
    const r = f.r, v = i => r[i] * F0[0] + r[i + 1] * F0[1] + r[i + 2] * F0[2];
    return {
      turn: (Math.atan2(-v(0), v(6)) - heading0) * DEG,                       // + סיבוב חיצוני
      flex: Math.asin(Math.max(-1, Math.min(1, v(3)))) * DEG,                 // + דורסיפלקסיה
      tilt: Math.asin(Math.max(-1, Math.min(1, r[3] * F0[2] - r[5] * F0[0]))) * DEG // + אינברסיה
    };
  };

  const s = {
    x: new Float64Array(12), torn: new Set(), broken: false, strain: {},
    input: { flex: 0, turn: 0, tilt: 0, axial: 400, lateral: 0, pull: null }, // turn, tilt ב-Nm. pull: { body, p, to, k }
    angles: null, settled: false
  };
  let R = new Float64Array(2600), R1 = new Float64Array(2600), J = [], lambda = 1e-3, lastCost = Infinity;

  function residual(x, r, keep) {
    let m = 0;
    const calc = frame(x, 0, C.calc), f = frame(x, 6, C.fibula), g = s.broken ? frame(x, 12, C.distal) : f;
    const pick = (b, low) => b === 'calc' ? calc : low && s.broken ? g : f;
    if (keep) s.strain = {};
    for (const l of ligs) {
      const lost = s.torn.has(l.name) || (s.broken && l.name === 'IOL' && l.bLow);
      if (l.a === 'tibia') { P[0] = l.A[0]; P[1] = l.A[1]; P[2] = l.A[2]; } else go(pick(l.a, l.aLow), l.A[0], l.A[1], l.A[2], P);
      go(pick(l.b, l.bLow), l.B[0], l.B[1], l.B[2], Q);
      const e = Math.hypot(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]) - l.L0;
      r[m++] = Math.sqrt(l.k * (lost ? 0.02 : 1)) * (e > 0 ? e : 0.02 * e);
      if (keep && !lost) s.strain[l.name] = Math.max(s.strain[l.name] ?? -1, e / l.L0);
    }
    const touch = (set, from, to, field) => {
      const w = Math.sqrt(set.k), p = set.p;
      for (let i = 0; i < set.c.length; i++) {
        go(from === 'fib' ? (s.broken && fibLow[i] ? g : f) : calc, p[3 * i], p[3 * i + 1], p[3 * i + 2], P);
        if (to) back(to, P, I); else { I[0] = P[0]; I[1] = P[1]; I[2] = P[2]; }
        const e = set.c[i] - sample(field, I[0], I[1], I[2]);
        r[m++] = e > 0 ? w * e : 0;
      }
    };
    touch(Z.talTib, 'foot', null, tib); touch(Z.talFib, 'foot', g, fib); touch(Z.fibTib, 'fib', null, tib);
    const h = Z.head; go(f, h[0], h[1], h[2], P);
    for (let i = 0; i < 3; i++) r[m++] = 17.32 * (P[i] - h[i]);
    r[m++] = 44.7 * x[9]; r[m++] = 44.7 * x[11];
    if (s.broken) {
      const q = Z.section, n = f.r, nx = n[0] * N[0] + n[1] * N[1] + n[2] * N[2], ny = n[3] * N[0] + n[4] * N[1] + n[5] * N[2], nz = n[6] * N[0] + n[7] * N[1] + n[8] * N[2];
      for (let i = 0; i < q.length; i += 3) {
        go(g, q[i], q[i + 1], q[i + 2], P); go(f, q[i], q[i + 1], q[i + 2], Q);
        const a = P[0] - Q[0], b = P[1] - Q[1], c = P[2] - Q[2], d = a * nx + b * ny + c * nz;
        r[m++] = d > 0 ? 6.32 * d : 0; r[m++] = 0.707 * a; r[m++] = 0.707 * b; r[m++] = 0.707 * c;
      }
    }
    const u = s.input, t = angles(calc), k = 0.5, kt = 0.02, w = Math.PI / 180 * 1000 / kt;
    r[m++] = Math.sqrt(k) * (x[1] - u.axial / k); r[m++] = Math.sqrt(k) * (-x[0] - u.lateral / k); r[m++] = Math.sqrt(k) * x[2];
    r[m++] = (u.pull && u.pull.body === 'calc' ? 1.5 : 30) * (t.flex - u.flex); // בזמן משיכת הכף הכיפוף משתחרר
    r[m++] = Math.sqrt(kt) * (t.turn - u.turn * w); r[m++] = Math.sqrt(kt) * (t.tilt - u.tilt * w);
    for (const [v, max] of [[t.turn, 40], [t.tilt, 35], [t.flex, 45]]) r[m++] = 40 * Math.max(0, Math.abs(v) - max); // גבול הרקמות הרכות
    if (u.pull) {
      go(u.pull.body === 'calc' ? calc : pick('fibula', below(u.pull.p)), ...u.pull.p, P);
      for (let i = 0; i < 3; i++) r[m++] = Math.sqrt(u.pull.k) * (P[i] - u.pull.to[i]);
    }
    if (keep) s.angles = t;
    return m;
  }
  const cost = (r, m) => { let c = 0; for (let i = 0; i < m; i++) c += r[i] * r[i]; return c; };

  // צעד אחד של לבנברג־מרקוורט, מוגבל בגודל כדי שהתנועה תהיה רציפה
  s.step = () => {
    const n = s.broken ? 18 : 12, x = s.x, m = residual(x, R, true), c0 = cost(R, m), H = new Float64Array(n * n), G = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const h = j % 6 < 3 ? 1e-3 : 2e-5, old = x[j], col = J[j] ??= new Float64Array(2600);
      x[j] = old + h; residual(x, R1); x[j] = old;
      for (let i = 0; i < m; i++) col[i] = (R1[i] - R[i]) / h;
    }
    for (let a = 0; a < n; a++) {
      const A = J[a]; let v = 0;
      for (let i = 0; i < m; i++) v += A[i] * R[i];
      G[a] = -v;
      for (let b = 0; b <= a; b++) { const B = J[b]; v = 0; for (let i = 0; i < m; i++) v += A[i] * B[i]; H[a * n + b] = H[b * n + a] = v; }
    }
    for (let tries = 0; tries < 6; tries++) {
      const d = solve(H, G, n, lambda); let big = 1;
      for (let j = 0; j < n; j++) big = Math.max(big, Math.abs(d[j]) / (j % 6 < 3 ? 1.5 : 0.05));
      const y = Float64Array.from(x, (v, j) => v + d[j] / big), my = residual(y, R1), c = cost(R1, my);
      if (c < c0) {
        s.x = y; lambda = Math.max(1e-6, lambda / 4);
        s.settled = big === 1 && c0 - c < 1e-6 * c0 && Math.max(...d.map(Math.abs)) < 2e-3;
        residual(y, R, true); return c;
      }
      lambda = Math.min(1e6, lambda * 6);
    }
    s.settled = true; lambda = 1e-3; return c0;
  };
  function solve(H, G, n, mu) { // חולסקי
    const L = Float64Array.from(H), d = Float64Array.from(G);
    for (let i = 0; i < n; i++) L[i * n + i] += mu * (H[i * n + i] + 1e-6);
    for (let j = 0; j < n; j++) for (let i = j; i < n; i++) {
      let v = L[i * n + j]; for (let k = 0; k < j; k++) v -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(v, 1e-12)) : v / L[j * n + j];
    }
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) d[i] -= L[i * n + k] * d[k]; d[i] /= L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) d[i] -= L[k * n + i] * d[k]; d[i] /= L[i * n + i]; }
    return d;
  }
  // המקטע הדיסטלי כשהפיבולה שלמה: נע יחד עם הגזע
  s.distal = () => {
    if (s.broken) return s.x.slice(12, 18);
    const f = frame(s.x, 6, C.fibula); go(f, ...C.distal, P);
    return [P[0] - C.distal[0], P[1] - C.distal[1], P[2] - C.distal[2], s.x[9], s.x[10], s.x[11]];
  };
  s.breakFibula = on => {
    if (on === s.broken) return;
    const d = s.distal(); s.broken = on;
    s.x = on ? Float64Array.from([...s.x.slice(0, 12), ...d]) : s.x.slice(0, 12); s.settled = false;
  };
  s.reset = () => { s.x = new Float64Array(12); s.torn.clear(); s.broken = false; Object.assign(s.input, { flex: 0, turn: 0, tilt: 0, pull: null }); s.settled = false; lambda = 1e-3; };
  s.local = (body, p) => { const o = []; back(body === 'calc' ? frame(s.x, 0, C.calc) : body === 'distal' && s.broken ? frame(s.x, 12, C.distal) : frame(s.x, 6, C.fibula), p, o); return o; };
  return s;
}
