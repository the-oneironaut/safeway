// Drives the real app in Chrome against a local server.
// Usage: npm run dev   then   node tests/e2e.mjs [screenshot folder]
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
const BASE = process.env.BASE ?? 'http://localhost:8787', OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] })
const errors = [], outside = new Set()
const START = { latitude: 13.0632, longitude: 77.587 }
async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, geolocation: START, permissions: ['geolocation'], ...opts })
  const p = await ctx.newPage()
  p.on('request', r => { const h = new URL(r.url()).host; if (h && h !== new URL(BASE).host) outside.add(h) })
  p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('pageerror', e => errors.push(String(e)))
  return p
}
const shot = async (p, n) => { if (OUT) { await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/${n}.png` }) } }
const noSideScroll = async p => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways')
const step = async (n, f) => { const t = Date.now(); await f(); console.log(`ok ${n} (${Date.now() - t} ms)`) }

const p = await page()
let link
try {
  await step('plan screen', async () => { await p.goto(BASE); await p.getByRole('heading', { name: 'Where are you going?' }).waitFor(); await noSideScroll(p); await shot(p, '1-plan') })
  await step('add contact', async () => {
    await p.getByText('Add someone you trust').click()
    await p.getByLabel('Name', { exact: true }).fill('Priya'); await p.getByLabel('Mobile number').fill('12345')
    await p.getByRole('button', { name: 'Add contact' }).click(); await p.getByText('Enter a 10-digit').waitFor()
    await p.getByLabel('Mobile number').fill('98765 43210'); await p.getByRole('button', { name: 'Add contact' }).click(); await p.getByText('+919876543210').waitFor()
    await p.getByLabel('Your name, as').fill('Asha'); await shot(p, '2-setup'); await p.getByRole('button', { name: 'Close' }).click()
  })
  await step('search places', async () => {
    await p.getByRole('button', { name: /^From/ }).click(); await p.getByText('Use my location').click(); await p.locator('dialog').waitFor({ state: 'detached' })
    await p.getByRole('button', { name: /^To/ }).click(); await p.getByRole('searchbox').fill('manyata tech park'); await p.locator('.row', { hasText: 'Manyata' }).first().click()
  })
  await step('search copes with typos and a lost connection', async () => {
    await p.getByRole('button', { name: /^To/ }).click(); const box = p.getByRole('searchbox')
    await box.fill('kormangla'); await p.locator('.row', { hasText: /^Koramangala/ }).first().waitFor()
    await box.fill('zzqqxv'); await p.getByText('Nothing found in Bengaluru').waitFor()
    await p.context().setOffline(true); await box.fill('indiranagar'); await p.locator('.row', { hasText: /^Indiranagar/ }).first().waitFor(); await p.context().setOffline(false)
    await p.getByRole('button', { name: 'Close' }).click()
  })
  await step('compare routes', async () => {
    await p.getByLabel(/^Leaving/).fill('20:30'); await p.getByRole('button', { name: 'Compare routes' }).click()
    await p.locator('.option').first().waitFor({ timeout: 40000 }); console.log('  ', await p.locator('.verdict').innerText(), '| options', await p.locator('.option').count())
    await noSideScroll(p); await shot(p, '3-results')
    await p.getByText('What’s along this route').click(); await shot(p, '4-detail'); await p.getByRole('button', { name: 'Close' }).click()
  })
  await step('choose who gets this trip', async () => {
    await p.getByRole('button', { name: /^Sharing with Priya/ }).click(); const priya = p.getByRole('checkbox', { name: /Priya/ }); await p.waitForTimeout(600); assert.ok(await priya.evaluate(e => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight - 120 }), 'brought into view'); assert.ok(await priya.isChecked(), 'everyone is chosen at first')
    await p.getByText('you’ll send them a link').waitFor(); await shot(p, '4b-who'); await priya.uncheck(); await p.getByText('Nobody will know about this trip').waitFor(); await p.getByText('Not sharing this trip').waitFor(); await shot(p, '4c-nobody')
    await p.getByRole('button', { name: 'Edit trip' }).click(); await p.getByRole('button', { name: 'Compare routes' }).click(); await p.locator('.option').first().waitFor({ timeout: 40000 })
    assert.ok(await p.getByRole('checkbox', { name: /Priya/ }).isChecked(), 'and again for the next trip')
  })
  await step('start trip and share', async () => {
    await p.getByRole('button', { name: 'Start this trip' }).click(); const a = p.getByText('WhatsApp Priya'); await a.waitFor()
    link = decodeURIComponent(await a.getAttribute('href')).match(/https?:\/\/\S+\/t\/\S+/)[0]; await shot(p, '5-share'); await p.getByRole('button', { name: 'Close' }).click(); await shot(p, '6-trip')
  })
  const w = await page({ geolocation: undefined, permissions: [] })
  await step('watcher sees live location', async () => { await w.goto(link); await w.getByText('Asha is on the way').waitFor(); await w.getByText(/Last seen/).waitFor({ timeout: 20000 }); await noSideScroll(w); await shot(w, '7-watch') })
  await step('nearest help', async () => { await p.getByRole('button', { name: 'Nearest help' }).click(); assert.ok(await p.locator('.stops li').count() > 0); await shot(p, '8-help'); await p.getByRole('button', { name: 'Close' }).click() })
  await step('pretend call', async () => { await p.getByRole('button', { name: 'Pretend call' }).click(); await p.getByText('Ring now').click(); await p.getByLabel('Answer').click(); await shot(p, '9-call'); await p.getByLabel('End call').click() })
  await step('SOS ignores a quick tap', async () => { await p.locator('.sos.big').click(); await p.waitForTimeout(300); assert.equal(await p.locator('.emergency').count(), 0) })
  await step('SOS reaches the watcher', async () => {
    await p.locator('.sos.big').click({ delay: 1500 }); await p.getByText('Call 112').waitFor(); assert.match(await p.locator('a[href^="sms:"]').getAttribute('href'), /9876543210.*maps\.google/)
    await shot(p, '10-sos'); await w.getByText('Asha needs help now').waitFor({ timeout: 20000 }); await shot(w, '11-watch-sos')
  })
  await step('SOS survives a reload', async () => { await p.reload(); await p.getByText('Get help now').waitFor(); await p.getByText('I’m safe, cancel SOS').click(); await w.getByText('Asha is on the way').waitFor({ timeout: 20000 }) })
  await step('off-route warning', async () => {
    for (const d of [0.004, 0.0041, 0.0042, 0.0043]) { await p.context().setGeolocation({ latitude: START.latitude + d, longitude: START.longitude - 0.003, accuracy: 10 }); await p.waitForTimeout(700) }
    await p.getByText('off the planned route').waitFor(); await p.getByRole('button', { name: 'New route' }).click(); await p.getByText('off the planned route').waitFor({ state: 'detached', timeout: 40000 })
  })
  await step('arrive', async () => { await p.getByRole('button', { name: 'End trip' }).click(); await p.getByText('I’ve arrived safely').click(); await p.getByText('Glad you’re safe').waitFor(); await w.getByText('Asha arrived safely').waitFor({ timeout: 20000 }) })
  await step('failed sharing is obvious and recovers', async () => {
    await p.getByRole('button', { name: /^From/ }).click(); await p.getByText('Use my location').click(); await p.locator('dialog').waitFor({ state: 'detached' })
    await p.getByRole('button', { name: /^To/ }).click(); await p.locator('.row', { hasText: 'Manyata' }).first().click()
    await p.route('**/api/trips', r => r.fulfill({ status: 429, json: { error: 'busy' } }))
    await p.getByRole('button', { name: 'Compare routes' }).click(); await p.getByRole('button', { name: 'Start this trip' }).click({ timeout: 40000 }); await p.getByText('Nobody can see this trip yet').waitFor(); await shot(p, '15-unshared')
    await p.unroute('**/api/trips'); await p.getByText('Share this trip').waitFor({ timeout: 15000 }); await p.getByRole('button', { name: 'Close' }).click()
    await p.getByRole('button', { name: 'End trip' }).click(); await p.getByText('I’ve arrived safely').click(); await p.getByText('Glad you’re safe').waitFor()
  })
  await step('report', async () => { await p.getByText('Report a street problem').click(); await p.getByText('No street lights').click(); await shot(p, '12-report'); await p.getByRole('button', { name: 'Send report' }).click(); await p.getByText('Thank you').waitFor(); await p.getByRole('button', { name: 'Done' }).click() })
  await step('works offline', async () => { await p.waitForTimeout(500); await p.reload(); await p.waitForTimeout(1500); await p.context().setOffline(true); await p.reload(); await p.getByText('Where are you going?').waitFor(); await p.context().setOffline(false) })
  await step('desktop and small phone', async () => { const d = await page({ viewport: { width: 1280, height: 800 } }); await d.goto(BASE); await noSideScroll(d); await shot(d, '13-desktop'); const s = await page({ viewport: { width: 320, height: 568 } }); await s.goto(BASE); await s.getByText('Compare routes').waitFor(); await noSideScroll(s); await shot(s, '14-small') })
  const real = errors.filter(e => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to load resource/.test(e))
  assert.deepEqual(real, [], 'console errors')
  assert.deepEqual([...outside], ['tiles.openfreemap.org'], 'only the map picture comes from elsewhere')
  console.log('ALL PASSED')
} catch (e) { await p.screenshot({ path: `${OUT ?? '.'}/failure.png` }).catch(() => {}); console.error('FAILED', e.message, errors); process.exitCode = 1 } finally { await browser.close() }
