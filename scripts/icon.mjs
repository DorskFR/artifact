import { readFileSync } from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const svg = readFileSync(new URL('../docs/assets/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 180, height: 180 } });
await page.setContent(
  `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="180" height="180" ')}</body></html>`,
);
await page.screenshot({
  path: new URL('../static/_ui/apple-touch-icon.png', import.meta.url).pathname,
  omitBackground: true,
});
await browser.close();
