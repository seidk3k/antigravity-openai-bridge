'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
let count = 0;
for (const root of ['src', 'scripts', 'test']) {
  if (!fs.existsSync(root)) continue;
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!/\.(cjs|js)$/.test(file)) continue;
    const name = path.join(root, file);
    new vm.Script(fs.readFileSync(name, 'utf8'), { filename: name });
    count++;
  }
}
console.log(`Syntax checked ${count} JavaScript files.`);
