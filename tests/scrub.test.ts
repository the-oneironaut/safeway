import { expect, it } from 'vitest'
import { browserName, scrub } from '../shared/scrub.ts'
it('removes private details from crash text but keeps the useful part', () => {
  const s = scrub('TypeError: x is undefined at https://a.dev/t/AbCdEfGh1234567890 (12.97161,77.64120) call +91 98765 43210 q=/api/search?q=home&lat=12.9 me@x.com index-abc.js:10:2042')
  expect(s).toContain('TypeError: x is undefined'); expect(s).toContain('index-abc.js:10:2042')
  for (const bad of ['AbCdEfGh', '12.97161', '77.64120', '98765', 'home', 'me@x.com']) expect(s).not.toContain(bad)
})
it('names browsers coarsely', () => {
  expect(browserName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe('Chrome 140 on Android')
  expect(browserName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36')).toBe('Samsung Internet 28 on Android')
  expect(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1')).toBe('Safari 18 on iOS')
})
