import { startScrollCue } from './hints';

/** Sections whose entries hold still while you read them. How long they hold is `--hold` in style.css. */
const HELD = '#projects, #experience, #leadership';

/** Scroll positions between which an entry holds still. Null for one that just scrolls by. */
export function holdOf(entry: HTMLElement | null) {
  const box = entry?.parentElement;
  if (!entry || !box?.classList.contains('hold')) return null;
  const top = parseFloat(entry.style.top) || 0, start = box.getBoundingClientRect().top + scrollY - top;
  return { start, end: start + box.offsetHeight - entry.offsetHeight };
}

/**
 * About's sheet opens a row every ROW screens of scrolling, except the last: that one hands over to the steering
 * wheel (src/skills.ts) for the rest of the hold. The hold's length is set in style.css.
 */
const ROW = 0.38;
/** The scroll position where the Skills row opens. Infinity when the sheet isn't held (phones). */
export function skillsFrom() {
  const sheet = document.querySelector<HTMLElement>('.sheet'), held = holdOf(sheet);
  return held ? held.start + (sheet!.childElementCount - 1) * ROW * innerHeight : Infinity;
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
  const blocks = !fade ? [] : [...document.querySelectorAll<HTMLElement>('.cover:not(.cover--hero) .body > *, .cover--hero > :is(.body, .strip, .wordmark, .title)')];
  if (fade) {
    holdEntries();
    // Once they've scrolled out of the first entry that holds still, they know there's more below.
    const first = document.querySelector<HTMLElement>('.hold > *');
    startScrollCue(() => { const held = holdOf(first); return !!held && scrollY > held.end + innerHeight * 0.3; });
  }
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
    return held && { start: held.start + k * ROW * innerHeight, end: k === rows.length - 1 ? held.end : held.start + (k + 1) * ROW * innerHeight };
  };
  let open = -1;
  rows.forEach((row, k) => row.addEventListener('click', () => {
    const at = openAt(k);
    if (at && k !== open) scrollTo({ top: (at.start + at.end) / 2, behavior: 'smooth' });
  }));
  const ramp = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  /** How far down the window a section's heading is, in pixels. */
  const headingAt = (at: HTMLElement) => (at.querySelector('.head') ?? at).getBoundingClientRect().top;
  let queued = false;

  const update = () => {
    queued = false;
    const h = innerHeight, left = document.documentElement.scrollHeight - h - scrollY;
    const rects = blocks.map((el) => el.getBoundingClientRect());
    const holds = blocks.map(holdOf);
    blocks.forEach((el, i) => {
      const r = rects[i], held = holds[i];
      // The end of the page can't scroll any higher, so whatever is there shows in full.
      let arriving = Math.max(ramp((h * 0.97 - r.top) / (h * 0.2)), ramp(1 - left / (h * 0.25)));
      // Entries clear out sooner than headings, so one is gone before the next is up.
      let leaving = el.tagName === 'ARTICLE' ? ramp((r.bottom - h * 0.13) / (h * 0.17)) : ramp((r.bottom - h * 0.07) / (h * 0.16));
      if (held) {
        // Entries that hold hand over: one is mostly gone before the next is up, however far apart they are.
        const before = holds[i - 1], after = holds[i + 1];
        if (before) arriving = ramp(((scrollY - before.end) / (held.start - before.end) - 0.38) / 0.52);
        leaving = 1 - ramp((scrollY - held.end) / (after ? (after.start - held.end) * 0.6 : h * 0.34));
      }
      if (el === sheet && held) { // gives the screen to the steering wheel, and stays gone
        leaving = 1 - ramp((scrollY - skillsFrom() - h * 0.16) / (h * 0.3));
        el.style.visibility = leaving < 0.02 ? 'hidden' : '';
      }
      if (el.parentElement === hero) { arriving = 1; leaving = ramp((hero.getBoundingClientRect().bottom - h * 0.42) / (h * 0.32)); } // the opening screen goes as one
      const o = el.contains(document.activeElement) ? 1 : Math.min(arriving, leaving);
      el.style.opacity = o > 0.995 ? '' : o.toFixed(3);
    });
    const held = holdOf(sheet);
    if (held) {
      const k = Math.min(rows.length - 1, Math.max(0, Math.floor((scrollY - held.start) / (ROW * h))));
      if (k !== open) { open = k; rows.forEach((row, i) => row.classList.toggle('is-open', i === k)); }
    }
    const past = hero.getBoundingClientRect().bottom < h * 0.45;
    bar.classList.toggle('is-on', past);
    let now = -1;
    links.forEach(({ at }, i) => { if (headingAt(at) < h * 0.66) now = i; });
    if (left < 2) now = links.length - 1;
    // Where each piece starts and stops filling, as distances still to scroll (negative = already passed).
    const pieces = bars.flatMap(({ at, parts }) => parts.map(({ entry, fill }, i) => {
      const r = entry.getBoundingClientRect(), held = holdOf(entry) ?? (entry.parentElement === sheet ? openAt(i) : null), start = headingAt(at) - h * 0.66;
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
  // A link to a far section fades out, cuts there and fades back in, rather than racing the car through everything between.
  if (fade) document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]'), root = document.documentElement;
    if (!link || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const target = link.hash === '#top' || link.hash === '' ? null : document.querySelector<HTMLElement>(link.hash);
    const y = target ? target.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(target).scrollMarginTop) || 0) : document.querySelector<HTMLElement>('.track')!.offsetHeight - hero.offsetHeight; // the top is the hero, past the intro's scroll
    if (Math.abs(y - scrollY) < innerHeight * 1.6) return;
    e.preventDefault();
    root.classList.add('is-jumping');
    setTimeout(() => {
      scrollTo({ top: y, behavior: 'instant' });
      history.pushState(null, '', target ? link.hash : location.pathname + location.search);
      update();
      dispatchEvent(new Event('jumped'));
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('is-jumping')));
    }, 240);
  });
  addEventListener('scroll', wake, { passive: true });
  addEventListener('resize', wake);
  document.addEventListener('focusin', wake);
  document.addEventListener('focusout', wake);
  update();
}
