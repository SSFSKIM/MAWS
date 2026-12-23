import { expect, test } from 'vitest';
import { delivery, recovery, replacement, viewProof } from './app';

test('an effect needs a matching attempt, admission and launch; a duplicate is visible', () => {
  const events = ['receive', 'admit', 'entered'].map((kind, i) => ({ kind, at: 42.125 + i * 1.75, launch: 'a', barrier: 'one' }));
  expect(delivery(events, 'one', 'entered', 'a')).toMatchObject({ marks: [['receive', 0], ['admit', 2], ['effect', 4]], result: 'entered' });
  expect(delivery(events, 'two', 'entered', 'a').marks).toEqual([]);
  expect(delivery(events.slice(0, 2), 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery([events[0], events[2]], 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery(events, 'one', 'entered', 'b').violation).toBe('wrong-target');
  expect(delivery([...events, ...events], 'one', 'entered', 'a').violation).toBe('duplicate');
});

test('reloaded history is not reconciliation: require the same claim resolved in the successor with no resend', () => {
  const send = {kind:'claim', at:0,launch:'a',barrier:'one',key:'key'};
  const done = {...send,kind:'resolution',at:4};
  expect(recovery([send],[send,done],'one','key',true)).toBe(true);
  expect(recovery([send],[send],'one','key',true)).toBe(false);
  expect(recovery([send],[send,done],'one',null,true)).toBe(false);
  expect(recovery([send],[send,done],'one','wrong',true)).toBe(false);
  expect(recovery([send],[send,done],'one','key',false)).toBe(false);
  expect(recovery([send,done],[send,done],'one','key',true)).toBe(false);
  expect(recovery([send],[send,send,done],'one','key',true)).toBe(false);
});

test('a burst, a replay hit, another cursor or a missing answer without a replacement never prove long recovery', () => {
  const base = {launch:'engine',at:10,barrier:'slot',since:7};
  const miss = {...base,kind:'miss',cursor:81};
  const page = {...base,kind:'page',at:14,index:32799};
  const reader = {seq:81,missing:true,snapshot:true};
  expect(replacement([miss,page],reader,32799)).toBe(true);
  expect(replacement([page],reader,32799)).toBe(false);
  expect(replacement([miss],reader,32799)).toBe(false);
  expect(replacement([miss,page],{...reader,seq:82},32799)).toBe(false);
  expect(replacement([miss,page],{...reader,missing:false},32799)).toBe(false);
  expect(replacement([miss,page],{...reader,snapshot:false},32799)).toBe(false);
  expect(replacement([page,miss],reader,32799)).toBe(false);
  expect(viewProof([page],'slot','engine',32799)).toEqual([['receive',0],['snapshot',7]]);
  expect(viewProof([page],'slot','engine',32768)).toEqual([]);
  expect(viewProof([page],'another','engine',32799)).toEqual([]);
});
