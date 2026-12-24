// Real notifications, end to end, through Google's push service. Opens two Chrome windows for about 30 seconds.
// Usage: npm run dev   then   node tests/push-e2e.mjs [screenshot folder]
// Set ADMIN_TOKEN to include the team page. That part moves the local clock forward a day, so don't run it alongside e2e.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const BASE = process.env.BASE ?? 'http://localhost:8787', OUT = process.argv[2], dirs = []
const profile = async geo => {
  const d = mkdtempSync(join(tmpdir(), 'safeway-')); dirs.push(d)
  // Incognito contexts can't receive push, so these are full temporary profiles
  const c = await chromium.launchPersistentContext(d, { channel: 'chrome', headless: false, viewport: { width: 390, height: 844 }, ignoreDefaultArgs: ['--disable-background-networking', '--disable-component-update'], geolocation: { latitude: geo ? 12.9784 : 12.9352, longitude: 77.6408 } })
  await c.grantPermissions(['geolocation', 'notifications'], { origin: BASE })
  return c
}
const [me, friend] = await Promise.all([profile(true), profile(false)])
const shot = (p, n) => OUT && p.screenshot({ path: `${OUT}/${n}.png` })
const notes = p => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => n.title))
const expectNote = async (p, title) => { const t = Date.now(); let got = []; while (Date.now() - t < 25000) { got = await notes(p); if (got.includes(title)) return console.log(`ok notification "${title}" (${Date.now() - t} ms)`); await p.waitForTimeout(250) } throw new Error(`no "${title}", have ${JSON.stringify(got)}`) }
try {
  const p = me.pages()[0], f = friend.pages()[0]
  await p.goto(BASE); await p.getByText('Add someone you trust').click()
  await p.getByLabel('Name', { exact: true }).fill('Priya'); await p.getByLabel('Mobile number').fill('9876543210'); await p.getByRole('button', { name: 'Add contact' }).click()
  await p.getByRole('button', { name: 'Invite' }).click(); await p.getByText('Add your name below first').waitFor()
  await p.getByLabel('Your name, as').fill('Asha'); await p.getByRole('button', { name: 'Invite' }).click()
  const link = decodeURIComponent(await p.getByText('Send on WhatsApp').getAttribute('href')).match(/https?:\/\/\S+\/c\/\S+/)[0]
  await shot(p, '20-invite')
  // A bad connection when the page opens must not leave the button waiting forever
  let blips = 0; await friend.route('**/sw.js', r => blips++ ? r.continue() : r.abort())
  await f.goto(link); await f.getByText('Asha wants you to look out').waitFor(); await shot(f, '21-accept'); await f.waitForTimeout(500); assert.equal(await f.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0, 'first install failed')
  await f.getByRole('button', { name: 'Turn on alerts' }).click(); await f.getByText('You’re looking out for Asha').waitFor({ timeout: 20000 }); await shot(f, '22-connected'); assert.ok(blips > 1); await friend.unroute('**/sw.js'); console.log('ok connected, after a failed first install')
  await p.getByText('Alerts on', { exact: true }).waitFor({ timeout: 15000 }); await shot(p, '23-alerts-on')
  await p.getByRole('button', { name: 'Test' }).click(); await expectNote(f, 'Test from Asha')
  // The contact invites back, so each looks out for the other from a single app
  await f.getByText('Ask Asha to look out for you too').click(); await f.getByText('People you look out for').waitFor(); await f.getByText('You get their alerts on this phone').waitFor()
  await f.getByLabel('Name', { exact: true }).fill('Asha'); await f.getByLabel('Mobile number').fill('9876500000'); await f.getByRole('button', { name: 'Add contact' }).click()
  await f.getByLabel('Your name, as').fill('Priya'); await f.getByRole('button', { name: 'Invite' }).click(); const back = decodeURIComponent(await f.getByText('Send on WhatsApp').getAttribute('href')).split('text=')[1]
  await p.getByLabel('Got an invite?').fill('hello'); await p.getByRole('button', { name: 'Open', exact: true }).click(); await p.getByText('Paste the whole invite').waitFor()
  await p.getByLabel('Got an invite?').fill(back); await p.getByRole('button', { name: 'Open', exact: true }).click(); await p.getByRole('button', { name: 'Turn on alerts' }).click(); await p.getByText('You’re looking out for Priya').waitFor({ timeout: 20000 }); await shot(p, '27-mutual')
  await f.getByText('Alerts on', { exact: true }).waitFor({ timeout: 15000 }); await shot(f, '28-both'); await f.getByRole('button', { name: 'Close' }).click()
  await f.getByLabel('SOS, press and hold').click({ delay: 1500 }); await f.getByText('Alert sent to 1 person').waitFor({ timeout: 20000 }); await expectNote(p, 'Priya needs help now')
  await f.getByText('I’m safe, cancel SOS').click(); await f.getByText('I’m safe, stop sharing').click(); await f.getByText('Glad you’re safe').waitFor(); await expectNote(p, 'Priya arrived safely')
  await p.goto(BASE)
  // SOS with no trip running
  await p.getByLabel('SOS, press and hold').click({ delay: 1500 }); await p.getByText('Alert sent to 1 person').waitFor({ timeout: 20000 }); await shot(p, '24-sos-no-trip'); await expectNote(f, 'Asha needs help now')
  await p.getByText('I’m safe, cancel SOS').click(); await expectNote(f, 'Asha cancelled the SOS')
  await p.getByText('Your people can see where you are').waitFor(); await shot(p, '25-emergency'); await p.getByText('I’m safe, stop sharing').click(); await p.getByText('Glad you’re safe').waitFor()
  // A normal trip is delivered by itself
  await p.getByRole('button', { name: /^From/ }).click(); await p.getByText('Use my location').click(); await p.locator('dialog').waitFor({ state: 'detached' })
  await p.getByRole('button', { name: /^To/ }).click(); await p.getByRole('searchbox').fill('koramangala'); await p.locator('.row', { hasText: 'Koramangala' }).first().click()
  await p.getByRole('button', { name: 'Compare routes' }).click(); await p.locator('.who').scrollIntoViewIfNeeded({ timeout: 40000 }); await p.getByText('Told as soon as you start').waitFor(); await p.locator('.who').scrollIntoViewIfNeeded(); await shot(p, '26-who')
  await p.getByRole('button', { name: 'Start and tell Priya' }).click(); await p.getByText('Priya is getting alerts').waitFor(); await expectNote(f, 'Asha is on the way')
  await f.goto(link); await f.getByText('See their trip now').click(); await f.getByText('Alerts are on').waitFor(); console.log('ok contact opens trip')
  await p.getByRole('button', { name: 'End trip' }).click(); await p.getByText('I’ve arrived safely').click(); await expectNote(f, 'Asha arrived safely')
  // Leaving someone out keeps the trip from them, until they are added part way
  await p.getByRole('button', { name: /^To/ }).click(); await p.locator('.row', { hasText: 'Koramangala' }).first().click()
  await p.getByRole('button', { name: 'Compare routes' }).click(); await p.getByRole('checkbox', { name: /Priya/ }).uncheck({ timeout: 40000 }); await p.getByRole('button', { name: 'Start this trip' }).click()
  await p.getByRole('button', { name: 'Share trip' }).waitFor(); await p.waitForTimeout(6000); assert.ok(!(await notes(f)).includes('Asha is on the way'), 'left out'); assert.equal(await p.locator('dialog').count(), 0, 'no one to send a link to'); console.log('ok left out of a trip')
  await p.getByRole('button', { name: 'Share trip' }).click(); await shot(p, '29-add-later'); await p.getByRole('button', { name: 'Share with Priya' }).click(); await p.getByText('has this trip already').waitFor(); await expectNote(f, 'Asha is on the way')
  await p.getByRole('button', { name: 'Close' }).click(); await p.getByRole('button', { name: 'End trip' }).click(); await p.getByText('I’ve arrived safely').click(); await expectNote(f, 'Asha arrived safely')
  await f.goto(link); await f.getByRole('button', { name: 'Stop getting alerts' }).click(); await f.getByText('Asha wants you to look out').waitFor(); console.log('ok contact can stop')
  if (process.env.ADMIN_TOKEN) {
    const post = (path, b) => fetch(`${BASE}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    await f.goto(`${BASE}/moderate`); await f.getByLabel('Moderator key').fill(process.env.ADMIN_TOKEN); await f.getByRole('button', { name: 'Open' }).click()
    await f.getByRole('button', { name: 'Turn on alerts' }).click(); await expectNote(f, 'Moderator alerts are on')
    const at = [12.85 + Math.random() / 10, 77.5 + Math.random() / 10]
    await post('/reports', { kind: 'dark', at, device: 'a'.repeat(20) }); await post('/reports', { kind: 'dark', at, device: 'b'.repeat(20) }); await expectNote(f, 'A street report is now live')
    // Feedback from the app, a real crash, then the morning summary (the schedule can only be fast-forwarded locally)
    await p.getByRole('button', { name: 'Settings' }).click(); await p.getByText('Something wrong with the app?').click(); await p.getByLabel(/^What happened/).fill('The map was blank'); await shot(p, '30-feedback'); await p.getByRole('button', { name: 'Send' }).click(); await p.getByText('The team will see').waitFor(); await p.getByRole('button', { name: 'Done' }).click()
    await p.evaluate(() => setTimeout(() => { throw new TypeError('push test crash') }))
    if (BASE.includes('localhost')) { execFileSync('npx', ['wrangler', 'd1', 'execute', 'safeway', '--local', '--command', "DELETE FROM meta WHERE key='digest'"], { stdio: 'ignore' }); const t = new Date(); t.setUTCDate(t.getUTCDate() + 1); t.setUTCHours(4, 35, 0, 0); await fetch(`${BASE}/cdn-cgi/handler/scheduled?time=${+t}`); await expectNote(f, 'Yesterday on Safeway') }
    await f.reload(); await f.getByText('Alerts are on').waitFor(); await shot(f, '31-team'); await f.getByRole('radio', { name: /^App/ }).click(); await f.getByText('The map was blank').first().waitFor(); await f.getByText('push test crash').first().waitFor(); await shot(f, '32-app'); await f.getByText('Turn off').click(); await f.getByRole('button', { name: 'Turn on alerts' }).waitFor(); console.log('ok team page')
  }
  console.log('ALL PASSED')
} catch (e) { console.error('FAILED', e.message.split('\n').slice(0, 6).join('\n')); process.exitCode = 1; for (const [i, c] of [me, friend].entries()) await c.pages()[0].screenshot({ path: `${OUT ?? '.'}/failure-${i}.png` }).catch(() => {}) }
finally { await Promise.all([me.close(), friend.close()]); dirs.forEach(d => rmSync(d, { recursive: true, force: true })) }
