export interface Change {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

const BLOCKS =
  'h1,h2,h3,h4,h5,h6,p,li,dt,dd,td,th,figcaption,summary,pre,blockquote,button,.figures > div';
const MAX_LINES = 3000;

const words = (el: Node): string[] =>
  el.nodeType === 3
    ? [el.textContent ?? '']
    : [...el.childNodes].flatMap((c) => (/^(SCRIPT|STYLE)$/.test(c.nodeName) ? [] : words(c)));

/** Visible text by block, without repeating a block's text for the blocks around it. */
export function textLines(body: ParentNode): string[] {
  const out: string[] = [];
  for (const el of body.querySelectorAll(BLOCKS)) {
    if (el.querySelector(BLOCKS)) continue;
    const text = words(el).join(' ').replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
  }
  return out.slice(0, MAX_LINES);
}

export function diffLines(a: readonly string[], b: readonly string[]): Change[] {
  const width = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * width);
  const at = (i: number, j: number) => lcs[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: Change[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const x = a[i];
    const y = b[j];
    if (x !== undefined && x === y) {
      out.push({ kind: 'same', text: x });
      i++;
      j++;
    } else if (x !== undefined && (y === undefined || at(i + 1, j) >= at(i, j + 1))) {
      out.push({ kind: 'removed', text: x });
      i++;
    } else if (y !== undefined) {
      out.push({ kind: 'added', text: y });
      j++;
    }
  }
  return out;
}

export const changesOnly = (all: readonly Change[]) => all.filter((c) => c.kind !== 'same');
