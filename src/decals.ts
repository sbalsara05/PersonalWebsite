import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';

/**
 * Logos and lettering projected onto the car's real surfaces, one set per cover. Each set is shown only
 * while its cover is on screen (see `setDecalWeights`).
 *
 * Artwork is drawn to a canvas and projected with DecalGeometry, so it follows the surface (the tyre
 * sidewall's bulge) instead of floating as a flat sticker. Logos are single-colour masks from
 * public/logos (built by scripts/make-logos.py) tinted silver, like a logo moulded into a tyre.
 */

const FONT = "'Archivo Variable', 'Helvetica Neue', Arial, sans-serif";
const SILVER = '#e6e5ee';

type Decal = { shot: string; materials: THREE.Material[]; id?: string }; // `id`: only shown while this logo is the one on show

/**
 * A logo the visitor can hover to bring the camera round to it. `view` is the unit direction from the
 * logo toward the camera that sees it square-on. The artwork is a `width` x `height` metre rectangle
 * centred on `center`, running along `right` and `up`.
 */
export type Spot = {
  id: string; shot: string; meshes: THREE.Mesh[]; center: THREE.Vector3; view: THREE.Vector3;
  right: THREE.Vector3; up: THREE.Vector3; width: number; height: number;
  sx: number; // where the logo sits across the screen while framed (fraction of width; clears the text)
  roll: number; // camera roll in radians that levels the logo while framed
};
/** Something laid along a tyre arc. Items sharing an `id` (the Rev star and its name) form one logo. */
type Item = ({ img: HTMLImageElement } | { text: string }) & { id?: string };
/**
 * Where a logo landed on the sidewall: canvas angles (y down) at its start and end, whether its top
 * faces outward (as at 9, 12 and 3 o'clock) or toward the hub (at 6 o'clock), and the band height.
 */
type Placement = { id: string; a0: number; a1: number; top: boolean; band: number };
/** One run of items around the sidewall, centred on `angle` (canvas radians, y down; 0 = 3 o'clock). */
type Slot = { items: Item[]; angle: number; outward: boolean; band: number };

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`could not load ${url}`));
    img.src = url;
  });
}

function canvas(size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return { c, g: c.getContext('2d')! };
}

function texture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function setFont(g: CanvasRenderingContext2D, px: number) {
  g.font = `800 ${Math.round(px)}px ${FONT}`;
  (g as any).fontStretch = 'expanded';
  (g as any).letterSpacing = `${Math.round(px * 0.16)}px`;
}

/**
 * Lays `items` along a circle of radius `r`, centred on the top (`top`) or bottom of the circle.
 * Images are drawn `band` pixels tall and bent to follow the circle by drawing them in thin vertical
 * slices; text uses the current font. Bottom-arc items read left to right with their tops toward the
 * centre, as on a real tyre.
 */
function arcItems(g: CanvasRenderingContext2D, items: Item[], cx: number, cy: number, r: number, centre: number, top: boolean, band: number, gap: number): Placement[] {
  const placed = new Map<string, Placement>();
  const widthOf = (it: Item) => ('img' in it ? (it.img.width / it.img.height) * band : g.measureText(it.text).width);
  const widths = items.map(widthOf);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  // Angle at distance `s` pixels along the arc from the start of the run.
  const angle = (s: number) => (top ? centre - total / (2 * r) + s / r : centre + total / (2 * r) - s / r);
  const place = (a: number) => {
    g.translate(cx + r * Math.cos(a), cy + r * Math.sin(a));
    g.rotate(top ? a + Math.PI / 2 : a - Math.PI / 2);
  };
  let s = 0;
  items.forEach((it, k) => {
    if (it.id) {
      const a0 = angle(s), a1 = angle(s + widths[k]);
      const p = placed.get(it.id);
      if (p) p.a1 = a1; else placed.set(it.id, { id: it.id, a0, a1, top, band });
    }
    if ('img' in it) {
      const slices = Math.max(8, Math.ceil(widths[k] / 2));
      const dw = widths[k] / slices, sw = it.img.width / slices;
      for (let j = 0; j < slices; j++) {
        g.save();
        place(angle(s + (j + 0.5) * dw));
        g.drawImage(it.img, j * sw, 0, sw, it.img.height, -dw / 2 - 0.3, -band / 2, dw + 0.6, band);
        g.restore();
      }
    } else {
      for (const ch of [...it.text]) {
        const w = g.measureText(ch).width;
        g.save();
        place(angle(s + w / 2));
        g.fillText(ch, 0, 0);
        g.restore();
        s += w;
      }
      s -= widths[k]; // the loop above already advanced by the text's width
    }
    s += widths[k] + gap;
  });
  return [...placed.values()];
}

/** Sidewall artwork: each slot's items laid around the tyre at its angle. Sizes in metres. */
function tyreTexture(slots: Slot[], outerRadius: number, textRadius: number) {
  const size = 2048;
  const { c, g } = canvas(size);
  const px = size / (2 * outerRadius); // pixels per metre
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const gap = 0.016 * px;
  const placed = slots.flatMap((sl) => {
    setFont(g, sl.band * 0.7 * px);
    return arcItems(g, sl.items, size / 2, size / 2, textRadius * px, sl.angle, sl.outward, sl.band * px, gap);
  });
  // Back to metres, so callers can place hover targets on the car.
  return { tex: texture(c), placed: placed.map((p) => ({ ...p, band: p.band / px })) };
}

/** Size in metres of a logo fitted into a square projector `w` metres wide, at most `maxH` tall. */
function logoSize(img: HTMLImageElement, w: number, maxH: number) {
  let lw = w * 0.92, lh = (lw * img.height) / img.width;
  if (lh > maxH) { lh = maxH; lw = (lh * img.width) / img.height; }
  return { lw, lh };
}

/** A logo centred in a square projector `w` metres wide, at most `maxH` metres tall. */
function logoTexture(img: HTMLImageElement, w: number, maxH: number) {
  const size = 2048;
  const { c, g } = canvas(size);
  const px = size / w;
  const { lw, lh } = logoSize(img, w, maxH);
  g.drawImage(img, (size - lw * px) / 2, (size - lh * px) / 2, lw * px, lh * px);
  return texture(c);
}

/** Projects `material` onto every mesh the projector box touches and returns the decal meshes made. */
function project(scene: THREE.Scene, meshes: THREE.Mesh[], centre: THREE.Vector3, orient: THREE.Euler, size: THREE.Vector3, material: THREE.Material) {
  // Loose world-space bound of the (possibly rotated) projector box, to skip meshes it can't touch.
  const r = size.length() / 2;
  const reach = new THREE.Box3().setFromCenterAndSize(centre, new THREE.Vector3(2 * r, 2 * r, 2 * r));
  const made: THREE.Mesh[] = [];
  for (const mesh of meshes) {
    if (!reach.intersectsBox(new THREE.Box3().setFromObject(mesh))) continue;
    const geo = new DecalGeometry(mesh, centre, orient, size);
    if (!geo.attributes.position || geo.attributes.position.count === 0) { geo.dispose(); continue; }
    const m = new THREE.Mesh(geo, material);
    m.renderOrder = 2;
    scene.add(m);
    made.push(m);
  }
  return made;
}

/** A quarter turn about Y: projects along X, reading correctly from the car's left (+X). */
const FROM_LEFT = new THREE.Euler(0, Math.PI / 2, 0);

/** A half turn about Y: projects along +Z, reading correctly from behind the car. */
const FROM_BEHIND = new THREE.Euler(0, Math.PI, 0);

function decalMaterial(tex: THREE.Texture, color: string, metalness: number, roughness: number) {
  return new THREE.MeshPhysicalMaterial({
    map: tex, color, metalness, roughness, transparent: true, opacity: 0, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

/** `skip` lists logos to leave off the car. `still`: the tyre won't turn, so no logo on it may be upside down. */
export async function addDecals(scene: THREE.Scene, car: THREE.Object3D, still = false, skip: string[] = []) {
  const [, burrow, acm, wk, funnel, forge, rev, within3, earshot, fx, redHat] = await Promise.all([
    document.fonts.load(`800 64px ${FONT}`),
    loadImage('/logos/burrow.png'),
    loadImage('/logos/acm.png'),
    loadImage('/logos/wolters-kluwer.png'),
    loadImage('/logos/funnel.png'),
    loadImage('/logos/forge.png'),
    loadImage('/logos/rev.png'),
    loadImage('/logos/within3.png'),
    loadImage('/logos/earshot.png'),
    loadImage('/logos/formula-function.png'),
    loadImage('/logos/red-hat.png'),
  ]);
  const byName = (re: RegExp) => {
    const out: THREE.Mesh[] = [];
    car.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      for (let n: THREE.Object3D | null = m; n && n !== car.parent; n = n.parent) if (re.test(n.name)) { out.push(m); return; }
    });
    return out;
  };
  const all = byName(/.*/);
  const decals: Decal[] = [];
  const spots: Spot[] = [];
  const ray = new THREE.Raycaster();

  // Leadership: the front-left tyre, read from the car's left side (+X), like a road tyre's sidewall.
  const tyre = byName(/^TIRE_LF$/);
  if (tyre.length) {
    const box = new THREE.Box3();
    tyre.forEach((m) => box.union(new THREE.Box3().setFromObject(m)));
    const outer = (box.max.y - box.min.y) / 2;
    const centre = new THREE.Vector3(box.max.x, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
    const textR = outer * 0.765;
    // One logo at each quarter of the sidewall, like a tyre's repeated branding, with a dot at each
    // diagonal so the ring reads as continuous. Canvas angles: 0 = 3 o'clock, PI/2 = 6 o'clock.
    const Q = Math.PI / 2, band = 0.074;
    const dot = (angle: number, outward: boolean): Slot => ({ items: [{ text: '·' }], angle, outward, band });
    const { tex, placed } = tyreTexture([
      { items: [{ img: burrow, id: 'burrow' }], angle: -Q, outward: true, band },
      { items: [{ img: forge, id: 'forge' }], angle: 0, outward: true, band },
      // In the order the page takes them, so the wheel rolls a quarter turn from each to the next.
      { items: [{ img: rev, id: 'rev' }, { text: 'REV', id: 'rev' }], angle: still ? Q : Math.PI, outward: !still, band },
      { items: [{ img: acm, id: 'acm' }], angle: still ? Math.PI : Q, outward: true, band: band * 1.1 },
      dot(-Q / 2, true), dot(Q / 2, false), dot(Q * 1.5, false), dot(-Q * 1.5, true),
    ], outer, textR);
    const mat = decalMaterial(tex, SILVER, 0.75, 0.3);
    const meshes = project(scene, tyre, centre, FROM_LEFT, new THREE.Vector3(outer * 2, outer * 2, 0.16), mat);
    if (meshes.length) {
      decals.push({ shot: 'leadership', materials: [mat] });
      // Each logo on the sidewall becomes a hover target. The canvas maps onto the tyre face with its x
      // along world -Z (FROM_LEFT) and its y down along world -Y.
      const toWorld = (cx: number, cy: number) => new THREE.Vector3(centre.x, centre.y - cy, centre.z - cx);
      for (const p of placed) {
        const am = (p.a0 + p.a1) / 2;
        const onFace = toWorld(textR * Math.cos(am), textR * Math.sin(am));
        // Find the sidewall's actual surface there (it bulges, so it sits inside the projector's face).
        ray.set(new THREE.Vector3(centre.x + 1, onFace.y, onFace.z), new THREE.Vector3(-1, 0, 0));
        const hit = ray.intersectObjects(tyre, false)[0];
        if (hit) onFace.x = hit.point.x;
        // Reading direction along the arc, and the logo's height direction (outward from the hub).
        const along = p.top ? [-Math.sin(am), Math.cos(am)] : [Math.sin(am), -Math.cos(am)];
        const right = toWorld(along[0], along[1]).sub(toWorld(0, 0)).normalize();
        const up = toWorld(Math.cos(am), Math.sin(am)).sub(toWorld(0, 0)).normalize();
        if (!p.top) up.negate(); // bottom-arc logos have their tops toward the hub
        spots.push({
          id: p.id, shot: 'leadership', meshes, center: onFace, view: new THREE.Vector3(1, 0.12, 0).normalize(),
          right, up, width: Math.abs(p.a1 - p.a0) * textR, height: p.band,
          // The Leadership text is on the right, so the logo sits left; roll the camera to level the logo.
          // Tilt partway at most, so a logo at 3 or 9 o'clock doesn't turn the whole car on its side.
          sx: -0.2, roll: Math.max(-0.7, Math.min(0.7, -Math.atan2(along[1], along[0]))),
        });
      }
    }
  } else console.warn('[decals] TIRE_LF not found');

  // Experience: placed like real sponsor slots on a current F1 car. All can be hovered (see Spot).
  const mats: THREE.Material[] = [];

  // Wolters Kluwer runs across the rear wing's upper element (x +-0.36 m, y 0.875-0.985 m, z ~-2.25),
  // the way a title sponsor's name spans a McLaren's wing. It is projected straight from behind, like
  // a real decal, so it sits flat across the span and is seen in perspective from the camera.
  const ww = 0.6;
  const wkMat = decalMaterial(logoTexture(wk, ww, 0.095), SILVER, 0.35, 0.35);
  const wkCentre = new THREE.Vector3(0, 0.93, -2.25);
  const wkMeshes = project(scene, byName(/^(DRS_MAIN|DRS_3)$/), wkCentre, FROM_BEHIND, new THREE.Vector3(ww, ww, 0.14), wkMat);
  if (wkMeshes.length) {
    mats.push(wkMat);
    const { lw, lh } = logoSize(wk, ww, 0.095);
    spots.push({
      id: 'wolters-kluwer', shot: 'experience', meshes: wkMeshes, center: wkCentre, view: new THREE.Vector3(0.3, 0.32, -1).normalize(),
      right: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 1, 0), width: lw, height: lh, sx: 0.2, roll: 0,
    });
  } else console.warn('[decals] rear wing upper element not found');

  // Funnel goes on the sidepod's outer face (x ~0.6-0.7 m, y 0.2-0.53 m, z 0 to -0.6 m on the car's
  // left), where a main partner's logo sits on a Ferrari. Hovering it swings the camera round to the side.
  const sy = 0.37, sz = -0.32;
  ray.set(new THREE.Vector3(2, sy, sz), new THREE.Vector3(-1, 0, 0));
  const pod = ray.intersectObjects(all, false)[0];
  if (pod && pod.point.x > 0.5 && pod.point.x < 0.8) {
    const pw = 0.6;
    const mat = decalMaterial(logoTexture(funnel, pw, 0.12), SILVER, 0.35, 0.35);
    const centre = new THREE.Vector3(pod.point.x, sy, sz);
    const meshes = project(scene, all, centre, FROM_LEFT, new THREE.Vector3(pw, pw, 0.22), mat);
    if (meshes.length) {
      mats.push(mat);
      const { lw, lh } = logoSize(funnel, pw, 0.12);
      spots.push({
        id: 'funnel', shot: 'experience', meshes, center: centre, view: new THREE.Vector3(1, 0.28, -0.3).normalize(),
        right: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0), width: lw, height: lh, sx: 0.2, roll: 0,
      });
    }
  } else console.warn('[decals] sidepod not found');

  // Within3 goes on the engine cover, on the flat panel below the air intake (x ~0.03-0.1 m, y 0.7-0.9 m,
  // z -0.4 to -1 m on the car's left), above and behind Funnel.
  const ey = 0.79, ez = -0.71;
  ray.set(new THREE.Vector3(2, ey, ez), new THREE.Vector3(-1, 0, 0));
  const cover = ray.intersectObjects(all, false)[0];
  if (skip.includes('within3')) { /* left off */ } else if (cover && cover.point.x > 0.02 && cover.point.x < 0.2) {
    const ew = 0.56, eh = 0.18;
    const mat = decalMaterial(logoTexture(within3, ew, eh), SILVER, 0.35, 0.35);
    const centre = new THREE.Vector3(cover.point.x, ey, ez);
    const meshes = project(scene, all, centre, FROM_LEFT, new THREE.Vector3(ew, ew, 0.14), mat);
    if (meshes.length) {
      mats.push(mat);
      const { lw, lh } = logoSize(within3, ew, eh);
      spots.push({
        id: 'within3', shot: 'experience', meshes, center: centre, view: new THREE.Vector3(1, 0.22, -0.42).normalize(),
        right: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0), width: lw, height: lh, sx: 0.2, roll: 0,
      });
    }
  } else console.warn('[decals] engine cover not found');

  if (mats.length) decals.push({ shot: 'experience', materials: mats });

  // Projects: flat panels on the left of the car's front half, each with the logo's middle (y, z), its size in metres,
  // how far out the panel is, and where the camera stands to read it.
  const fronts: { id: string; art: HTMLImageElement; y: number; z: number; w: number; h: number; out: [number, number]; view: [number, number, number] }[] = still ? [] : [
    { id: 'earshot', art: earshot, y: 0.478, z: 1.985, w: 0.6, h: 0.105, out: [0.1, 0.2], view: [1, 0.3, 0.62] }, // the side of the nose
    { id: 'formula-function', art: fx, y: 0.475, z: 0.76, w: 0.6, h: 0.19, out: [0.15, 0.3], view: [1, 0.2, -0.08] }, // beside the driver's legs
    { id: 'dicom', art: redHat, y: 0.243, z: 2.265, w: 0.37, h: 0.1, out: [0.75, 0.9], view: [1, 0.24, 0.42] }, // the front wing's endplate
  ];
  for (const f of fronts) {
    ray.set(new THREE.Vector3(3, f.y, f.z), new THREE.Vector3(-1, 0, 0));
    const hit = ray.intersectObjects(all, false)[0];
    if (!hit || hit.point.x < f.out[0] || hit.point.x > f.out[1]) { console.warn(`[decals] no panel for ${f.id}`, hit?.point.x); continue; }
    const mat = decalMaterial(logoTexture(f.art, f.w, f.h), SILVER, 0.35, 0.35), centre = new THREE.Vector3(hit.point.x, f.y, f.z);
    const meshes = project(scene, all, centre, FROM_LEFT, new THREE.Vector3(f.w, f.w, 0.1), mat);
    if (!meshes.length) continue;
    // Beside the driver's legs is behind the text during the other two entries, so it comes and goes.
    decals.push({ shot: 'projects', materials: [mat], id: f.id === 'formula-function' ? f.id : undefined });
    const { lw, lh } = logoSize(f.art, f.w, f.h);
    spots.push({
      id: f.id, shot: 'projects', meshes, center: centre, view: new THREE.Vector3(...f.view).normalize(),
      right: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0), width: lw, height: lh, sx: -0.2, roll: 0,
    });
  }

  return { decals, spots };
}

/** Fades each cover's artwork with how much of that cover is on screen (0..1 per shot id). */
export function setDecalWeights(decals: Decal[], weight: (shot: string) => number, onShow: (id: string) => number) {
  for (const d of decals) {
    const w = weight(d.shot) * (d.id ? onShow(d.id) : 1);
    for (const m of d.materials) { m.opacity = w; m.visible = w > 0.001; }
  }
}
