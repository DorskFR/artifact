import { expect, it } from 'vitest';
import { fitPage, measureFit } from './fit.ts';

const at = { chromium: 'chromium', origin: 'http://o' };

it('reads the measured width', async () => {
  let asked = '';
  const run = async (_: string, args: string[]) => {
    asked = args.at(-1) ?? '';
    return '<html><body>width=612;</body></html>';
  };
  expect(await measureFit({ ...at, run }, 'abc')).toEqual({ width: 612, screen: 390 });
  expect(asked).toBe('http://o/_api/fit-page/abc');
});

it('says nothing when the page could not be measured', async () => {
  expect(await measureFit({ ...at, run: async () => '' }, 'abc')).toBeUndefined();
});

it('keeps the address inside the script', () => {
  expect(fitPage('/a/</script><b>')).not.toContain('</script><b>');
});
