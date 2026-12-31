// SPDX-License-Identifier: Apache-2.0
'use strict';

const AK = (() => {
  const events = ['cycles', 'instructions', 'fetch', 'branchMiss', 'hazard', 'read', 'write', 'irqLatency'];
  function check(ok, message) {
    if (!ok) throw new Error(message);
  }
  const hex = n => n.toString(16).padStart(8, '0');
  function crc(bytes) {
    let value = 0xffffffff;
    for (const byte of bytes) {
      value ^= byte;
      for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    }
    return (~value) >>> 0;
  }
  function encode(kind, words) {
    check(words.every(w => Number.isInteger(w) && w >= -2147483648 && w <= 0xffffffff), 'invalid word');
    const bytes = new Uint8Array(words.length * 4);
    const view = new DataView(bytes.buffer);
    words.forEach((w, i) => view.setUint32(i*4, w));
    return kind + ':' + words.map(w => hex(w >>> 0)).join('') + '*' + hex(crc(bytes));
  }
  function decode(line) {
    const match = /^(AK[PT]1):([0-9a-fA-F]+)\*([0-9a-fA-F]{8})$/.exec(line);
    check(match && match[2].length % 8 === 0, 'bad frame');
    const bytes = Uint8Array.from(match[2].match(/../g), x => parseInt(x, 16));
    check(crc(bytes) === parseInt(match[3], 16), 'CRC mismatch');
    const view = new DataView(bytes.buffer);
    const words = Array.from({length: bytes.length/4}, (_, i) => view.getUint32(4*i));
    const [a,b,c,d,hz,sim,n] = words;
    check(hz && sim <= 1 && n > 0 && n <= 16384, 'invalid clock, source or length');
    return {kind: match[1], key: [a,b,c,d].map(hex).join(''), hz, sim, n, words};
  }
  function traceOf(frame) {
    const {words, n, hz} = frame;
    const [, , , , , , , lost, triggered] = words;
    check(words.length === 9+4*n && triggered <= 1 && lost === 0, 'partial trace or dropped events');
    const stack = [], spans = [], points = [];
    let previous = words[9], time = 0, trigger = null;
    for (let i = 9; i < words.length; i += 4) {
      const [tick, kind, id, value] = words.slice(i, i+4);
      const delta = (tick-previous) >>> 0;
      check(delta < 0x80000000, 'ambiguous tick order');
      time += delta;
      previous = tick;
      if (kind === 1) stack.push({id, start: time, depth: stack.length});
      else if (kind === 2) {
        const start = stack.pop();
        check(start && start.id === id, 'unpaired IRQ');
        const cycles = time-start.start;
        spans.push({...start, cycles, us: cycles*1e6/hz});
      } else if (kind === 3) points.push({tick: time, id, value: value | 0});
      else {
        check(kind === 4 && trigger === null, 'bad trigger or event');
        trigger = time;
      }
    }
    check(stack.length === 0 && Number(trigger !== null) === triggered, 'incomplete trace');
    return {spans, points, trigger, duration: time};
  }
  function analyze(text) {
    check(text.length <= 8*1024*1024, 'capture exceeds 8 MiB');
    const groups = new Map(), traces = [];
    let source, frames = 0;
    for (const line of text.trim().split(/\r?\n/)) {
      if (!line.trim()) continue;
      const frame = decode(line.trim());
      const {key,hz,sim,kind,words,n} = frame;
      source ??= {key, hz, sim};
      check(key === source.key && hz === source.hz && sim === source.sim, 'mixed captures');
      frames++;
      if (kind === 'AKT1') {
        traces.push(traceOf(frame));
        continue;
      }
      check(words.length === 9+9*n && words[7] === 0x060d0201 && words[8] === 0x0c040a07,
            'unexpected PMU layout');
      const empty = words.slice(10,18);
      check(n > 1 && words[9] === 0, 'need leading empty window');
      for (let i = 18; i < words.length; i += 9) {
        const id = words[i], raw = words.slice(i+1,i+9);
        check(id && raw[0] > empty[0], 'invalid window or nonpositive net cycles');
        const net = raw.map((v, j) => v-empty[j]);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push({raw, empty, net});
      }
    }
    check(source, 'empty capture');
    const windows = [...groups].sort(([a],[b]) => a-b).map(([id, samples]) => {
      const sorted = samples.map(s => s.net[0]).sort((a,b) => a-b);
      const quantile = q => sorted[Math.ceil(q*sorted.length)-1];
      const median = quantile(0.5);
      const totals = events.map((_,i) => samples.reduce((sum,s) => sum+s.net[i],0));
      return {id, count:samples.length, median, p95:quantile(0.95), max:sorted.at(-1),
              medianUs:median*1e6/source.hz, cpi:totals[1]>0 ? totals[0]/totals[1] : null,
              totals:Object.fromEntries(events.map((name,i) => [name, totals[i]])), samples};
    });
    return {source, frames, windows, traces};
  }
  function compare(run, reference, limit=5) {
    check(Number.isFinite(limit) && limit >= 0, 'invalid threshold');
    check(reference.source && ['key','hz','sim'].every(k => run.source[k] === reference.source[k]),
          'reference source mismatch');
    const expected = reference.windows;
    check(run.windows.length && Array.isArray(expected) && run.windows.length === expected.length,
          'different window sets');
    const index = new Map(expected.map(row => [row.id, row]));
    const deltas = run.windows.map(row => {
      const base = index.get(row.id)?.median;
      check(Number.isFinite(base) && base > 0, 'missing or invalid reference');
      const delta = row.median-base, percent = delta*100/base;
      check(Number.isFinite(percent), 'invalid percent');
      return {id:row.id, expected:base, actual:row.median, delta, percent, failed:percent>limit};
    });
    return {limit, deltas, failed:deltas.some(d => d.failed)};
  }
  function demo(cycles=320) {
    const source = [1,2,3,4,200000000,1];
    const frames = [0,4,-4].map(j => encode('AKP1', [...source,3,0x060d0201,0x0c040a07,
      0,12,6,0,0,0,0,0,0, 1,cycles+12+j,206,48,5,7,16,4,0, 2,540+j,333,59,12,7,16,9,31]));
    frames.push(encode('AKT1', [...source,8,0,1,
      0xffffff00,3,1,-14, 0xffffff60,1,2,0, 0xffffff90,3,1,4, 0xffffffe0,4,0,0,
      0x10,3,1,41, 0x40,2,2,0, 0xa0,3,1,18, 0x100,3,1,-8]));
    return frames.join('\n')+'\n';
  }
  return {analyze, compare, encode, demo, crc};
})();
if (typeof module !== 'undefined') module.exports = AK;
