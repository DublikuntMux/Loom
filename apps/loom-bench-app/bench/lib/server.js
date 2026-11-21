'use strict';
// Starts (or attaches to) the local data server and resets it between runs.
const {spawn} = require('child_process');
const http = require('http');
const path = require('path');

function request(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path: urlPath, method, headers: {'Content-Type': 'application/json', Connection: 'close'}, agent: false, timeout: 5000}, res => {
      let data = '';
      res.on('data', c => (data += c));
      res.on('end', () => resolve({status: res.statusCode, body: data}));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function healthy(port) {
  try {
    return (await request(port, 'GET', '/health')).status === 200;
  } catch {
    return false;
  }
}

async function ensureServer(port) {
  if (await healthy(port)) return {child: null, attached: true};
  const child = spawn('node', [path.join(__dirname, '../../server/index.js'), '--port', String(port)], {stdio: 'ignore', detached: false});
  for (let i = 0; i < 50; i++) {
    if (await healthy(port)) return {child, attached: false};
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('data server did not start');
}

module.exports = {
  ensureServer,
  healthy,
  setProfile: (port, profile) => request(port, 'POST', '/control/profile', {profile}),
  reset: (port, profile) => request(port, 'POST', '/control/reset', {profile}),
  ack: (port, id) => request(port, 'POST', '/control/ack', {id}),
  state: port => request(port, 'GET', '/control/state').then(r => JSON.parse(r.body)),
};
