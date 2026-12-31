import type { Hero } from './scene';
import { startSections } from './sections';

const root = document.documentElement;
const capture = new URLSearchParams(location.search).has('capture');
if (capture) root.classList.add('live', 'capture');

// The `live` class is set in index.html for wide screens with motion allowed.
// Phones and reduced-motion visitors see the stills in /frames. Phones only download three.js and the
// model for the opening donut, once per session; reduced-motion visitors never do.
let hero: Promise<Hero | null> = Promise.resolve(null);
if (root.classList.contains('live')) {
  const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
  hero = import('./scene')
    .then((m) => m.start(canvas, { capture }))
    .then((h) => {
      root.classList.add('ready');
      (window as any).__ready = true;
      return h;
    })
    .catch((err) => {
      console.error('[scene] falling back to still frames:', err);
      root.classList.remove('live', 'ready');
      (window as any).__failed = String(err);
      return null;
    });
}

if (!capture) startSections(root.classList.contains('live'));
if (root.classList.contains('intro')) opening();
else if (root.classList.contains('intro-fade')) markSeen();

function markSeen() {
  try { sessionStorage.setItem('intro-seen', '1'); } catch { /* storage blocked: it just plays again */ }
}

/**
 * The opening donut: src/intro draws it, this ties it to the page's scroll. The hero is pinned inside a
 * tall track while the scroll position runs the donut forwards or backwards over it, and it fades in as
 * the smoke clears.
 */
function opening() {
  const overlay = document.querySelector<HTMLElement>('#opening')!;
  const title = overlay.querySelector<HTMLElement>('.opening__title')!;
  const track = document.querySelector<HTMLElement>('.track')!, cover = track.querySelector<HTMLElement>('.cover--hero')!;
  const page = new AbortController();
  let ended = false, covered = true;
  let skipPlayback: (() => void) | undefined;

  // The hero's own name and title, in the same place, over the opening shot.
  for (const el of cover.querySelectorAll('.wordmark, .title')) {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.inert = true;
    title.append(copy);
  }
  title.insertAdjacentHTML('beforeend', '<p class="opening__cue">Scroll</p>');

  const length = () => Math.max(1, track.offsetHeight - cover.offsetHeight);
  const toHero = (behavior: ScrollBehavior) => scrollTo({ top: length(), behavior });
  const dropTrack = () => { (window as any).__dropIntro(); page.abort(); }; // defined in index.html
  const skip = () => {
    if (ended) return;
    ended = true;
    markSeen();
    // Keep the cover up on its own while it fades; the page beneath is already the plain hero.
    overlay.style.display = 'block';
    overlay.classList.add('is-skipped');
    dropTrack();
    skipPlayback?.();
    setTimeout(() => overlay.remove(), 450);
  };

  const { signal } = page;
  overlay.querySelector('button')!.addEventListener('click', skip);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && covered) skip(); }, { signal });
  // Tabbing into the hero while it's still covered goes straight to it.
  document.addEventListener('focusin', (e) => { if (covered && cover.contains(e.target as Node)) toHero('instant'); }, { signal });
  // "Back to top" means the hero, not the start of the donut.
  document.addEventListener('click', (e) => {
    if (!e.defaultPrevented && (e.target as Element).closest?.('a[href="#top"]')) { e.preventDefault(); toHero('smooth'); }
  }, { signal });

  // index.html drops the `intro` class if loading takes too long.
  new MutationObserver((_, seen) => {
    if (root.classList.contains('intro')) return;
    seen.disconnect();
    if (!ended) { ended = true; page.abort(); overlay.remove(); }
  }).observe(root, { attributeFilter: ['class'] });

  import('./intro')
    .then((m) => {
      const [from, to] = m.SCRUB.titleOut;
      return m.play({
        overlay, hero,
        alive: () => !ended && root.classList.contains('intro'),
        track: () => Math.min(1, Math.max(0, scrollY / length())),
        onPlay() { root.classList.add('intro-playing'); overlay.classList.add('is-playing'); },
        onReveal(shown) { covered = !shown; overlay.classList.toggle('is-clearing', shown); if (shown) markSeen(); },
        onScrub(p, over) {
          title.style.opacity = String(1 - Math.min(1, Math.max(0, (p - from) / (to - from))));
          overlay.classList.toggle('is-over', over);
        },
      });
    })
    .then((p) => { skipPlayback = p?.skip; })
    .catch((err) => { console.error('[intro] skipped:', err); skip(); });
}
