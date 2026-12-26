let near: IntersectionObserver | undefined;

/** Loads a preview about three screens before it shows; the browser's own lazy loading starts too late to be unseen. */
export function ahead(el: Element) {
  near ??= new IntersectionObserver(
    (seen) => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        near?.unobserve(target);
        for (const img of target.querySelectorAll('img')) img.loading = 'eager';
      }
    },
    { rootMargin: '3000px 0px' },
  );
  near.observe(el);
  return () => near?.unobserve(el);
}
