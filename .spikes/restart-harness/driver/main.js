// Spike driver: logs terminal/tab snapshots, runs commands dropped into <ws>/cmd.json.
const vscode=require('vscode'),fs=require('fs'),path=require('path');
exports.activate=(ctx)=>{const ws=vscode.workspace.workspaceFolders[0].uri.fsPath;const out=path.join(ws,'driver.log');const t0=Date.now();
const log=(tag,x)=>fs.appendFileSync(out,JSON.stringify({t:Date.now()-t0,tag,...x})+'\n');
const T=(t)=>({name:t.name,pid:t._pid,exit:t.exitStatus,shell:t.state.shell,si:!!t.shellIntegration,opts:Object.fromEntries(Object.entries(t.creationOptions).filter(([k,v])=>v!==undefined).map(([k,v])=>[k,k==='env'?Object.keys(v||{}):v]))});
const snap=async(tag)=>{for(const t of vscode.window.terminals)t._pid=await Promise.race([t.processId,new Promise(r=>setTimeout(()=>r('?'),300))]);
log(tag,{terms:vscode.window.terminals.map(T),active:vscode.window.activeTerminal&&vscode.window.activeTerminal.name,tabs:vscode.window.tabGroups.all.map(g=>g.viewColumn+':'+g.tabs.map(x=>x.label+(x.input instanceof vscode.TabInputTerminal?'[T]':'')).join('|'))});};
log('activate',{ver:vscode.version});snap('t0');[1000,3000,6000,10000].forEach(ms=>setTimeout(()=>snap('t'+ms),ms));
vscode.window.onDidOpenTerminal(t=>log('open',T(t)));vscode.window.onDidCloseTerminal(t=>log('close',T(t)));vscode.window.onDidChangeTerminalState(t=>log('state',{name:t.name,shell:t.state.shell}));
vscode.window.onDidChangeTerminalShellIntegration&&vscode.window.onDidChangeTerminalShellIntegration(e=>log('si',{name:e.terminal.name}));
const cf=path.join(ws,'cmd.json');setInterval(async()=>{if(!fs.existsSync(cf))return;let c;try{c=JSON.parse(fs.readFileSync(cf,'utf8'));}catch{return;}fs.unlinkSync(cf);
for(const s of c){try{if(s.sleep)await new Promise(r=>setTimeout(r,s.sleep));else if(s.snap)await snap(s.snap);else await vscode.commands.executeCommand(s.cmd,...(s.args||[]).map(a=>a&&a.file?vscode.Uri.file(a.file):a));}catch(e){log('err',{m:String(e)});}}log('cmds-done',{});},200);};
