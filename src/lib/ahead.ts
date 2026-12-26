const MARGIN = '3000px 0px';
const calls = new WeakMap<Element, () => void>();
let near: IntersectionObserver | undefined;

/** Calls once when the element comes within about three screens. */
export function whenNear(el: Element, call: () => void) {
  near ??= new IntersectionObserver(
    (seen) => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        near?.unobserve(target);
        calls.get(target)?.();
      }
    },
    { rootMargin: MARGIN },
  );
  calls.set(el, call);
  near.observe(el);
  return () => near?.unobserve(el);
}

/** The browser's own lazy loading starts too late to be unseen. The first screen goes before everything else. */
export const ahead = (first: boolean) => (el: Element) => {
  const load = () => {
    for (const img of el.querySelectorAll('img')) {
      img.fetchPriority = first ? 'high' : 'low';
      img.loading = 'eager';
    }
  };
  if (!first) return whenNear(el, load);
  load();
};
