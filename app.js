// SPDX-License-Identifier: Apache-2.0
'use strict';
const el = id => document.getElementById(id);
let run, capture = '', reader;
let loadVersion = 0, comparisonVersion = 0, stopRequested = false;
function table(id, rows, headings) {
  const t = el(id);
  t.replaceChildren();
  function append(values, tag) {
    const tr = document.createElement('tr');
    for (const value of values) {
      const cell = document.createElement(tag);
      cell.textContent = value;
      tr.append(cell);
    }
    t.append(tr);
  }
  if (headings) append(headings, 'th');
  for (const row of rows) append(row, 'td');
}
function select(id, values) {
  el(id).replaceChildren(...values.map(v => new Option(String(v), v)));
}
function draw() {
  const trace = run.traces[Number(el('frame').value)];
  const points = trace.points.filter(p => p.id === Number(el('channel').value));
  const values = points.map(p => p.value);
  const low = points.length ? Math.min(...values) : 0;
  const high = points.length ? Math.max(...values) : 0;
  const ctx = el('plot').getContext('2d');
  ctx.clearRect(0,0,1000,210);
  const x = t => 20 + 960*t/(trace.duration || 1);
  ctx.lineWidth = 3;
  if (trace.trigger !== null) {
    ctx.strokeStyle = '#ffbd55';
    ctx.beginPath();
    ctx.moveTo(x(trace.trigger),0);
    ctx.lineTo(x(trace.trigger),210);
    ctx.stroke();
  }
  ctx.strokeStyle = '#5ee1c9';
  ctx.fillStyle = '#5ee1c9';
  ctx.beginPath();
  for (const p of points) {
    const y = high === low ? 105 : 190-170*(p.value-low)/(high-low);
    ctx.lineTo(x(p.tick),y);
    ctx.fillRect(x(p.tick)-3,y-3,6,6);
  }
  ctx.stroke();
  el('range').textContent = '0 – ' + trace.duration + ' ticks · range ' + low + ' … ' + high +
    (trace.trigger === null ? '' : ' · trigger at ' + trace.trigger);
  table('irqs',trace.spans.map(s => [s.id,s.depth,s.start,s.cycles,s.us.toFixed(3)]),
        ['IRQ','Depth','Start tick','Cycles','µs']);
}
function traceChange() {
  const trace = run.traces[Number(el('frame').value)];
  select('channel',[...new Set(trace.points.map(p => p.id))]);
  draw();
}
function resetComparison() {
  comparisonVersion++;
  el('result').textContent = '';
  el('diff').replaceChildren();
}
function invalidate() {
  loadVersion++;
  keepRaw('');
  run = undefined;
  el('view').hidden = true;
  resetComparison();
}
function keepRaw(text) {
  capture = text;
  el('save').disabled = !text;
}
function show(text) {
  invalidate();
  keepRaw(text);
  try {
    run = AK.analyze(text);
    const {key,sim,hz} = run.source;
    el('source').textContent = (sim ? 'Simulation' : 'Target') + ' · ' + hz/1e6 + ' MHz · ' + key;
    table('windows', run.windows.map(w => [w.id,w.count,w.median,w.p95,w.max,
      w.medianUs.toFixed(3),w.cpi?.toFixed(3) ?? '—']));
    table('events',run.windows.map(w => [w.id,...Object.values(w.totals)]),
          ['ID',...Object.keys(run.windows[0]?.totals || {})]);
    el('trace').hidden = !run.traces.length;
    if (run.traces.length) {
      select('frame',run.traces.map((_,i) => i));
      traceChange();
    }
    el('view').hidden = false;
    el('status').textContent = run.frames + ' frames · ' + run.traces.length + ' traces';
  } catch (e) { el('status').textContent = e.message; }
}
el('frame').onchange = traceChange;
el('channel').onchange = draw;
el('demo').onclick = () => show(AK.demo());
el('file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  invalidate();
  const version = loadVersion;
  el('status').textContent = 'Reading file…';
  try {
    const text = await file.text();
    if (version === loadVersion) show(text);
  } catch (e) {
    if (version === loadVersion) el('status').textContent = e.message;
  }
};
el('base').onchange = el('limit').oninput = resetComparison;
el('compare').onclick = async () => {
  resetComparison();
  const version = comparisonVersion;
  try {
    const file = el('base').files[0];
    if (!file) throw Error('Choose a baseline or prediction first');
    const data = await file.text();
    if (version !== comparisonVersion) return;
    const ref = data.trim().startsWith('{') ? JSON.parse(data) : AK.analyze(data);
    const result = AK.compare(run,ref,el('limit').valueAsNumber);
    el('result').className = result.failed ? 'negative' : '';
    el('result').textContent = result.failed ? 'Regression detected' : 'Within limit';
    table('diff',result.deltas.map(d => [d.id,d.expected,d.actual,d.delta,d.percent.toFixed(2)]),
          ['ID','Expected','Measured','Δ cycles','Δ %']);
  } catch (e) {
    if (version === comparisonVersion) el('result').textContent = e.message;
  }
};
el('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([capture],{type:'text/plain'}));
  a.download = 'capture.log';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
};
el('start').disabled = !navigator.serial;
el('stop').onclick = () => {
  stopRequested = true;
  return reader?.cancel();
};
el('start').onclick = async () => {
  let port, data = '';
  el('start').disabled = true;
  try {
    port = await navigator.serial.requestPort();
    invalidate();
    el('file').disabled = el('demo').disabled = true;
    await port.open({baudRate:115200});
    reader = port.readable.getReader();
    stopRequested = false;
    el('stop').disabled = false;
    el('status').textContent = 'Reading serial data…';
    const decoder = new TextDecoder();
    while (true) {
      const {value,done} = await reader.read();
      if (done) {
        if (!stopRequested) throw Error('Serial stream ended unexpectedly');
        break;
      }
      data += decoder.decode(value,{stream:true});
      el('status').textContent = data.length + ' characters received';
      if (data.length > 8*1024*1024) {
        await reader.cancel();
        throw Error('Capture exceeds 8 MiB');
      }
    }
    show(data + decoder.decode());
  } catch (e) {
    if (reader) {
      invalidate();
      if (data) keepRaw(data);
    }
    el('status').textContent = e.message;
  } finally {
    reader?.releaseLock();
    reader = null;
    el('stop').disabled = true;
    el('file').disabled = el('demo').disabled = false;
    el('start').disabled = false;
    if (port?.readable) await port.close();
  }
};
