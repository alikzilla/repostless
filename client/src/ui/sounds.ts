// Короткие звуки синтезом WebAudio: без файлов и без сетевых запросов.

let ctx: AudioContext | null = null;

export function unlockAudio() {
  ctx ??= new AudioContext();
  void ctx.resume();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.15) {
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

export const sfx = {
  swipe: () => tone(520, 0, 0.12, 'triangle', 0.08),
  tick: () => tone(880, 0, 0.06, 'square', 0.04),
  reveal: () => {
    tone(523, 0, 0.18, 'triangle');
    tone(659, 0.12, 0.18, 'triangle');
    tone(784, 0.24, 0.3, 'triangle');
  },
  vote: () => tone(660, 0, 0.08, 'sine', 0.1),
  podium: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.14, 0.35, 'triangle', 0.12)),
};
