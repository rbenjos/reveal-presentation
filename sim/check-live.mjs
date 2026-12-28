// משווה את הפותר החי (src/solver.js) לתוצאות של model.py, ובודק יציבות בקרעים שונים. הרצה: node sim/check-live.mjs
import { readFileSync } from 'node:fs';
import { createSolver } from '../src/solver.js';
const window = {}; new Function('window', readFileSync(new URL('../ankle-data.js', import.meta.url), 'utf8'))(window);
const decode = t => { const b = Buffer.from(t, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const s = createSolver(window.ANKLE, decode), DEG = 180 / Math.PI;
const run = (label, set) => {
  s.reset(); set(); const t = performance.now(); let n = 0; do { s.step(); n++; } while (!s.settled && n < 200);
  const d = s.distal(), a = s.angles, top = Object.entries(s.strain).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`);
  console.log(label.padEnd(26), `turn ${a.turn.toFixed(1)} tilt ${a.tilt.toFixed(1)} flex ${a.flex.toFixed(1)} | talus ${[...s.x.slice(0, 3)].map(v => v.toFixed(1))} | fib ER ${(-d[4] * DEG).toFixed(1)} | ${top.join(', ')} | ${n} steps, ${((performance.now() - t) / n).toFixed(2)} ms/step`);
};
const all = Object.keys(window.ANKLE.ligaments), delt = ['dPTT', 'dATT', 'TNL', 'TCL'], cut = (...n) => n.forEach(k => s.torn.add(k)), u = s.input;
run('0 Nm', () => {}); run('ER 7.5 Nm', () => { u.turn = 7.5; }); run('ER 20 Nm', () => { u.turn = 20; });
run('ER 5, syndesmosis cut', () => { u.turn = 5; cut('AITFL', 'IOL', 'PITFL', 'IOM'); });
run('PF 30', () => { u.flex = -30; }); run('DF 18', () => { u.flex = 18; });
run('inversion 5 Nm', () => { u.tilt = 5; }); run('inv 5, ATFL cut', () => { u.tilt = 5; cut('ATFL'); }); run('inv 5, ATFL+CFL cut', () => { u.tilt = 5; cut('ATFL', 'CFL'); });
run('eversion 5 Nm', () => { u.tilt = -5; }); run('ev 5, deltoid cut', () => { u.tilt = -5; cut(...delt); });
run('ER 5, fibula+AITFL', () => { u.turn = 5; cut('AITFL'); s.breakFibula(true); });
run('ER 5, SER4', () => { u.turn = 5; cut('AITFL', 'PITFL', ...delt); s.breakFibula(true); });
run('ER 10, everything cut', () => { u.turn = 10; cut(...all); s.breakFibula(true); });
const pull = z => { const p = [-78, 50, 62]; u.pull = { body: 'calc', p, to: [p[0], p[1], p[2] + z], k: 5 }; };
run('drawer', () => pull(20)); run('drawer, ATFL cut', () => { pull(20); cut('ATFL'); });
const pullFib = (x, z) => { const p = [-108, 65, 50]; u.pull = { body: 'fibula', p, to: [p[0] + x, p[1], p[2] + z], k: 4 }; };
run('pull fibula lateral', () => pullFib(-50, 0));
run('same, syndesmosis cut', () => { pullFib(-50, 0); cut('AITFL', 'IOL', 'PITFL', 'IOM'); });
run('same, fibula broken too', () => { pullFib(-50, 0); cut('AITFL', 'IOL', 'PITFL', 'IOM'); s.breakFibula(true); });
run('pull fibula, all cut', () => { pullFib(-35, 35); cut(...all); s.breakFibula(true); });
