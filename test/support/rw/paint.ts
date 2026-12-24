// Self-contained: Playwright serializes this into the observed renderer.
export async function frameProof(el:{
  isConnected:boolean;
  checkVisibility(o:{checkOpacity:boolean;checkVisibilityCSS:boolean}):boolean;
  contains(node:never):boolean;
  getBoundingClientRect():{left:number;top:number;right:number;bottom:number};
  ownerDocument:{
    elementFromPoint(x:number,y:number):unknown;
    defaultView:{innerWidth:number;innerHeight:number;requestAnimationFrame(cb:()=>void):number}|null;
  };
}) {
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  if (!view) return false;
  const frame = () => new Promise<void>(done=>view.requestAnimationFrame(()=>done()));
  const position = () => {
    if (!el.isConnected || !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return null;
    const {left,top,right,bottom} = el.getBoundingClientRect();
    const x = (Math.max(left,0) + Math.min(right,view.innerWidth)) / 2;
    const y = (Math.max(top,0) + Math.min(bottom,view.innerHeight)) / 2;
    const hit = doc.elementFromPoint(x,y);
    if (!hit || (el!==hit && !el.contains(hit as never))) return null;
    return [left,top,right,bottom].join(',');
  };
  await frame();
  const first = position();
  await frame();
  return first !== null && first === position();
}

// Installed as a frame preload before navigation. Nothing identifying leaves
// the renderer; first-frame leakage cannot disappear between Playwright polls.
export function watchContent(marker:string,address:string) {
  const selectors = [...['data-composer','data-request-end'].map(name=>'['+name+'='+JSON.stringify(address)+']'),
    '[data-place="attention"][data-menu='+JSON.stringify('session:'+address)+']'].join(',');
  return `{
    const notify = kind => require('electron').ipcRenderer.send('rw-access',kind);
    const marker = ${JSON.stringify(marker)};
    const controls = ${JSON.stringify(selectors)};
    notify('armed');
    function inspect() {
      if (document.body?.innerText.includes(marker) || document.querySelector(controls)) {
        notify('exposed');
        return;
      }
      requestAnimationFrame(inspect);
    }
    requestAnimationFrame(inspect);
  }`;
}
