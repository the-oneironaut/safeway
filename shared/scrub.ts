/** Removes anything that could place or identify someone from a crash report: private links, coordinates, long numbers, emails */
export const scrub = (s: string) => s
  .replace(/\/(t|c|watch|connect|trips|links)\/[\w-]{8,}/g, '/$1/…')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '…@…')
  .replace(/([?&][\w-]+=)[^&\s)]+/g, '$1…')
  .replace(/-?\d{1,3}\.\d{3,}/g, '#.#')
  .replace(/\+?\d[\d -]{6,}\d/g, '#')

/** "Chrome 140 on Android": enough to reproduce a bug, too coarse to track anyone */
export function browserName(ua: string) {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown'
  const m = ua.match(/(SamsungBrowser|EdgA?|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/) ?? ua.match(/(Version)\/(\d+).*Safari/)
  const name = m && ({ SamsungBrowser: 'Samsung Internet', Edg: 'Edge', EdgA: 'Edge', FxiOS: 'Firefox', CriOS: 'Chrome', Version: 'Safari' }[m[1]] ?? m[1])
  // Edge and Samsung also say "Chrome", so prefer their own token when present
  const own = ua.match(/(SamsungBrowser|EdgA?)\/(\d+)/)
  return own ? `${own[1] === 'SamsungBrowser' ? 'Samsung Internet' : 'Edge'} ${own[2]} on ${os}` : name ? `${name} ${m![2]} on ${os}` : `Other on ${os}`
}
