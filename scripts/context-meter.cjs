'use strict';
const { setContextUsageIndicator } = require('../src/core/native-settings.cjs');
setContextUsageIndicator(!process.argv.includes('--disable')).then(result => {
  console.log(`Antigravity context meter ${result.enabled ? 'enabled' : 'disabled'}. No process was restarted.`);
}).catch(error => { console.error(error.message); process.exitCode = 1; });
