/** Two-tone alert for a new report. Browsers only allow sound after the person has clicked on the page once. */
export function playAlert(): void {
  try {
    const ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    [880, 660, 880, 660].forEach((hz, i) => {
      const at = ctx.currentTime + i * 0.22;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.21);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* no audio output */
  }
}
