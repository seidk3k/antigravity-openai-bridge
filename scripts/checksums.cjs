'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = fs.readdirSync('release').filter(f => /\.(exe|zip)$/.test(f)).sort();
const content = files.map(file => `${crypto.createHash('sha256').update(fs.readFileSync(path.join('release', file))).digest('hex')}  ${file}`).join('\n') + '\n';
fs.writeFileSync('release/SHA256SUMS.txt', content);
console.log(content.trim());
