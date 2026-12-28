// קרסול ימין: עצמות אמיתיות ותנועה שחושבה מראש ב-sim/ (הנתונים ב-ankle-data.js)
import * as THREE from 'three';
import { createSolver } from './solver.js';

const DATA = window.ANKLE;
const GROUPS = {
  synd: { names: ['AITFL', 'PITFL', 'IOL', 'IOM'], color: 0xd9573b },
  lat: { names: ['ATFL', 'CFL', 'PTFL'], color: 0x2f7fc1 },
  med: { names: ['dPTT', 'dATT', 'TNL', 'TCL'], color: 0x3a9a6b }
};
const BONE = { tibia: 0xe9dfc8, fibula: 0xe3d2ad, foot: 0xe9dfc8, talus: 0xe0d6c2, cap: 0xb4452f };
const REST = new THREE.Color(0xf3ead6), WARM = new THREE.Color(0xf0a020), HOT = new THREE.Color(0xd3261a);
const v3 = a => new THREE.Vector3(...a);
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const SEG = 10;

function boneMesh(p) {
  const g = new THREE.BufferGeometry();
  const pos = Float32Array.from(new Int16Array(bytes(p.pos)), x => x / 50);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bytes(p.nrm)), 3, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(p.idx)), 1));
  const kind = p.name.endsWith('_cap') ? 'cap' : p.name.startsWith('fibula') ? 'fibula' : BONE[p.name] ? p.name : 'foot';
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: BONE[kind], roughness: 0.75, side: THREE.DoubleSide }));
}

// רצועה: סרט שעובר דרך כל הסיבים. כשהיא קרועה נשארים שני גדמים.
class Ligament {
  constructor(name, d) {
    Object.assign(this, { name, d, n: d.A.length });
    this.A = d.A.map(v3); this.B = d.B.map(v3);
    this.a = this.A.map(p => p.clone()); this.b = this.B.map(p => p.clone());
    const rows = 2 * (SEG + 1), ring = 2 * this.n, index = [];
    for (let s = 0; s < rows - 1; s++) {
      if (s === SEG) continue; // רווח בין שני חצאי הרצועה
      for (let i = 0; i < ring; i++) {
        const j = (i + 1) % ring, p = s * ring;
        index.push(p + i, p + j, p + ring + i, p + j, p + ring + j, p + ring + i);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * ring * 3), 3));
    this.geo.setIndex(index);
    this.mat = new THREE.MeshStandardMaterial({ color: REST, roughness: 0.55, side: THREE.DoubleSide, transparent: true });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }
  // tear: ‏0 שלמה, 1 קרועה לגמרי
  update(tear) {
    const { a, b, n } = this, pos = this.geo.attributes.position, p = new THREE.Vector3(), out = new THREE.Vector3();
    const along = b[0].clone().add(b[n - 1]).sub(a[0]).sub(a[n - 1]).normalize();
    const across = a[n - 1].clone().sub(a[0]).add(b[n - 1]).sub(b[0]).normalize();
    out.crossVectors(along, across).normalize();
    const mid = a[0].clone().add(b[n - 1]).multiplyScalar(0.5);
    if (out.dot(mid.sub(this.d.center)) < 0) out.negate();
    const half = this.name === 'IOM' ? 0.3 : 0.9, end = 0.5 - 0.17 * tear;
    let k = 0;
    for (let side = 0; side < 2; side++) for (let s = 0; s <= SEG; s++) {
      const u = side ? 1 - end + end * (s / SEG) : end * (s / SEG);
      const free = side ? 1 - s / SEG : s / SEG; // 1 בקצה הקרוע
      const len = a[0].distanceTo(b[0]), lift = 0.7 + 0.09 * Math.min(len, 24) * Math.sin(Math.PI * u) * (1 - tear) + tear * free * free * 2;
      const thin = half * (1 - 0.6 * tear * free);
      for (let i = 0; i < 2 * n; i++) {
        const top = i < n, q = top ? i : 2 * n - 1 - i;
        p.lerpVectors(a[q], b[q], u).addScaledVector(out, lift + (top ? thin : -thin));
        if (tear) p.addScaledVector(along, (q % 2 ? 1 : -1) * tear * free * 1.3).y -= tear * free * 1.5;
        pos.setXYZ(k++, p.x, p.y, p.z);
      }
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
  // הסיב המתוח ביותר, כחלק מהאורך שבו הוא מתחיל להימתח. סיבי IOL שמתחת לשבר נקרעים איתו.
  strain(broken) {
    return Math.max(...this.a.map((p, i) => broken && this.name === 'IOL' && this.bb[i] === 'distal' ? 0 : p.distanceTo(this.b[i]) / this.d.L0[i] - 1));
  }
}

export function ankle(mode) {
  const root = new THREE.Group(), body = {};
  for (const k of ['tibia', 'calc', 'fibula', 'distal']) root.add(body[k] = new THREE.Group());
  const mats = [];
  for (const p of DATA.parts) {
    const m = boneMesh(p), c = DATA.center[p.body] || [0, 0, 0];
    m.position.set(-c[0], -c[1], -c[2]);
    m.userData.cap = p.name.endsWith('_cap');
    body[p.body].add(m); mats.push(m);
  }
  const center = { tibia: [0, 0, 0], ...DATA.center };
  const O = v3(DATA.fracture.p), N = v3(DATA.fracture.n);
  const ligs = Object.entries(DATA.ligaments).map(([name, d]) => {
    const l = new Ligament(name, { ...d, center: v3(name === 'IOM' ? [-90, 200, 90] : [-80, 62, 58]) });
    if (name === 'IOM') l.d.center.z = -200; // הממברנה פונה קדימה
    root.add(l.mesh);
    // לכל נקודת אחיזה: לאיזה גוף היא שייכת (הפיבולה מתחלקת בקו השבר)
    const own = (b, p) => b === 'fibula' && p.clone().sub(O).dot(N) < 0 ? 'distal' : b;
    l.ba = l.A.map(p => own(d.a, p)); l.bb = l.B.map(p => own(d.b, p));
    return l;
  });

  const keys = mode === 'ser' ? DATA.ser.keys : DATA.normal.keys, breaks = mode === 'ser' ? DATA.ser.breaks : {};
  const zero = DATA.normal.flex.indexOf(0);
  let play = mode === 'ser' ? 0 : zero, target = play, step = null, dirty = true;
  const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(), t0 = new THREE.Vector3(), t1 = new THREE.Vector3();
  const place = (p, b, out) => out.copy(p).sub(t0.fromArray(center[b])).applyQuaternion(body[b].quaternion).add(body[b].position);

  const solver = mode === 'lab' ? createSolver(DATA, bytes) : null, tear = {};
  if (solver) solver.input.axial = 100;
  function livePose() {
    [solver.x.slice(0, 6), solver.x.slice(6, 12), solver.distal()].forEach((x, j) => {
      const b = ['calc', 'fibula', 'distal'][j], a = t1.set(x[3], x[4], x[5]), n = a.length();
      if (n > 1e-9) body[b].quaternion.setFromAxisAngle(a.divideScalar(n), n); else body[b].quaternion.identity();
      body[b].position.fromArray(center[b]).add(t0.set(x[0], x[1], x[2]));
    });
  }

  function pose() {
    if (solver) livePose(); else keyPose();
    const torn = n => solver ? tear[n] || 0 : n in breaks ? THREE.MathUtils.clamp(play - breaks[n] + 1, 0, 1) : 0;
    for (const m of mats) if (m.userData.cap) m.visible = torn('fibula') > 0;
    for (const l of ligs) {
      l.A.forEach((p, k) => place(p, l.ba[k], l.a[k])); l.B.forEach((p, k) => place(p, l.bb[k], l.b[k]));
      const t = torn(l.name); l.update(t);
      if (mode === 'parts') {
        const g = Object.entries(GROUPS).find(([, x]) => x.names.includes(l.name));
        const on = step === 0 || Object.keys(GROUPS)[step - 1] === g[0];
        l.mat.color.set(on ? g[1].color : 0xd8d4cc); l.mat.opacity = on ? 1 : 0.35;
      } else {
        const e = Math.max(0, l.strain(torn('fibula') > 0)) / 0.1; // אדום מלא ב-10%
        if (t > 0) l.mat.color.set(0x7d2a22);
        else if (e < 0.5) l.mat.color.lerpColors(REST, WARM, e * 2);
        else l.mat.color.lerpColors(WARM, HOT, Math.min(1, e * 2 - 1));
      }
    }
  }
  function keyPose() {
    const i = Math.min(Math.floor(play), keys.length - 2), f = play - i;
    ['calc', 'fibula', 'distal'].forEach((b, j) => {
      const o = j * 7, A = keys[i], B = keys[i + 1];
      t0.fromArray(A, o); t1.fromArray(B, o);
      body[b].position.copy(t0).lerp(t1, f).add(t1.fromArray(center[b]));
      body[b].quaternion.copy(q0.fromArray(A, o + 3)).slerp(q1.fromArray(B, o + 3), f);
    });
  }

  const c = new THREE.Vector3(-82, 68, 62);
  root.position.copy(c).negate();

  // ---- מעבדה: משיכה ביד, קריעה בלחיצה
  const arrow = new THREE.Group(), pullMat = new THREE.MeshBasicMaterial({ color: 0x1d5fd1, depthTest: false });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1, 12), pullMat), tip = new THREE.Mesh(new THREE.ConeGeometry(3, 7, 16), pullMat);
  shaft.renderOrder = tip.renderOrder = 5; arrow.add(shaft, tip); arrow.visible = false; root.add(arrow);
  let grab = null;
  function drawPull() {
    arrow.visible = !!grab && grab.from.distanceTo(grab.to) > 2;
    if (!arrow.visible) return;
    const g = body[grab.body];
    grab.from.copy(grab.local).sub(t0.fromArray(center[grab.body])).applyQuaternion(g.quaternion).add(g.position);
    const d = grab.to.clone().sub(grab.from), len = d.length();
    arrow.position.copy(grab.from); arrow.quaternion.setFromUnitVectors(t0.set(0, 1, 0), d.normalize());
    shaft.scale.y = Math.max(0.1, len - 6); shaft.position.y = shaft.scale.y / 2; tip.position.y = len - 3.5;
  }
  const wake = () => { solver.settled = false; };
  const lab = solver && {
    solver, wake, names: Object.values(GROUPS).map(g => g.names),
    toggle(n) {
      if (n === 'fibula') solver.breakFibula(!solver.broken);
      else if (!solver.torn.delete(n)) solver.torn.add(n);
      wake();
    },
    reset() { solver.reset(); wake(); },
    // מה נמצא מתחת לסמן: רצועה, או עצם שאפשר למשוך
    hit(ray) {
      const h = ray.intersectObjects([...ligs.map(l => l.mesh), ...mats.filter(m => m.visible)], false)[0];
      if (!h) return null;
      const l = ligs.find(l => l.mesh === h.object);
      if (l) return { lig: l.name };
      const b = Object.keys(body).find(k => h.object.parent === body[k]);
      return b === 'tibia' ? null : { body: b, point: h.point };
    },
    grab(h) {
      const p = root.worldToLocal(h.point.clone()), local = solver.local(h.body, p.toArray());
      grab = { body: h.body, local: v3(local), from: p.clone(), to: p.clone() };
      solver.input.pull = { body: h.body === 'calc' ? 'calc' : 'fibula', p: local, to: p.toArray(), k: 4 }; wake();
    },
    drag(world) { // הכוח מוגבל ל-200 ניוטון
      grab.to.copy(root.worldToLocal(world.clone()));
      const d = grab.to.clone().sub(grab.from);
      if (d.length() > 50) grab.to.copy(grab.from).add(d.setLength(50));
      solver.input.pull.to = grab.to.toArray(); wake();
    },
    drop() { grab = null; solver.input.pull = null; arrow.visible = false; wake(); }
  };
  const views = { parts: [[-150, 60, 230], [-150, 60, 230], [-265, 25, 60], [235, 25, 130]], normal: [[-215, 45, 175], [-215, 45, 175], [-190, 40, -200]],
    lab: [[-190, 45, 205]],
    ser: [[-165, 45, 225], [-165, 45, 225], [-272, 35, 70], [-200, 45, -190], [-90, 35, 268]] }[mode];
  let fly = null;
  return {
    object: root, spin: false, lab, view: views[0], limits: [110, 520], fov: 32,
    setStep(n) {
      if (n === step) return;
      step = n; dirty = true;
      if (mode === 'ser') target = DATA.ser.ends[Math.min(n, DATA.ser.ends.length - 1)];
      if (mode === 'normal') target = [zero, 0, keys.length - 1][n] ?? zero;
      if (views.length > 1) fly = v3(views[Math.min(n, views.length - 1)]);
    },
    release() { fly = null; }, // המשתמש סובב בעצמו
    // שליטה ידנית: זוויות קבועות, שקיפות ומחוון שמזיז את התנועה
    angles: { 'מלפנים': [-90, 35, 268], 'לטרלי': [-278, 35, 40], 'מאחור': [-60, 45, -270], 'מדיאלי': [262, 25, 80] },
    look(p) { fly = v3(p); },
    clear(on) {
      for (const m of mats) {
        const x = m.material;
        x.transparent = on; x.opacity = on ? 0.3 : 1; x.side = on ? THREE.FrontSide : THREE.DoubleSide;
        x.depthWrite = !on; x.needsUpdate = true; m.renderOrder = on ? 1 : 0;
      }
    },
    slider: mode === 'parts' || solver ? null : {
      max: keys.length - 1,
      get: () => play,
      // מחזיר את מספר השלב, כדי שהטקסט בשקף יתאים למקום של המחוון
      set(x) {
        play = target = x; dirty = true; fly = null;
        if (mode === 'ser') step = DATA.ser.ends.findIndex(e => x <= e);
        return mode === 'ser' ? step : null;
      },
      text() {
        if (mode === 'ser') {
          const f = new THREE.Vector3(-16, 0, 164).applyQuaternion(body.calc.quaternion);
          const deg = THREE.MathUtils.radToDeg(Math.atan2(-f.x, f.z) - Math.atan2(16, 164));
          return `סיבוב הכף החוצה: ${Math.max(0, Math.round(deg))}°`;
        }
        const i = Math.min(Math.floor(play), keys.length - 2), a = DATA.normal.flex;
        const deg = Math.round(a[i] + (a[i + 1] - a[i]) * (play - i));
        return deg === 0 ? 'מצב ניטרלי' : `${deg < 0 ? 'פלנטרפלקסיה' : 'דורסיפלקסיה'}: ${Math.abs(deg)}°`;
      }
    },
    update(dt, camera) {
      if (fly) {
        const s = new THREE.Spherical().setFromVector3(camera.position), e = new THREE.Spherical().setFromVector3(fly);
        let d = e.theta - s.theta; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        const k = 1 - Math.exp(-4 * dt);
        s.theta += d * k; s.phi += (e.phi - s.phi) * k; s.radius += (e.radius - s.radius) * k;
        camera.position.setFromSpherical(s);
        if (camera.position.distanceTo(fly) < 0.5) fly = null;
      }
      if (solver) {
        for (let i = 0; i < 4 && !solver.settled; i++) { solver.step(); dirty = true; }
        for (const n of [...ligs.map(l => l.name), 'fibula']) {
          const to = (n === 'fibula' ? solver.broken : solver.torn.has(n)) ? 1 : 0, now = tear[n] || 0;
          if (now !== to) { tear[n] = Math.abs(to - now) < 5 * dt ? to : now + Math.sign(to - now) * 5 * dt; dirty = true; }
        }
        drawPull();
      } else if (play !== target) {
        const d = target - play, v = mode === 'ser' ? 2.2 : 4.5;
        play = Math.abs(d) < v * dt ? target : play + Math.sign(d) * v * dt;
        dirty = true;
      }
      if (dirty) { pose(); dirty = false; }
    }
  };
}
