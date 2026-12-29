/* global module */
// Loaded in a private E2E mawsd by peer-rpc-preload.cjs. Give ws in the pinned CJS bundle its own factory,
// whose dial to a peer goes to the shaper's socket. Do not patch the process's http, https, net or tls modules.
const { registerHooks } = module.require('node:module');
const { pathToFileURL } = module.require('node:url');
const net = module.require('node:net');
const tls = module.require('node:tls');

let fixture;
function dial(opts, secure) {
  if (!opts || typeof opts.createConnection !== 'function' || opts.headers?.Upgrade !== 'websocket') return opts;
  if (!opts.path?.startsWith('/machine/peer/')) return opts;
  const {host, socket, peerDial} = fixture;
  peerDial(secure, opts.host, +opts.port, opts.path);
  // Only the physical TCP connect changes. ws still constructs the original
  // request, including its host and authentication. Verify the original TLS peer.
  return {...opts, createConnection:options => secure ?
    tls.connect({...options, path:socket, servername:host}) : net.connect(socket)};
}

function facade(protocol) {
  const original = module.require('node:' + protocol);
  return {...original, request:(opts,...rest) => original.request(dial(opts,protocol === 'https'),...rest)};
}

function install(config) {
  fixture = config;
  const prefix = pathToFileURL(config.bundle + '/').href;
  const local = pathToFileURL(module.filename + '.').href;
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
      const source = 'module.exports = require(' + JSON.stringify(module.filename) + ').facade("' + protocol + '")';
      return {shortCircuit:true,format:'commonjs',source};
    },
  });
}

module.exports = {install,facade};
