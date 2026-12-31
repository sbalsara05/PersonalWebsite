/**
 * Small prompts for things a visitor might not think to try. Each shows only while it's useful and stops for the
 * rest of the visit once it has been followed. Screen readers skip them: nothing is only reachable this way.
 */

const FIRST = 2500, LATER = 7000; // ms without scrolling before the scroll cue shows: at first, and once they've got the idea
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;

function chip(className: string, html: string) {
  const el = document.createElement('p');
  el.className = `hint ${className}`;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

/** "Scroll", at the foot of the window, when the page has sat still for a while. `known` says whether they've got the idea. */
export function startScrollCue(known: () => boolean) {
  const el = chip('hint--scroll', '<i></i>Scroll');
  let timer = 0;
  const still = () => {
    el.classList.remove('is-on');
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const atEnd = document.documentElement.scrollHeight - innerHeight - scrollY < innerHeight * 0.2;
      const intro = document.documentElement.classList.contains('intro') && scrollY < innerHeight * 0.3; // the intro opens with its own
      el.classList.toggle('is-high', document.querySelector('.strip')!.getBoundingClientRect().bottom > innerHeight * 0.85);
      if (!atEnd && !intro && !document.hidden) el.classList.add('is-on');
    }, known() ? LATER : FIRST);
  };
  addEventListener('scroll', still, { passive: true });
  document.addEventListener('visibilitychange', still);
  still();
}

/** A hover prompt that follows a point on the car. `id` is what it teaches; once learned it never shows again this visit. */
export function hoverHint(id: string, text: string) {
  const key = `hint-${id}`;
  let learned = !canHover;
  try { learned ||= !!sessionStorage.getItem(key); } catch { /* storage blocked: it just shows again next time */ }
  const el = learned ? null : chip('hint--hover', `<i></i>${text}`);
  return {
    get learned() { return learned; },
    learn() {
      if (learned) return;
      learned = true;
      try { sessionStorage.setItem(key, '1'); } catch { /* as above */ }
      el?.classList.remove('is-on');
      setTimeout(() => el?.remove(), 600);
    },
    /** Shows it centred under a point in the window, or hides it. */
    show(at: { x: number; y: number } | null) {
      if (!el || learned) return;
      if (at) el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) translateX(-50%)`;
      el.classList.toggle('is-on', !!at);
    },
  };
}
