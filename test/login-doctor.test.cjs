'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {signInReport,classifySignInLog}=require('../src/core/login-doctor.cjs');
test('new successful session prevents stale authentication errors from being reported as current',()=>{
  const r=classifySignInLog('invalid_grant secret=private\nAuth succeeded, refreshing features\nrpc=get_auth_status valid=true');
  assert.equal(r.successfulSessionSeen,true);assert.deepEqual(r.findings,[]);
});
test('access denial remains distinct from a transport error and never proposes a bypass',()=>{
  const r=signInReport({log:'Auth succeeded\nLOCATION_NOT_ELIGIBLE detected BY PERMISSION_DENIED sk-secret OAuth token=private'});
  assert.equal(r.ok,false);assert.ok(r.checks.some(c=>c.name==='access_denied'));assert.ok(!JSON.stringify(r).includes('sk-secret'));assert.ok(!JSON.stringify(r).includes('token=private'));
  assert.ok(r.checks.some(c=>c.message.includes('no route or client-profile changes')));
});
test('network callback certificate and expired-session failures have safe fixed advice',()=>{
  for(const [source,expected] of [['ECONNREFUSED','connection'],['EADDRINUSE','callback'],['SELF_SIGNED_CERT','certificate'],['invalid_grant','expired_session']]){
    const r=classifySignInLog(source);assert.ok(r.findings.some(x=>x.id===expected));
  }
});
test('missing logs never claim a successful login or a repaired bug',()=>{
  const r=signInReport({logAvailable:false});assert.ok(r.checks.some(c=>c.name==='Local log'));assert.equal(r.checks.find(c=>c.name==='Latest session evidence').status,'info');
});
