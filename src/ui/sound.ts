let ctx: AudioContext | null = null
/** Must be called from a tap, or browsers keep audio muted */
export function unlock() { ctx ??= new AudioContext(); void ctx.resume(); return ctx }
function loop(play: (c: AudioContext, out: GainNode) => void, every: number) {
  const c = unlock(), out = c.createGain()
  out.connect(c.destination)
  play(c, out)
  const t = setInterval(() => play(c, out), every)
  return () => { clearInterval(t); out.gain.value = 0; out.disconnect() }
}
export const ring = () => {
  navigator.vibrate?.([800, 400, 800, 400, 800])
  const stop = loop((c, out) => [0, 0.2, 0.4, 0.9, 1.1, 1.3].forEach((t, i) => {
    const o = c.createOscillator(), g = c.createGain(), at = c.currentTime + t
    o.type = 'triangle'; o.frequency.value = [659, 784, 988, 659, 784, 1175][i]
    g.gain.setValueAtTime(0.35, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.28)
    o.connect(g).connect(out); o.start(at); o.stop(at + 0.3)
  }), 2400)
  return () => { navigator.vibrate?.(0); stop() }
}
export const siren = () => loop((c, out) => {
  const o = c.createOscillator(), t = c.currentTime
  o.type = 'square'; o.frequency.setValueAtTime(700, t); o.frequency.linearRampToValueAtTime(1600, t + 0.45); o.frequency.linearRampToValueAtTime(700, t + 0.9)
  o.connect(out); o.start(t); o.stop(t + 0.92)
}, 900)
