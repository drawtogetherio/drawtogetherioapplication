// The last brush picked (and its size, opacity and other settings) comes back on the next load, on the account and on an iPad.
// Needs `npm run dev` with dev login on. Usage: node tests/lastbrush.mjs [http://localhost:5173]
import { chromium, devices } from '@playwright/test';
import fs from 'node:fs';

const base = (process.argv[2] ?? 'http://localhost:5173').replace(/\/$/, '');
const out = 'test-results/lastbrush';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];
let failed = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) failed++; };
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 40[1349]/.test(m.text())) errors.push('console: ' + m.text()); });
};
const settings = (page) => page.evaluate(() => { const s = window.doodlehive.ed.settings; return { brush: s.brushPreset, size: s.brush.size, opacity: s.brush.opacity, eraser: s.eraserPreset }; });
const pickBrush = async (page, tab, name, tap = false) => {
  const btn = page.locator('.topbar [aria-label^="Brush (B)"]');
  if (tap) await btn.tap(); else await btn.click();
  await page.waitForSelector('.brush-library');
  const t = page.getByRole('tab', { name: tab, exact: true }), r = page.locator('.brush-pick', { has: page.locator('.brush-name', { hasText: new RegExp(`^${name}$`) }) });
  if (tap) { await t.tap(); await r.tap(); } else { await t.click(); await r.click(); }
};

// ---- Signed in: saved with the account ----
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const page = await ctx.newPage();
watch(page);
await page.goto(base + '/app');
await page.waitForURL(/\/login/);
await page.fill('#dev-name', 'Bea' + Math.floor(Math.random() * 1e6));
await page.getByRole('button', { name: 'Dev login' }).click();
await page.waitForSelector('#display-name');
await page.fill('#display-name', 'Bea');
await page.getByRole('button', { name: 'Start drawing' }).click();
await page.waitForSelector('.home:not([hidden])');
const openCanvas = async () => {
  await page.locator('.create-tile').click();
  await page.locator('.home-card', { hasText: 'Draw alone' }).click();
  await page.getByRole('button', { name: 'Create canvas' }).click();
  await page.waitForFunction(() => window.doodlehive.session.local);
};
check((await settings(page)).brush === 'ink', 'a new account starts on Ink');
await openCanvas();
await pickBrush(page, 'Pencil', 'HB Pencil');
await page.keyboard.press(']');
await page.keyboard.press(']');
const picked = await settings(page);
check(picked.brush === 'pencil' && picked.size > 4, `HB Pencil picked and made bigger (size ${picked.size.toFixed(2)})`);
await page.waitForTimeout(900);
const saved = await page.evaluate(async () => (await (await fetch('/api/me')).json()).prefs.lastBrushes);
check(saved?.slots?.brush?.id === 'pencil' && Math.abs(saved.slots.brush.params.size - picked.size) < 0.01, 'the brush and its size are saved with the account');

// A fresh device (nothing in local storage) gets it from the account.
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => window.doodlehive?.ed?.me);
let now = await settings(page);
check(now.brush === 'pencil' && Math.abs(now.size - picked.size) < 0.01, 'after a reload on a fresh device: HB Pencil at the same size');
check(await page.locator('.preset-btn', { hasText: 'HB Pencil' }).count() === 1, 'the brush button shows HB Pencil');

// Closing the app straight after picking (before the account save) still keeps it, from this device's copy.
if (!(await page.locator('.preset-btn').isVisible())) await openCanvas();
await pickBrush(page, 'Pencil', 'Charcoal');
await page.reload();
await page.waitForFunction(() => window.doodlehive?.ed?.me);
now = await settings(page);
check(now.brush === 'charcoal', 'reloading at once after picking Charcoal keeps Charcoal');
await page.waitForTimeout(900);

// A custom brush that was deleted falls back to the default instead of breaking.
await page.evaluate(() => {
  localStorage.setItem('doodlehive.brushes', JSON.stringify({ at: Date.now() + 60_000, slots: { brush: { id: 'cgone123', params: window.doodlehive.ed.settings.brush } } }));
});
await page.reload();
await page.waitForFunction(() => window.doodlehive?.ed?.me);
check((await settings(page)).brush === 'ink', 'a remembered brush that was since deleted falls back to Ink');
await ctx.close();

// ---- iPad home-screen app, drawing without an account ----
const ipad = await browser.newContext({ ...devices['iPad Pro 11'] });
const tab = await ipad.newPage();
watch(tab);
await tab.goto(base + '/app?offline');
await tab.getByRole('button', { name: 'Create canvas' }).tap();
check((await settings(tab)).brush === 'ink', 'iPad starts on Ink');
await pickBrush(tab, 'Pen', 'Marker', true);
const ipadPick = (await settings(tab)).brush;
check(ipadPick === 'marker', 'Marker is picked by tapping');
await tab.reload();
await tab.waitForFunction(() => window.doodlehive?.ed);
check((await settings(tab)).brush === ipadPick, 'after reopening on the iPad the same brush is selected');
await tab.screenshot({ path: `${out}/ipad-restored.png` });
await ipad.close();

check(!errors.length, 'no errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
process.exit(failed ? 1 : 0);
