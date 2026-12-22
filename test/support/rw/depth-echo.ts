import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Evidence } from './depth';

// No line discipline echo. The challenge is never typed into the terminal;
// painting the key locally cannot produce the line or its colored background.
export function makeEcho(cwd:string, barrier:string, ordinal:number) {
  const key = String.fromCharCode(97+ordinal%26);
  const prefix = randomBytes(5).toString('hex')+':';
  const script = join(cwd,'depth-echo.py');
  writeFileSync(script,`import json,os,time,tty,termios
assert os.path.samefile(os.getcwd(),os.path.dirname(__file__))
old=termios.tcgetattr(0)
start=time.monotonic_ns()
def tick(): return (time.monotonic_ns()-start+999999)//1000000
state={'barrier':${JSON.stringify(barrier)},'marks':[],'reads':0,'repeated':0}
try:
  tty.setraw(0)
  os.write(1,b'\\033[2J\\033[HREADY\\r\\n')
  while True:
    key=os.read(0,1)
    at=tick()
    if key in (b'',b'\\x04'): break
    if state['marks']: state['violation']='duplicate'
    elif key!=b'${key}': state['violation']='echo'
    else:
      admit=tick()
      payload=b'\\033[48;2;15;165;111m${prefix}'+key+b'\\033[0m\\r\\n'
      assert os.write(1,payload)==len(payload)
      state['marks']=[['receive',at],['admit',admit],['effect',tick()]]
    with open('depth-echo.new','w') as f: json.dump(state,f)
    os.replace('depth-echo.new','depth-echo.result')
finally:
  termios.tcsetattr(0,termios.TCSANOW,old)
`,{flag:'wx'});
  return {script,key,line:prefix+key};
}

export function readEcho(cwd:string,barrier:string) {
  const w = JSON.parse(readFileSync(join(cwd,'depth-echo.result'),'utf8')) as Evidence & {barrier:string};
  if (w.barrier !== barrier) throw new Error('wrong echo barrier');
  return w;
}
