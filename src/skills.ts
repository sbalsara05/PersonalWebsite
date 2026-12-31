import * as THREE from 'three';
import { hoverHint } from './hints';

/**
 * The end of About: the camera drops to the steering wheel and every control on it lights up as one of the skills
 * listed in the page's Skills row. The wheel has 22 controls; the names are read from the page, in order.
 */

/** A control in car space (metres; +X is the driver's left, which is the left of the screen from the seat). */
type Control = { x: number; y: number; r: [number, number, number] };
const cap = (x: number, y: number, r = 0.0063): Control => ({ x, y, r: [r, r, 0.0034] });
const BUTTONS = [[0.0963, 0.6522], [0.0768, 0.6418], [0.0661, 0.6218], [0.0609, 0.5999], [0.0597, 0.5812], [0.0609, 0.5625]];
const SIDE = [...BUTTONS.map(([x, y]) => cap(x, y)), { x: 0.0812, y: 0.5912, r: [0.0036, 0.0092, 0.0092] } as Control].sort((a, b) => b.y - a.y); // six buttons and a thumbwheel
const DIALS = [[0.0264, 0.591], [-0.026, 0.591], [0, 0.5672], [0.0264, 0.5442], [-0.026, 0.5442]];
const CONTROLS: Control[][] = [
  SIDE,
  SIDE.map((c) => ({ ...c, x: -c.x })),
  [...DIALS.map(([x, y]) => cap(x, y, 0.0079)), { x: 0.1196, y: 0.634, r: [0.0066, 0.0072, 0.0074] }, { x: -0.1196, y: 0.634, r: [0.0066, 0.0072, 0.0074] }, cap(0, 0.6028, 0.0036)], // five dials, two shoulder switches, the small light above the dials
];
/** The shift lights: they fill from the left as the section goes by, then flash once everything is lit, as if it's time to change up. */
const SHIFT = { count: 12, y: 0.6247, half: 0.0292, r: 0.00218, from: 0.8, to: 1.66, colours: ['#5a22ff', '#a274ff', '#ffffff'] };
const BOX = { left: 0.136, right: -0.136, top: 0.669, bottom: 0.489, z: 0.47 }; // the wheel's own outline

/** Where the camera looks, and how much of the scene it takes in so the names fit beside the wheel. */
export const WHEEL = { target: new THREE.Vector3(0, 0.576, 0.473), az: Math.PI, el: 0.065 };
export const wheelDistance = (fov: number, aspect: number) => Math.max(0.285, 0.53 / aspect) / 2 / Math.tan(fov / 2);

/** When things happen, in screens of scrolling from the moment the Skills row opens. */
export const DIVE = { from: 0.14, to: 0.9 };
const GROUPS = [0.84, 1.08, 1.32], STAGGER = 0.02, RISE = 0.12;

const ramp = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const SVG = 'http://www.w3.org/2000/svg';

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!, grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(150,104,255,0.9)'); grad.addColorStop(0.4, 'rgba(122,72,255,0.35)'); grad.addColorStop(1, 'rgba(122,72,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function makeSkills(scene: THREE.Scene, wheel: THREE.Object3D | undefined, list: HTMLElement | null) {
  if (!wheel || !list) return null;
  const overlay = document.createElement('div');
  overlay.className = 'skills';
  overlay.setAttribute('aria-hidden', 'true'); // the same names are in the Skills row
  const svg = document.createElementNS(SVG, 'svg');
  overlay.append(svg);

  const lights = new THREE.Group(), dome = new THREE.SphereGeometry(1, 24, 16), glow = glowTexture(), ray = new THREE.Raycaster();
  lights.visible = false;
  scene.add(lights);

  const groups = [...list.children].map((row, g) => {
    const el = document.createElement('div'), title = document.createElement('p');
    el.className = `skills__group skills__group--${['left', 'right', 'below'][g] ?? 'below'}`;
    title.className = 'skills__title'; title.textContent = row.querySelector('dt')!.textContent;
    el.append(title); overlay.append(el);
    const items = row.querySelector('dd')!.textContent!.split(',').map((name, i) => {
      const label = document.createElement('span'), line = document.createElementNS(SVG, 'path'), control = CONTROLS[g]?.[i];
      label.className = 'skills__name'; label.textContent = name.trim();
      line.setAttribute('pathLength', '1');
      el.append(label); svg.append(line);
      if (!control) return { label, line, at: null, mat: null, halo: null };
      // Sit the light on whatever the control's front really is.
      ray.set(new THREE.Vector3(control.x, control.y, 0.1), new THREE.Vector3(0, 0, 1));
      const at = new THREE.Vector3(control.x, control.y, ray.intersectObject(wheel, true)[0]?.point.z ?? BOX.z);
      const mat = new THREE.MeshStandardMaterial({ color: '#5a32d8', emissive: '#6d3dff', metalness: 0.1, roughness: 0.18, transparent: true, opacity: 0 });
      const light = new THREE.Mesh(dome, mat);
      light.position.copy(at); light.scale.set(...control.r); light.renderOrder = 3;
      if (control.r[2] > 0.005) light.position.z += control.r[2] * 0.86; // wheels and switches: wrap round them
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending }));
      halo.position.copy(at); halo.position.z -= 0.004; halo.scale.set(control.r[0] * 2 + 0.018, control.r[1] * 2 + 0.018, 1); halo.renderOrder = 4;
      lights.add(light, halo);
      return { label, line, at, mat, halo };
    });
    return { el, title, items };
  });
  document.body.append(overlay);

  // Shift lights, on a dark strip across the bar at the top of the wheel.
  ray.set(new THREE.Vector3(0, SHIFT.y, 0.1), new THREE.Vector3(0, 0, 1));
  const barZ = ray.intersectObject(wheel, true)[0]?.point.z ?? BOX.z;
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(SHIFT.half * 2 + 0.0078, 0.0076), new THREE.MeshBasicMaterial({ color: '#05030b', transparent: true, opacity: 0 }));
  strip.position.set(0, SHIFT.y, barZ - 0.0006); strip.rotation.y = Math.PI; strip.renderOrder = 3;
  lights.add(strip);
  const OFF = new THREE.Color('#1b1236');
  const leds = Array.from({ length: SHIFT.count }, (_, i) => {
    const colour = new THREE.Color(SHIFT.colours[Math.floor((i / SHIFT.count) * SHIFT.colours.length)]);
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false }), led = new THREE.Mesh(dome, mat);
    led.position.set(SHIFT.half * (1 - (2 * i) / (SHIFT.count - 1)), SHIFT.y, barZ - 0.0008); // +X is the left of the screen
    led.scale.set(SHIFT.r, SHIFT.r, SHIFT.r * 0.5); led.renderOrder = 4;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: colour, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending }));
    halo.position.copy(led.position); halo.position.z -= 0.002; halo.scale.setScalar(0.014); halo.renderOrder = 5;
    lights.add(led, halo);
    return { mat, halo, colour };
  });
  let flash = 9; // seconds since the last light came on

  // Pointing at a control picks out its name, and pointing at a name picks out its control.
  const all = groups.flatMap((g) => g.items), spot = new THREE.Vector3(), warm = all.map(() => 0);
  // Until they try it, the controls take turns showing what hovering one does.
  const hint = hoverHint('wheel', 'Hover a button'), DEMO = [2, 9, 16, 5, 12, 18];
  let demo = 0, held = 0;
  let hot = -1, shown = 0, places: ({ x: number; y: number } | null)[] = [];
  addEventListener('pointermove', (e) => {
    if (shown < 0.6 || e.pointerType === 'touch') { hot = -1; return; }
    const named = all.findIndex((s) => s.label === e.target);
    if (named >= 0) { hot = named; return; }
    let best = 34; hot = -1;
    places.forEach((p, i) => { const d = p ? Math.hypot(p.x - e.clientX, p.y - e.clientY) : Infinity; if (d < best) { best = d; hot = i; } });
  });

  return {
    /** `at`: screens scrolled since the Skills row opened. `presence`: how much of About is on screen. */
    update(camera: THREE.Camera, at: number, presence: number, dt: number) {
      shown = ramp(0.86, 1, presence) * ramp(DIVE.to - 0.12, DIVE.to, at);
      lights.visible = shown > 0; overlay.style.visibility = shown > 0.01 ? 'visible' : 'hidden'; overlay.style.opacity = shown.toFixed(3);
      list.closest<HTMLElement>('.cover')!.style.setProperty('--wheel', ramp(0.3, 0.75, at).toFixed(3)); // lifts the shading behind the text
      if (shown <= 0) { hot = -1; return; }
      const w = innerWidth, h = innerHeight;
      const project = (x: number, y: number, z: number) => { spot.set(x, y, z).project(camera); return { x: (spot.x * 0.5 + 0.5) * w, y: (-spot.y * 0.5 + 0.5) * h }; };
      const a = project(BOX.left, BOX.top, BOX.z), b = project(BOX.right, BOX.bottom, BOX.z), gap = Math.max(26, w * 0.045);
      const top = a.y + 14, step = (b.y - a.y - 28) / 6;
      places = all.map((s) => (s.at ? project(s.at.x, s.at.y, s.at.z) : null));
      const revs = Math.min(1, Math.max(0, (at - SHIFT.from) / (SHIFT.to - SHIFT.from))) * SHIFT.count;
      flash = revs < SHIFT.count - 0.05 ? 0 : flash + dt;
      // Three slow blinks, then they stay on.
      const blink = flash > 0.12 && flash < 1.32 && ((flash - 0.12) / 0.4) % 1 < 0.45 ? 0.08 : 1;
      strip.material.opacity = shown;
      leds.forEach(({ mat, halo, colour }, i) => {
        const on = Math.min(1, Math.max(0, revs - i)) * blink;
        mat.opacity = shown; mat.color.lerpColors(OFF, colour, on); halo.material.opacity = on * 0.4;
      });

      held = hot >= 0 ? held + dt : 0;
      if (held > 0.5) hint.learn();
      const teaching = !hint.learned && hot < 0 && at > SHIFT.to && flash > 1.8 && shown > 0.98;
      demo = teaching ? demo + dt : 0;
      hint.show(teaching ? project(0, 0.5215, BOX.z) : null);
      const turn = teaching && demo > 0.6 && (demo - 0.6) % 1.9 < 1.2 ? DEMO[Math.floor((demo - 0.6) / 1.9) % DEMO.length] : -1;

      let n = 0;
      groups.forEach((group, g) => {
        const lit = ramp(GROUPS[g], GROUPS[g] + RISE, at);
        group.title.style.opacity = lit.toFixed(3);
        if (g < 2) {
          const x = g ? b.x + gap : a.x - gap;
          group.title.style.transform = `translate(${x}px, ${top - 44}px) translate(${g ? 0 : -100}%, -50%)`;
        } else group.el.style.top = `${Math.min(h - 92, b.y + 34)}px`;
        group.items.forEach((s, i) => {
          const k = n++, on = ramp(GROUPS[g] + i * STAGGER, GROUPS[g] + i * STAGGER + RISE, at), p = places[k];
          warm[k] += ((hot === k ? 1 : turn === k ? 0.75 : 0) - warm[k]) * (1 - Math.exp(-dt * (turn === k ? 6 : 12)));
          const big = 1 + warm[k] * 0.32;
          s.label.style.transform = g < 2 ? `translate(${g ? b.x + gap : a.x - gap}px, ${top + i * step}px) scale(${big}) translate(${g ? 0 : -100}%, -50%)` : `scale(${big})`;
          const others = hot >= 0 && hot !== k ? 0.42 : 1;
          s.label.style.opacity = (on * others).toFixed(3);
          s.label.classList.toggle('is-hot', hot === k);
          s.label.style.pointerEvents = on > 0.6 ? 'auto' : 'none';
          if (!p || !s.mat || !s.halo) return;
          s.mat.opacity = on * 0.92; s.mat.emissiveIntensity = (0.4 + warm[k] * 2) * (hot >= 0 && hot !== k ? 0.7 : 1);
          s.halo.material.opacity = on * (0.55 + warm[k] * 0.45) * others;
          // Beside the wheel the line runs out level, then across to the control. Below it, only the picked one is drawn.
          if (g < 2) {
            const dir = g ? -1 : 1, x = (g ? b.x + gap : a.x - gap) + dir * 12, y = top + i * step;
            const bend = x + dir * gap * 0.6, r = 15, len = Math.hypot(p.x - bend, p.y - y) || 1;
            s.line.setAttribute('d', `M${x} ${y}H${bend}L${p.x - ((p.x - bend) / len) * r} ${p.y - ((p.y - y) / len) * r}`);
            s.line.style.strokeDashoffset = String(1 - on); s.line.style.opacity = String((0.6 + warm[k] * 0.4) * others);
          } else {
            const r = s.label.getBoundingClientRect(), x = (r.left + r.right) / 2;
            s.line.setAttribute('d', `M${x} ${r.top - 2}V${r.top - 16}L${p.x} ${p.y + 18}`);
            s.line.style.strokeDashoffset = String(1 - warm[k]); s.line.style.opacity = String(warm[k] > 0.02 ? 1 : 0);
          }
          s.line.style.strokeWidth = String(1.3 + warm[k] * 1.1);
        });
      });
    },
  };
}
