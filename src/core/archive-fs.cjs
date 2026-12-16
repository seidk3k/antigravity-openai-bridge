'use strict';

// Electron's main-process fs wrapper treats every path containing an .asar
// archive as a virtual directory. Reading, writing, copying, or renaming the
// archive file itself through node:fs then fails with
// `ENOENT, not found in <archive>`. Use the unpatched fs inside Electron and
// plain node:fs everywhere else (tests and the CLI).
let fs;
try {
  fs = require('original-fs');
} catch {
  fs = require('node:fs');
}

module.exports = fs;
