/** Sections whose entries hold still while you read them. How long they hold is `--hold` in style.css. */
const HELD = '#projects, #experience, #leadership';

/** Scroll positions between which an entry holds still. Null for one that just scrolls by. */
export function holdOf(entry: HTMLElement | null) {
  const box = entry?.parentElement;
  if (!entry || !box?.classList.contains('hold')) return null;
  const top = parseFloat(entry.style.top) || 0, start = box.getBoundingClientRect().top + scrollY - top;
  return { start, end: start + box.offsetHeight - entry.offsetHeight };
}

/** Gives each entry a box taller than itself to stick inside, in the middle of the window. */
function holdEntries() {
  const entries = [...document.querySelectorAll<HTMLElement>(HELD)].flatMap((s) => [...s.querySelectorAll<HTMLElement>('article')]);
  const sheet = document.querySelector<HTMLElement>('.sheet');
  if (sheet) entries.push(sheet); // the whole sheet holds while its rows open in turn
  for (const entry of entries) {
    const box = document.createElement('div');
    box.className = 'hold';
    entry.replaceWith(box); box.append(entry);
  }
  // Centred below the top bar. One too tall for the window holds once its end is in view instead.
  const place = () => {
    const bar = 88, room = innerHeight - bar;
    for (const entry of entries) entry.style.top = `${Math.round(entry.offsetHeight < room - 24 ? bar + (room - entry.offsetHeight) * 0.42 : innerHeight - entry.offsetHeight - 24)}px`;
  };
  place();
  addEventListener('resize', place);
  document.fonts.ready.then(place);
}

/**
 * Keeps the bar at the top showing which section you're in. With `fade`, also shows one thing at a time:
 * each heading and entry fades in as it scrolls up into view and out as it leaves, so neighbours never
 * read as one block.
 *
 * Down the side, each section also has a progress bar, split into a piece per entry. A piece fills while its
 * entry is being read, so a full bar means the section is over and the next one is starting.
 */
export function startSections(fade: boolean) {
  const blocks = !fade ? [] : [...document.querySelectorAll<HTMLElement>('.cover:not(.cover--hero) .body > *')];
  if (fade) holdEntries();
  const bar = document.querySelector<HTMLElement>('.bar')!, hero = document.querySelector<HTMLElement>('.cover--hero')!;
  const links = [...bar.querySelectorAll<HTMLAnchorElement>('nav a')].map((a) => ({ a, at: document.querySelector<HTMLElement>(a.hash)! }));
  const rail = document.createElement('div');
  rail.className = 'rail';
  rail.setAttribute('aria-hidden', 'true'); // the top bar says the same thing to screen readers
  const bars = links.map(({ a, at }) => {
    const el = document.createElement('div'), name = document.createElement('span'), pieces = document.createElement('div');
    el.className = 'rail__section'; name.className = 'rail__name'; pieces.className = 'rail__pieces';
    name.textContent = a.textContent;
    const entries = [...at.querySelectorAll<HTMLElement>('article')], own = entries.length ? entries : [at]; // Contact is one piece
    const parts = own.map((entry) => {
      const piece = document.createElement('i'), fill = document.createElement('b');
      piece.append(fill); pieces.append(piece);
      return { entry, fill };
    });
    el.append(name, pieces); rail.append(el);
    return { el, at, parts };
  });
  document.body.append(rail);
  const sheet = document.querySelector<HTMLElement>('.sheet'), rows = [...(sheet?.children ?? [])] as HTMLElement[];
  /** Where row `k` of the sheet is open, as scroll positions. Null when the sheet isn't held (phones). */
  const openAt = (k: number) => {
    const held = holdOf(sheet);
    return held && { start: held.start + ((held.end - held.start) * k) / rows.length, end: held.start + ((held.end - held.start) * (k + 1)) / rows.length };
  };
  let open = -1;
  rows.forEach((row, k) => row.addEventListener('click', () => {
    const at = openAt(k);
    if (at && k !== open) scrollTo({ top: (at.start + at.end) / 2, behavior: 'smooth' });
  }));
  const ramp = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  let queued = false;

  const update = () => {
    queued = false;
    const h = innerHeight, left = document.documentElement.scrollHeight - h - scrollY;
    const rects = blocks.map((el) => el.getBoundingClientRect());
    blocks.forEach((el, i) => {
      const r = rects[i];
      // The end of the page can't scroll any higher, so whatever is there shows in full.
      const arriving = Math.max(ramp((h * 0.97 - r.top) / (h * 0.2)), ramp(1 - left / (h * 0.25)));
      // Entries clear out sooner than headings, so one is gone before the next is up.
      const leaving = el.tagName === 'ARTICLE' ? ramp((r.bottom - h * 0.13) / (h * 0.17)) : ramp((r.bottom - h * 0.07) / (h * 0.16));
      const o = el.contains(document.activeElement) ? 1 : Math.min(arriving, leaving);
      el.style.opacity = o > 0.995 ? '' : o.toFixed(3);
    });
    const held = holdOf(sheet);
    if (held) {
      const k = Math.min(rows.length - 1, Math.max(0, Math.floor(((scrollY - held.start) / (held.end - held.start)) * rows.length)));
      if (k !== open) { open = k; rows.forEach((row, i) => row.classList.toggle('is-open', i === k)); }
    }
    const past = hero.getBoundingClientRect().bottom < h * 0.45;
    bar.classList.toggle('is-on', past);
    let now = -1;
    links.forEach(({ at }, i) => { if (at.getBoundingClientRect().top < h * 0.5) now = i; });
    if (left < 2) now = links.length - 1;
    // Where each piece starts and stops filling, as distances still to scroll (negative = already passed).
    const pieces = bars.flatMap(({ at, parts }) => parts.map(({ entry, fill }, i) => {
      const r = entry.getBoundingClientRect(), held = holdOf(entry) ?? (entry.parentElement === sheet ? openAt(i) : null), start = at.getBoundingClientRect().top - h * 0.5;
      if (held) return { fill, r, held, first: !i, from: i ? held.start - scrollY - h * 0.15 : start, to: held.end - scrollY };
      return { fill, r, held, first: !i, from: i ? r.top - h * 0.75 : start, to: r.bottom - h * 0.42 };
    }));
    pieces.forEach((p, i) => {
      const next = pieces[i + 1];
      // Entries close together hand over when the gap between them is mid-screen; a new section always starts on its heading.
      if (next && p.to > next.from) p.to = next.first ? next.from : next.from = p.held ? p.to : (p.r.bottom + next.r.top) / 2 - h * 0.5;
      const to = Math.min(p.to, left), from = Math.min(p.from, to - 1);
      p.fill.style.transform = `scaleY(${Math.min(1, Math.max(0, -from / (to - from))).toFixed(3)})`;
    });
    bars.forEach(({ el }, i) => { el.classList.toggle('is-now', i === now); el.classList.toggle('is-done', i < now); });
    rail.classList.toggle('is-on', past);
    links.forEach(({ a }, i) => { if (i === now) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  };
  const wake = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener('scroll', wake, { passive: true });
  addEventListener('resize', wake);
  document.addEventListener('focusin', wake);
  document.addEventListener('focusout', wake);
  update();
}
