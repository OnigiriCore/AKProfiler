// SPDX-License-Identifier: Apache-2.0
'use strict';
const fs = require('node:fs');
const AK = require('./core.js');
const read = path => fs.readFileSync(path === '-' ? 0 : path, 'utf8');
const usage = 'node ak.js demo | analyze FILE | compare FILE BASELINE [percent] | predict FILE JSON [percent]';
function main([command, file, base, threshold, ...extra]) {
  if (command === 'demo' && !file) return process.stdout.write(AK.demo());
  if (!file || extra.length || !['analyze','compare','predict'].includes(command) ||
      (command === 'analyze' ? base !== undefined : !base)) throw new Error(usage);
  const report = AK.analyze(read(file));
  if (base) {
    const ref = command === 'compare' ? AK.analyze(read(base)) : JSON.parse(read(base));
    if (threshold !== undefined && !threshold.trim()) throw new Error('missing threshold');
    report.comparison = AK.compare(report, ref, threshold === undefined ? 5 : Number(threshold));
    if (report.comparison.failed) process.exitCode = 1;
  }
  console.log(JSON.stringify(report, null, 2));
}
try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 2; }
