'use strict';

const http = require('node:http');
const https = require('node:https');
const { StringDecoder } = require('node:string_decoder');

// Node's native proxyEnv support preserves a user's existing HTTP(S)_PROXY
// routing without introducing another proxy implementation or changing globals.
const agents = {
  'http:': new http.Agent({ keepAlive: true, proxyEnv: process.env }),
  'https:': new https.Agent({ keepAlive: true, proxyEnv: process.env }),
};
const proxyAgents = new Map();

function agentFor(protocol, proxy) {
  if (!proxy) return agents[protocol];
  const key = `${protocol}|${proxy}`;
  if (!proxyAgents.has(key)) {
    const proxyEnv = { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost,::1' };
    proxyAgents.set(key, protocol === 'https:'
      ? new https.Agent({ keepAlive: true, proxyEnv })
      : new http.Agent({ keepAlive: true, proxyEnv }));
  }
  return proxyAgents.get(key);
}

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const req = client.request(target, { method: options.method || 'POST', headers: options.headers,
      agent: agentFor(target.protocol, options.proxy), signal: options.signal }, response => {
      // Node does not follow redirects: credentials never migrate to another origin.
      resolve(response);
    });
    req.setTimeout(options.timeoutMs || 180000, () => req.destroy(new Error('Upstream connection timed out.')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function readLimited(stream, limit = 16 * 1024 * 1024) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) { stream.destroy(); throw new Error('Response exceeds the bridge size limit.'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function* parseSSE(stream) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let lines = [];
  let eventBytes = 0;
  const consume = line => {
    if (!line) {
      const event = lines.join('\n');
      lines = [];
      eventBytes = 0;
      return event;
    }
    if (line.startsWith('data:')) lines.push(line.slice(5).replace(/^ /, ''));
    return null;
  };
  for await (const chunk of stream) {
    buffer += decoder.write(chunk);
    eventBytes += chunk.length;
    if (eventBytes > 16 * 1024 * 1024) throw new Error('SSE event exceeds the bridge size limit.');
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).replace(/\r$/, '');
      buffer = buffer.slice(i + 1);
      const event = consume(line);
      if (event && event !== '[DONE]') yield JSON.parse(event);
    }
  }
  buffer += decoder.end();
  if (buffer) consume(buffer.replace(/\r$/, ''));
  const tail = consume('');
  if (tail && tail !== '[DONE]') yield JSON.parse(tail);
}

module.exports = { request, readLimited, parseSSE };
