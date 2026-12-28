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

  let last = 0;
  const frame = now => {
    const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.1);
    last = now;
    model.update?.(dt, camera);
    controls.update(dt);
    renderer.render(scene, camera);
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
