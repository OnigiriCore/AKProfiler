// SPDX-License-Identifier: Apache-2.0
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const AK = require('./core.js');
const source = [1,2,3,4,200000000,1];
const log = AK.demo();
const report = AK.analyze(log);
const trace = (data, lost=0, trigger=0) =>
  AK.encode('AKT1', [...source,data.length/4,lost,trigger,...data]);

test('CRC check vector and damaged frames', () => {
  assert.equal(AK.crc(Buffer.from('123456789')),0xcbf43926);
  for (const value of ['',log.slice(0,-3),log.replace('060d','060c'),log+'noise',
                       AK.encode('AKP1',source),AK.encode('AKP1',[...source,4,1,1])])
    assert.throws(() => AK.analyze(value));
});
test('raw and baseline-corrected counts, nearest ranks and CPI', () => {
  const w = report.windows[0];
  assert.deepEqual([w.count,w.median,w.p95,w.max,w.cpi,w.medianUs],[3,320,324,324,1.6,1.6]);
  assert.equal(w.samples[0].raw[0],332);
  assert.equal(w.samples[0].empty[0],12);
  assert.equal(w.totals.instructions,600);
  assert.equal(report.traces[0].spans[0].cycles,224);
  assert.equal(report.traces[0].trigger,224);
  assert.equal(report.traces[0].points[0].value,-14);
});
test('reject malformed PMU layout, zero time, mixed captures', () => {
  const words = log.split('*')[0].slice(5).match(/.{8}/g).map(s => parseInt(s,16));
  for (const [i,v] of [[4,0],[5,2],[6,2],[7,1],[8,1],[9,1],[19,12]]) {
    const bad = words.slice();
    bad[i] = v;
    assert.throws(() => AK.analyze(AK.encode('AKP1',bad)));
  }
  words[0]++;
  assert.throws(() => AK.analyze(log+AK.encode('AKP1',words)), /mixed/);
});
test('nested IRQs, incomplete traces, overflow and trigger validity', () => {
  const nested = trace([1,1,4,0,2,1,5,0,3,2,5,0,6,2,4,0]);
  assert.deepEqual(AK.analyze(nested).traces[0].spans.map(s => [s.cycles,s.depth]),[[1,1],[5,0]]);
  for (const bad of [trace([1,1,1,0]),trace([1,1,1,0,2,2,2,0]),trace([3,3,1,0,2,3,1,0]),
                     trace([1,4,1,0]),trace([1,3,1,0],1),trace([1,3,1,0],0,1)])
    assert.throws(() => AK.analyze(bad));
});
test('boundary and incompatible reference inputs', () => {
  assert.equal(AK.compare(AK.analyze(AK.demo(336)),report).failed,false);
  assert.equal(AK.compare(AK.analyze(AK.demo(337)),report).failed,true);
  for (const ref of [{...report,windows:[]}, {...report,source:{...report.source,sim:0}},
                     {...report,windows:[{id:1,median:12},{id:1,median:24}]}])
    assert.throws(() => AK.compare(report,ref));
  for (const limit of [-1,NaN,Infinity]) assert.throws(() => AK.compare(report,report,limit));
});
test('CLI stdin, compare, predictions and status codes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ak-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const base = path.join(dir,'base.log'), ref = path.join(dir,'ref.json');
  const cli = (input,...args) => spawnSync(process.execPath,[path.join(__dirname,'ak.js'),...args],
                                          {input,encoding:'utf8'});
  fs.writeFileSync(base,cli('','demo').stdout);
  fs.writeFileSync(ref,JSON.stringify({source:report.source,windows:[{id:1,median:310},{id:2,median:528}]}));
  assert.deepEqual(JSON.parse(cli(log,'analyze','-').stdout),report);
  assert.equal(cli(log,'compare','-',base).status,0);
  assert.equal(cli(AK.demo(480),'compare','-',base).status,1);
  const result = cli(log,'predict','-',ref,'2');
  assert.equal(result.status,1);
  assert.equal(JSON.parse(result.stdout).comparison.deltas[0].delta,10);
  assert.equal(cli('garbage','analyze','-').status,2);
  assert.equal(cli(log,'compare','-',base,'NaN').status,2);
});
function ui(navigator={}, saved=[]) {
  const html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  const ids = new Map();
  const ctx = {clearRect(){},moveTo(){},lineTo(){},stroke(){},beginPath(){},fillRect(){}};
  function element() {
    return {click(){},children:[],files:[],getContext:()=>ctx,append(node){this.children.push(node);},
      replaceChildren(...items){this.children=items; this.value=items[0]?.value;}};
  }
  for (const [,id] of html.matchAll(/id="(\w+)"/g)) ids.set(id,element());
  const context = vm.createContext({navigator,TextDecoder,Blob,
    URL:{createObjectURL(blob){saved.push(blob);return 'blob:test';},revokeObjectURL(){}},
    setTimeout:fn=>fn(),Option:function(label,v){this.value=v;},
    document:{getElementById:id=>ids.get(id),createElement:element}});
  for (const file of ['core.js','app.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname,file),'utf8'),context);
  return id => ids.get(id);
}
test('offline UI controls and rendering with a DOM test double', async () => {
  const ids = {get:ui()};
  ids.get('demo').onclick();
  assert.equal(ids.get('view').hidden,false);
  assert.equal(ids.get('windows').children.length,2);
  assert.equal(ids.get('irqs').children.length,2);
  ids.get('base').files = [{text:async()=>AK.demo(250)}];
  ids.get('limit').valueAsNumber = 5;
  await ids.get('compare').onclick();
  assert.equal(ids.get('result').textContent,'Regression detected');
  await ids.get('file').onchange({target:{files:[{text:async()=>'bad'}]}});
  assert.equal(ids.get('view').hidden,true);
});
test('late file reads and stale comparisons cannot replace newer results', async () => {
  const get = ui();
  get('demo').onclick();
  get('limit').valueAsNumber = 5;
  let resolve;
  const delayed = {text:() => new Promise(done => {resolve=done;})};
  get('base').files = [delayed];
  const slow = get('compare').onclick();
  get('base').files = [{text:async()=>AK.demo(240)}];
  await get('compare').onclick();
  resolve(log);
  await slow;
  assert.equal(get('result').textContent,'Regression detected');
  const open = file => get('file').onchange({target:{files:[file]}});
  const pending = open(delayed);
  assert.equal(get('view').hidden,true);
  await open({text:async()=>AK.demo(410)});
  resolve(AK.demo(300));
  await pending;
  assert.equal(get('windows').children[0].children[2].textContent,410);
});
test('unexpected serial end keeps raw data without showing a passing run', async () => {
  for (const throws of [true,false]) {
    let count=0;
    const reader = {releaseLock(){}, async read(){
      if (!count++) return {value:Buffer.from(log),done:false};
      if (throws) throw Error('disconnected');
      return {done:true};
    }};
    const port = {async open(){},async close(){},readable:{getReader:()=>reader}};
    const get = ui({serial:{requestPort:async()=>port}});
    get('demo').onclick();
    await get('start').onclick();
    assert.equal(get('view').hidden,true);
    assert.equal(get('save').disabled,false);
    assert.equal(get('start').disabled,false);
  }
});
test('serial capture clears previous log and saves only newly received bytes', async () => {
  for (const data of ['', 'AKP1:partial']) {
    let sent = false;
    const saved = [];
    const reader = {releaseLock(){}, async read(){
      if (sent || !data) throw Error('disconnected');
      sent = true;
      return {value:Buffer.from(data),done:false};
    }};
    const port = {async open(){},async close(){},readable:{getReader:()=>reader}};
    const get = ui({serial:{requestPort:async()=>port}},saved);
    get('demo').onclick();
    await get('start').onclick();
    assert.equal(get('status').textContent,'disconnected');
    assert.equal(get('save').disabled,!data);
    if (data) {
      get('save').onclick();
      assert.equal(await saved[0].text(),data);
    }
  }
});
test('unreadable file cannot leave the previous log available for export', async () => {
  const get = ui();
  get('demo').onclick();
  const file = {text:async()=>{throw Error('unreadable');}};
  await get('file').onchange({target:{files:[file]}});
  assert.equal(get('status').textContent,'unreadable');
  assert.equal(get('save').disabled,true);
  assert.equal(get('view').hidden,true);
});
