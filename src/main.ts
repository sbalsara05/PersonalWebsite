const root = document.documentElement;
const capture = new URLSearchParams(location.search).has('capture');
if (capture) root.classList.add('live', 'capture');

// The `live` class is set in index.html for wide screens with motion allowed.
// Phones and reduced-motion visitors never download three.js or the model: they see the stills in /frames.
if (root.classList.contains('live')) {
  const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
  import('./scene')
    .then((m) => m.start(canvas, { capture }))
    .then(() => {
      root.classList.add('ready');
      (window as any).__ready = true;
    })
    .catch((err) => {
      console.error('[scene] falling back to still frames:', err);
      root.classList.remove('live', 'ready');
      (window as any).__failed = String(err);
    });
}
