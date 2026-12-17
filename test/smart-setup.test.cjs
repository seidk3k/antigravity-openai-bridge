'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {smartSetup}=require('../src/core/smart-setup.cjs');
const {compatibilityReport}=require('../src/core/compatibility.cjs');
test('smart setup is a pure confirmed proposal and preserves explicit zero/manual settings',()=>{
  const source={name:'test',baseUrl:'https://example.com/v1',apiMode:'chat',apiKey:'secret',headers:{Authorization:'secret'},models:[{model:'unknown-custom',temperature:0,topP:0,parameterMode:'manual',contextWindow:64000,maxOutputTokens:4096,reasoningEffort:'max'}]};
  const copy=structuredClone(source);const r=smartSetup(source);
  assert.deepEqual(source,copy);assert.equal(r.requiresConfirmation,true);assert.equal(r.profile.models[0].temperature,0);assert.equal(r.profile.models[0].reasoningEffort,'max');
  assert.equal(r.profile.apiKey,undefined);assert.equal(r.profile.headers,undefined);assert.equal(r.profile.timeoutMs,180000);assert.ok(r.suggestions.length>0);
});
test('smart setup warns about existing relay and DeepSeek Responses without changing working routes',()=>{
  const r=smartSetup({baseUrl:'http://127.0.0.1:17890/v1',apiMode:'responses',models:[{model:'deepseek-v4.1-flash',contextWindow:500000,maxOutputTokens:128000}]});
  assert.equal(r.profile.baseUrl,'http://127.0.0.1:17890/v1');assert.equal(r.profile.apiMode,'responses');assert.ok(r.warnings.length>=2);assert.equal(r.profile.models[0].maxOutputTokens,128000);
});
test('compatibility report describes limits without including private environment/URL details',()=>{
  const r=compatibilityReport({install:{supported:true,bridgeVersion:'0.1.8'},unlockerInstalled:true,externalPatchMarker:true,systemProxyPresent:true,lsProxyPresent:true,legacyRelayProfiles:1,legacyAdapter:true,secret:'DO_NOT_ECHO'});
  assert.equal(r.ok,false);assert.ok(r.checks.some(c=>c.name==='Relay lifecycle'));assert.ok(r.checks.some(c=>c.name==='Audit limits'));assert.ok(!JSON.stringify(r).includes('DO_NOT_ECHO'));
  const text=JSON.stringify(r);
  assert.ok(!text.includes('host/DNS changes'));assert.ok(!text.includes('no quota, location or entitlement checks are changed'));
  assert.ok(text.includes('local loopback proxies, custom DNS'));
});
test('compatibility report reflects optional client-state normalization profiles without stale blocks',()=>{
  const r=compatibilityReport({install:{supported:true,bridgeVersion:'0.1.8'},legacyClientIdentity:true});
  const check=r.checks.find(c=>c.name==='OpenCode compatibility profile');
  assert.ok(check);assert.ok(check.message.includes('client-state normalization'));
  assert.ok(check.messageRu.includes('нормализация состояния'));
});
