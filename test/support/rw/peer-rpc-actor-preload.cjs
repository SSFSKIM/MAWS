/* global module */
// The sole channel is inherited at launch, not a socket or daemon command.
const process = module.require('node:process');
function listen(channel,observer) {
  let next=1, pending=false;
  async function sample(frame) {
    try {
      if (pending || frame?.id!==next++ || Object.keys(frame).length!==2 ||
          !['ping','read','end'].includes(frame.op)) throw new Error('invalid meter request');
      pending=true;
      const value=await observer[frame.op]();
      pending=false;
      if (frame.op==='end') channel.off('message',sample);
      channel.send({id:frame.id,value});
    } catch {
      channel.off('message',sample);
      if (channel.connected) channel.disconnect();
    }
  }
  channel.on('message',sample);
}
function install(config) {
  if (!process.connected || !process.send) throw new Error('missing parent control');
  listen(process,module.require('./peer-rpc-preload.cjs').start(config));
  process.channel.unref();
}
module.exports={install,listen};
