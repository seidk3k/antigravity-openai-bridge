'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const http=require('node:http');const {once}=require('node:events');const {spawn}=require('node:child_process');const path=require('node:path');
test('ambient proxies never receive loopback provider or private relay credentials',async t=>{
  let proxyCalls=0;let localCalls=0;
  const proxy=http.createServer((req,res)=>{proxyCalls++;req.resume();res.end('proxy should not see loopback');});
  const target=http.createServer((req,res)=>{localCalls++;assert.equal(req.url,'/private-capability/v1/models');assert.equal(req.headers.authorization,'Bearer fixture-key');req.resume();res.end('local');});
  proxy.listen(0,'127.0.0.1');target.listen(0,'127.0.0.1');await Promise.all([once(proxy,'listening'),once(target,'listening')]);
  t.after(()=>{proxy.closeAllConnections();target.closeAllConnections();proxy.close();target.close();});
  const module=path.resolve('src/core/transport.cjs');
  const code=`const{request,readLimited}=require(process.argv[1]);request(process.argv[2],{method:'GET',headers:{authorization:'Bearer fixture-key'}}).then(readLimited).then(b=>{console.log(b.toString());process.exit(0)}).catch(()=>process.exit(1));`;
  const env={...process.env};for(const k of Object.keys(env))if(/^(?:http_proxy|https_proxy|no_proxy)$/i.test(k))delete env[k];
  env.HTTP_PROXY=env.HTTPS_PROXY=`http://127.0.0.1:${proxy.address().port}`;env.NO_PROXY='';env.NODE_USE_ENV_PROXY='1';
  const child=spawn(process.execPath,['-e',code,module,`http://127.0.0.1:${target.address().port}/private-capability/v1/models`],{env,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',b=>output+=b);const[exit]=await once(child,'close');
  assert.equal(exit,0);assert.match(output,/local/);assert.equal(localCalls,1);assert.equal(proxyCalls,0);
});
