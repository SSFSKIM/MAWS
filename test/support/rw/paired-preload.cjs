// Loaded in an unpackaged E2E main only. Give ws in the pinned CJS bundle its
// own factory. Do not patch the process's http, https, net or tls modules.
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');
const net = require('node:net');
const tls = require('node:tls');

let fixture;
function dial(opts, secure) {
  if (!opts || typeof opts.createConnection !== 'function' || opts.headers?.Upgrade !== 'websocket') return opts;
  const {host, ref, address, port, direct, socket} = fixture;
  const relay = secure && opts.host === host && +opts.port === 443 && opts.path === '/api/machines/' + ref + '/socket';
  if (!secure && +opts.port === port && opts.path === '/' && fixture.alternates?.includes(opts.host))
    throw new Error('alternate paired dial');
  const endpoint = !secure && opts.host === address && +opts.port === port && opts.path === '/';
  if (!relay && !endpoint) return opts;
  if (endpoint !== direct) throw new Error('unselected paired route');
  // Only the physical TCP connect changes. ws still constructs the original
  // request, including its host and authentication. Verify the original TLS peer.
  return {...opts, createConnection:options => relay ?
    tls.connect({...options, path:socket, servername:host}) : net.connect(socket)};
}

function facade(protocol) {
  const original = require('node:' + protocol);
  return {...original, request:(opts,...rest) => original.request(dial(opts,protocol === 'https'),...rest)};
}

function install(config) {
  fixture = config;
  const prefix = pathToFileURL(config.bundle + '/').href;
  const local = pathToFileURL(__filename + '.').href;
  return registerHooks({
    resolve(name, context, next) {
      if (/^(node:)?https?$/.test(name) && context.parentURL?.startsWith(prefix)) {
        return {url:local + name.replace('node:','') + '.cjs', shortCircuit:true};
      }
      return next(name, context);
    },
    load(url, context, next) {
      if (!url.startsWith(local)) return next(url,context);
      const protocol = url.endsWith('https.cjs') ? 'https' : 'http';
      const source = 'module.exports = require(' + JSON.stringify(__filename) + ').facade("' + protocol + '")';
      return {shortCircuit:true,format:'commonjs',source};
    },
  });
}

module.exports = {install,facade,dial};
