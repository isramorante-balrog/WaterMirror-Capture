/** Changes the speed of a sound and keeps its pitch: it joins short pieces where their waves match (WSOLA). */
export class Stretch {
  private data: Float32Array[];
  private base = 0;
  private step = 0;
  private prev = -1;
  constructor(readonly speed: number, channels = 2, readonly hop = 960, readonly reach = 480) { this.data = Array.from({ length: channels }, () => new Float32Array()); }
  /** Adds sound and returns what is already final. */
  push(part: Float32Array[]): Float32Array[] {
    this.data = this.data.map((d, c) => { const o = new Float32Array(d.length + part[c].length); o.set(d); o.set(part[c], d.length); return o; });
    const out: Float32Array[][] = this.data.map(() => []), { hop, reach } = this;
    for (;;) {
      const ideal = Math.round(this.step * hop * this.speed), have = this.base + this.data[0].length;
      if (Math.max(ideal + reach, this.prev + hop) + hop > have) break;
      const cont = this.prev + hop, at = this.prev < 0 ? 0 : this.match(ideal, cont);
      this.data.forEach((d, c) => {
        const o = new Float32Array(hop);
        for (let i = 0; i < hop; i++) { const b = d[at + i - this.base]; o[i] = this.prev < 0 ? b : d[cont + i - this.base] * (1 - i / hop) + b * i / hop; }
        out[c].push(o);
      });
      this.prev = at; this.step++;
      const drop = Math.min(this.prev, Math.round(this.step * hop * this.speed) - reach) - this.base;
      if (drop > 48000) { this.data = this.data.map(d => d.slice(drop)); this.base += drop; }
    }
    return out.map(l => { const o = new Float32Array(l.length * hop); l.forEach((p, i) => o.set(p, i * hop)); return o; });
  }
  private match(ideal: number, cont: number) {
    const d = this.data[0], b = this.base;
    let best = Math.max(b, ideal), top = -Infinity;
    for (let at = Math.max(b, ideal - this.reach); at <= ideal + this.reach; at += 4) {
      let dot = 0, power = 1e-9;
      for (let i = 0; i < this.hop; i += 6) { const v = d[at + i - b]; dot += v * d[cont + i - b]; power += v * v; }
      const score = dot / Math.sqrt(power);
      if (score > top) { top = score; best = at; }
    }
    return best;
  }
}
