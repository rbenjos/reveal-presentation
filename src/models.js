// המודלים התלת־ממדיים של המצגת. אחרי שינוי כאן מריצים: npm install && npm run build
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ankle } from './ankle.js';

const BONE = 0xe8dcc0, CARTILAGE = 0x7fb8d6;
const mat = color => new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
const mesh = (geometry, color, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geometry, mat(color));
  m.position.set(x, y, z);
  return m;
};

// כל פונקציה מחזירה אובייקט להצגה, ואם צריך גם setStep שמגיב ללחיצות
const models = {
  'ankle-parts': () => ankle('parts'),
  'ankle-normal': () => ankle('normal'),
  'ankle-ser': () => ankle('ser'),
  'ankle-lab': () => ankle('lab'),

  shapes() {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1.3, 1.3, 1.3), 0xd9573b, -2.1));
    g.add(mesh(new THREE.SphereGeometry(0.85, 48, 32), 0x2f7fc1));
    g.add(mesh(new THREE.TorusGeometry(0.65, 0.26, 24, 64), 0x3a9a6b, 2.1));
    return { object: g };
  },

  bone() {
    // חתך צד של עצם ארוכה (רדיוס, גובה) שמסתובב סביב הציר
    const profile = [[0, -2.2], [0.45, -2.12], [0.72, -1.85], [0.68, -1.5], [0.4, -1.05], [0.29, -0.5],
      [0.27, 0], [0.29, 0.5], [0.4, 1.05], [0.68, 1.5], [0.72, 1.85], [0.45, 2.12], [0, 2.2]];
    const curve = new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y)));
    const points = curve.getPoints(90).map(p => new THREE.Vector2(Math.max(0, p.x), p.y));
    const g = new THREE.Group();
    g.add(mesh(new THREE.LatheGeometry(points, 64), BONE));
    g.rotation.z = -0.5;
    return { object: g };
  },

  joint() {
    const g = new THREE.Group();
    const roller = mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.3, 48), CARTILAGE);
    roller.rotation.z = Math.PI / 2;
    const lower = new THREE.Group(); // מסתובב סביב מרכז הגליל
    lower.add(mesh(new THREE.CylinderGeometry(0.62, 0.3, 0.45, 48), BONE, 0, -0.82));
    lower.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.6, 48), BONE, 0, -1.8));
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 2, 48), BONE, 0, 1.4), roller, lower);
    const angles = [0, 45, 90].map(THREE.MathUtils.degToRad);
    let target = 0;
    return {
      object: g,
      setStep: n => { target = angles[Math.min(n, angles.length - 1)]; },
      update: dt => { lower.rotation.x = THREE.MathUtils.damp(lower.rotation.x, target, 6, dt); },
      view: [5.9, 1.8, 5.4],
      spin: false
    };
  }
};

// סרגל שליטה מתחת למודל. הפוקוס חוזר לשקף אחרי שימוש בעכבר, כדי שהחצים ימשיכו להעביר שקפים.
function addControls(box, model) {
  const bar = document.createElement('div');
  bar.className = 'model-bar';
  bar.dataset.preventSwipe = '';
  const button = (text, act) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    b.onclick = e => { act(b); if (e.detail) b.blur(); };
    return b;
  };
  let tick = () => {};
  if (model.slider) {
    const row = document.createElement('label'), text = document.createElement('span'), range = document.createElement('input');
    Object.assign(range, { type: 'range', min: 0, max: model.slider.max, step: 0.01 });
    range.oninput = () => {
      const stage = model.slider.set(+range.value);
      if (stage === null) return;
      const { h, v, f } = Reveal.getIndices();
      if (f !== stage - 1) Reveal.slide(h, v, stage - 1);
    };
    range.onpointerup = () => range.blur();
    row.append(text, range); bar.append(row);
    tick = () => {
      if (+range.value !== +model.slider.get().toFixed(2)) range.value = model.slider.get();
      const t = model.slider.text();
      if (text.textContent !== t) text.textContent = t;
    };
  }
  if (model.lab) tick = labControls(box, model, bar, button);
  const row = document.createElement('div');
  for (const [name, p] of Object.entries(model.angles)) row.append(button(name, () => model.look(p)));
  const clear = button('עצמות שקופות', b => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', on); model.clear(on);
  });
  clear.setAttribute('aria-pressed', 'false');
  row.append(clear); bar.append(row);
  box.after(bar);
  return tick;
}

// המעבדה: מחוונים, רשימת רצועות עם מתיחה חיה, ומשיכה ישירה של העצמות
function labControls(box, model, bar, button) {
  const { lab } = model, { solver } = lab, panel = box.closest('.ankle').querySelector('.lab-list'), sliders = [];
  const add = (key, min, max, step, text) => {
    const row = document.createElement('label'), span = document.createElement('span'), range = document.createElement('input');
    Object.assign(range, { type: 'range', min, max, step, value: 0 });
    range.oninput = () => { solver.input[key] = +range.value; lab.wake(); };
    range.onpointerup = () => range.blur();
    row.append(span, range); bar.append(row);
    sliders.push({ key, range, span, text });
  };
  const side = (v, minus, plus) => Math.abs(Math.round(v)) === 0 ? '0°' : `${v < 0 ? minus : plus} ${Math.abs(Math.round(v))}°`;
  add('flex', -30, 18, 1, a => 'כיפוף: ' + side(a.flex, 'פלנטר', 'דורסי'));
  add('turn', -8, 8, 0.25, a => 'סיבוב: ' + side(a.turn, 'פנימה', 'החוצה'));
  add('tilt', -4, 4, 0.25, a => 'הטיה: ' + side(a.tilt, 'אברסיה', 'אינברסיה'));

  const items = [];
  const item = (name, label) => {
    const b = button('', () => lab.toggle(name)), dot = document.createElement('i'), t = document.createElement('span'), v = document.createElement('em');
    t.textContent = label; t.dir = 'auto'; b.append(dot, t, v); items.push({ name, b, dot, v }); return b;
  };
  lab.names.forEach((names, i) => {
    const g = document.createElement('div'); g.className = ['c-synd', 'c-lat', 'c-med'][i];
    g.append(...names.map(n => item(n, n))); panel.append(g);
  });
  const last = document.createElement('div');
  last.append(item('fibula', 'שבר פיבולה'), button('איפוס', () => { lab.reset(); sliders.forEach(s => { s.range.value = 0; }); }));
  panel.append(last);

  // תפיסה בעכבר או באצבע. לחיצה על רצועה קורעת, גרירה של עצם מושכת.
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(), at = new THREE.Vector3();
  const aim = e => {
    const r = box.querySelector('canvas').getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), model.camera);
  };
  let press = null;
  box.addEventListener('pointerdown', e => {
    if (e.button || press) return;
    aim(e);
    const h = lab.hit(ray);
    if (!h) return;
    press = { ...h, id: e.pointerId, x: e.clientX, y: e.clientY };
    model.controls.enabled = false;
    if (h.body) { plane.setFromNormalAndCoplanarPoint(model.camera.getWorldDirection(at).clone(), h.point); lab.grab(h); }
  }, true);
  addEventListener('pointermove', e => {
    if (press?.id === e.pointerId) { aim(e); if (press.body && ray.ray.intersectPlane(plane, at)) lab.drag(at); }
    else if (!press && e.target.parentNode === box) { aim(e); const h = lab.hit(ray); box.style.cursor = h?.lig ? 'pointer' : h ? 'grab' : 'move'; }
  });
  const end = e => {
    if (press?.id !== e.pointerId) return;
    if (press.body) lab.drop();
    else if (e.type === 'pointerup' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) lab.toggle(press.lig);
    press = null; model.controls.enabled = true;
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);

  return () => {
    if (!solver.angles) return;
    for (const s of sliders) { const t = s.text(solver.angles); if (s.span.textContent !== t) s.span.textContent = t; }
    for (const { name, b, dot, v } of items) {
      const off = name === 'fibula' ? solver.broken : solver.torn.has(name), e = Math.max(0, solver.strain[name] || 0);
      const t = name === 'fibula' ? '' : off ? 'קרועה' : Math.round(e * 100) + '%';
      if (v.textContent !== t) v.textContent = t;
      if (b.getAttribute('aria-pressed') !== String(off)) b.setAttribute('aria-pressed', off);
      dot.style.background = off ? '#7d2a22' : `color-mix(in srgb, ${e < 0.05 ? '#f0a020' : '#d3261a'} ${Math.min(100, (e < 0.05 ? e : e - 0.05) * 2000)}%, ${e < 0.05 ? '#f3ead6' : '#f0a020'})`;
    }
  };
}

function createViewer(box) {
  const model = models[box.dataset.model]();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  box.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(model.object, new THREE.HemisphereLight(0xffffff, 0x8a8f98, 2));
  const camera = new THREE.PerspectiveCamera(model.fov || 40, 1, model.limits ? 5 : 0.1, model.limits ? 1500 : 50);
  camera.position.set(...(model.view || [0, 1.4, 8.6]));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(2, 3, 4);
  camera.add(sun); // האור זז עם המבט
  scene.add(camera);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  [controls.minDistance, controls.maxDistance] = model.limits || [3, 14];
  controls.autoRotate = model.spin !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  controls.addEventListener('start', () => { controls.autoRotate = false; model.release?.(); });

  Object.assign(model, { camera, controls });
  const tick = model.angles ? addControls(box, model) : () => {};

  let last = 0;
  const frame = now => {
    const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.1);
    last = now;
    model.update?.(dt, camera);
    controls.update(dt);
    renderer.render(scene, camera);
    tick();
  };
  return {
    setStep: n => model.setStep?.(n),
    resize() {
      const w = box.clientWidth, h = box.clientHeight;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(devicePixelRatio * Reveal.getScale(), 3));
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    start() { last = performance.now(); renderer.setAnimationLoop(frame); },
    stop() { renderer.setAnimationLoop(null); }
  };
}

const viewers = new Map();
let active = null;

// רק המודל של השקף הנוכחי מצויר, כדי לא להעמיס על המחשב
function sync() {
  const slide = Reveal.getCurrentSlide();
  const box = slide?.querySelector('[data-model]');
  if (box && !viewers.has(box)) {
    try {
      viewers.set(box, createViewer(box));
    } catch (e) {
      console.error(e);
      box.textContent = 'הדפדפן הזה לא מציג תלת־ממד (WebGL).';
      viewers.set(box, null);
    }
  }
  const next = box ? viewers.get(box) : null;
  if (active !== next) active?.stop();
  if (next) {
    // כמה לחיצות נעשו בשקף (כמה fragments יכולים להופיע באותה לחיצה)
    next.setStep(new Set([...slide.querySelectorAll('.fragment.visible')].map(f => f.dataset.fragmentIndex)).size);
    next.resize();
    if (active !== next) next.start();
  }
  active = next;
}

for (const event of ['ready', 'slidechanged', 'fragmentshown', 'fragmenthidden', 'resize']) Reveal.on(event, sync);
if (Reveal.isReady()) sync();
