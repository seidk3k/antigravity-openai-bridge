'use strict';
const { enableResponsesAdapter, ensureResponsesAdapter, installAdapterStartup, disableResponsesAdapter } = require('../src/core/responses-adapter.cjs');
const profileId = process.argv[2];
(async () => {
  if (profileId === '--disable') { await disableResponsesAdapter(); return { disabled: true }; }
  if (profileId === '--install-startup') { installAdapterStartup(); return { startup: true }; }
  return profileId ? enableResponsesAdapter(profileId) : ensureResponsesAdapter();
})().then(result => {
  if (result?.disabled) { console.log('Responses compatibility adapter disabled; the original provider URL was restored.'); return; }
  if (result?.startup) { console.log('Responses compatibility adapter will start at Windows sign-in.'); return; }
  console.log(result ? 'Responses compatibility adapter is ready.' : 'No Responses compatibility adapter is configured.');
}).catch(error => { console.error(error.message); process.exitCode = 1; });
