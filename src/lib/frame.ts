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

// A published page has no storage of its own. It can post `{ view: '#…' }` to this page, which hands the text back in the
// address of the frame at the next visit. Pages are untrusted, so only a short plain fragment is taken.
export function viewOf(data: unknown): string | undefined {
  const view = (data as { view?: unknown } | null)?.view;
  return typeof view === 'string' && /^#[\w=&.,-]{0,200}$/.test(view) ? view : undefined;
}

const viewKey = (id: string) => `artifact.view.${id}`;

export function savedView(store: Pick<Storage, 'getItem'>, id: string): string {
  return viewOf({ view: store.getItem(viewKey(id)) }) ?? '';
}

export function saveView(store: Pick<Storage, 'setItem'>, id: string, data: unknown) {
  const view = viewOf(data);
  if (view !== undefined) store.setItem(viewKey(id), view);
}
