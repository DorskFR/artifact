import { describe, expect, it } from 'vitest';
import { chosen, tidy } from './upload.ts';

const file = (path: string) => {
  const f = new File(['x'], path.split('/').at(-1) ?? '');
  if (path.includes('/')) Object.defineProperty(f, 'webkitRelativePath', { value: path });
  return f;
};
const paths = (...all: string[]) => chosen(all.map(file)).map((i) => i.path);

describe('chosen files', () => {
  it('takes the content of a folder, not the folder', () => {
    expect(paths('site/index.html', 'site/img/a.png')).toEqual(['index.html', 'img/a.png']);
    expect(paths('site/img/a.png')).toEqual(['img/a.png']);
  });
  it('leaves single files and mixed drops as they are', () => {
    expect(paths('plan.html')).toEqual(['plan.html']);
    expect(paths('a/x.png', 'b/x.png')).toEqual(['a/x.png', 'b/x.png']);
  });
  it('drops hidden files', () => {
    expect(paths('site/.DS_Store', 'site/index.html', 'site/.git/config')).toEqual(['index.html']);
    expect(tidy([])).toEqual([]);
  });
});
