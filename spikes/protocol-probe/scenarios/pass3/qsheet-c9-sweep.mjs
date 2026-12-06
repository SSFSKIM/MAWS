// Question sheet C9's probe: what its sweep (qsheet-c9.mjs, `sweep`) finds left running at a cell's end, a pure function
// of `ps -axo pid=,ppid=,command=` rows: this process's descendants and any command naming the cell's root. A `<defunct>` row has exited (a zombie its parent has not yet reaped, which no signal removes): not left.
export function leftover(rows,self,root){
 const mine=new Set([self]);
 for(let grew=true;grew;){grew=false;for(const x of rows)if(!mine.has(x.pid)&&mine.has(x.ppid)){mine.add(x.pid);grew=true;}}
 return rows.filter(x=>x.pid!==self&&x.cmd!=='<defunct>'&&!/^ps /.test(x.cmd)&&(mine.has(x.pid)||x.cmd.includes(root)));
}
