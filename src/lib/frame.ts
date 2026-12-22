/** Links inside the frame leave it: most sites refuse to be framed, and other artifacts bring their own header. */
export function leavesFrame(href: string, current: string): boolean {
  if (!URL.canParse(href, current)) return false;
  const to = new URL(href, current);
  const from = new URL(current);
  if (!/^https?:$/.test(to.protocol)) return false;
  if (to.origin !== from.origin) return true;
  const dir = /^\/(?:a\/[^/]+|v\/[^/]+\/\d+)\//.exec(from.pathname)?.[0];
  return !dir || !to.pathname.startsWith(dir);
}

export function openOutside(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument;
  doc?.addEventListener(
    'click',
    (e) => {
      const link = (e.target as Element | null)?.closest?.('a[href]');
      if (!link || link.hasAttribute('target') || link.hasAttribute('download')) return;
      if (leavesFrame(link.getAttribute('href') ?? '', doc.baseURI))
        link.setAttribute('target', '_top');
    },
    true,
  );
}
