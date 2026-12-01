// Tiny synthesized sound effects for WILD WEST HUNT: no audio files, just
// short WebAudio blips. Everything is guarded, so a browser without audio (or
// with autoplay blocked) plays silently instead of throwing.

export function createAudio() {
  let ctx = null;
  let muted = false;

  function ensure() {
    if (ctx !== null) return ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    } catch {
      return null;
    }
    return ctx;
  }

  function blip(freq, dur, type, gain, slide) {
    if (muted) return;
    const ac = ensure();
    if (ac === null || ac.state === 'suspended') return;
    try {
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ac.currentTime);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), ac.currentTime + dur);
      g.gain.setValueAtTime(gain, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      osc.connect(g);
      g.connect(ac.destination);
      osc.start();
      osc.stop(ac.currentTime + dur + 0.02);
    } catch {
      // Silence is fine.
    }
  }

  function noise(dur, gain, low) {
    if (muted) return;
    const ac = ensure();
    if (ac === null || ac.state === 'suspended') return;
    try {
      const len = Math.floor(ac.sampleRate * dur);
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = low ?? 1200;
      const g = ac.createGain();
      g.gain.setValueAtTime(gain, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(ac.destination);
      src.start();
    } catch {
      // Silence is fine.
    }
  }

  return {
    pickup() { blip(660, 0.09, 'sine', 0.12, 220); },
    craft() { blip(440, 0.12, 'triangle', 0.14, 220); blip(880, 0.1, 'sine', 0.08, 0); },
    eat() { blip(300, 0.1, 'sine', 0.12, 120); },
    hit() { blip(180, 0.16, 'sawtooth', 0.16, -90); },
    coyoteDown() { blip(520, 0.14, 'triangle', 0.12, -260); },
    dusk() { blip(220, 0.5, 'sine', 0.1, -110); blip(330, 0.4, 'sine', 0.06, -110); },
    dawn() { blip(392, 0.3, 'sine', 0.1, 196); blip(523, 0.35, 'sine', 0.08, 131); },
    win() { blip(523, 0.2, 'triangle', 0.12, 0); blip(659, 0.2, 'triangle', 0.12, 0); blip(784, 0.4, 'triangle', 0.12, 0); },
    over() { blip(220, 0.6, 'sawtooth', 0.1, -120); },
    draw() { blip(180, 0.25, 'sine', 0.06, 120); },
    release() { noise(0.09, 0.22, 3200); blip(900, 0.08, 'triangle', 0.1, -500); },
    deerDown() { blip(140, 0.3, 'sine', 0.16, -60); noise(0.12, 0.1, 500); },
    toggleMute() {
      muted = !muted;
      return muted;
    },
  };
}
