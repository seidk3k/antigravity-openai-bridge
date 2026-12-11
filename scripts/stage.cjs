'use strict';
const path = require('node:path');
const { discoverInstall, prepare } = require('../src/core/patcher.cjs');
try {
  const directory = process.argv[2] || discoverInstall();
  if (!directory) throw new Error('Pass the Antigravity installation directory as the first argument.');
  console.log(JSON.stringify(prepare(directory, { stageRoot: path.resolve('.stage') }), null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
