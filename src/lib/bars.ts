/**
 * The Android app paints the strips around the page, with the clock and the buttons, in the page's `theme-color`. Themes
 * change while the page is open, so this follows them. A browser colours its own bars and is left alone.
 */
export function colourBars(): (() => void) | undefined {
  if (!('genkan' in window)) return;
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  const paint = () => {
    meta.content = getComputedStyle(document.body).backgroundColor;
  };
  paint();
  document.head.append(meta);
  const root = new MutationObserver(paint);
  root.observe(document.documentElement, { attributes: true });
  const system = matchMedia('(prefers-color-scheme: dark)');
  system.addEventListener('change', paint);
  return () => {
    root.disconnect();
    system.removeEventListener('change', paint);
    meta.remove();
  };
}
