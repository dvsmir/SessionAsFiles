// S-12 harness: attach two sessions, end the window (kill | quit | reload), start it again, print what
// comes back. See ../S-12.md. Zero token cost: the sessions are --exec shell jobs, removed at the end.
//
//   npm run bundle && node .spikes/restart-harness/run.js "%CD%" kill
//
// SETTLE=<ms>  wait before ending the window. A hard kill needs ~66000: VS Code writes its state to
//              disk once a minute, and a window killed earlier has nothing to restore.
// EXTRA=<json> extra user settings for the scratch profile.
const {spawn,spawnSync,execFileSync}=require('child_process'),fs=require('fs'),path=require('path');
const [repo,mode,tag='x']=process.argv.slice(2);const code=path.join(repo,'.vscode-test',fs.readdirSync(path.join(repo,'.vscode-test')).filter(d=>/^vscode-win32.*-archive-/.test(d)).sort().at(-1),'Code.exe');
fs.mkdirSync(path.join(repo,'.sandbox','it'),{recursive:true});
const ws=fs.mkdtempSync(path.join(repo,'.sandbox','it',`restart-${tag}-`));const ud=path.join(require('os').tmpdir(),`ud-${path.basename(ws)}`);
fs.mkdirSync(path.join(ud,'User'),{recursive:true});fs.writeFileSync(path.join(ud,'User','settings.json'),JSON.stringify({'terminal.integrated.confirmOnKill':'never','sessionFiles.logLevel':'debug','sessionFiles.gitExclude':'never','window.confirmBeforeClose':'never','workbench.startupEditor':'none','telemetry.telemetryLevel':'off','update.mode':'none',...(process.env.EXTRA?JSON.parse(process.env.EXTRA):{})}));
const env={};for(const k of Object.keys(process.env))if(!/^(ELECTRON_|VSCODE_)/.test(k))env[k]=process.env[k];
// Only processes whose command line names this run's own user-data-dir.
const killRun=()=>spawnSync('powershell',['-NoProfile','-Command',`Get-CimInstance Win32_Process -Filter "Name='Code.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(ud)}*' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F }`],{encoding:'utf8'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const cl=(...a)=>spawnSync('claude',a,{cwd:ws,encoding:'utf8',windowsHide:true});
const launch=()=>spawn(code,[ws,`--user-data-dir=${ud}`,`--extensions-dir=${path.join(ud,'ext')}`,`--extensionDevelopmentPath=${repo}`,`--extensionDevelopmentPath=${path.join(__dirname,'driver')}`,'--disable-workspace-trust','--skip-welcome','--skip-release-notes','--disable-gpu','--new-window'],{env,stdio:'ignore'});
const dl=path.join(ws,'driver.log');const until=async(re,ms)=>{const e=Date.now()+ms;while(Date.now()<e){if(fs.existsSync(dl)&&re.test(fs.readFileSync(dl,'utf8')))return true;await sleep(200);}console.log('TIMEOUT',re);return false;};
const send=c=>{fs.writeFileSync(path.join(ws,'cmd.tmp'),JSON.stringify(c));fs.renameSync(path.join(ws,'cmd.tmp'),path.join(ws,'cmd.json'));};
const names=['Alpha','Beta'];const ids=[];let p;
(async()=>{try{
 for(const n of names){const r=cl('--bg','--name',n,'--exec','i=0; while [ $i -lt 300 ]; do echo tick; sleep 1; i=$((i+1)); done');const id=(/backgrounded · ([0-9a-f]+)/.exec(r.stdout)||[])[1];if(!id)throw new Error(r.stdout+r.stderr);ids.push(id);fs.writeFileSync(path.join(ws,n+'.session'),id+'\n');}
 p=launch();await until(/"activate"/,40000);
 send([{sleep:1500},{cmd:'sessionFiles.open',args:[{file:path.join(ws,'Alpha.session')}]},{sleep:2500},{cmd:'workbench.action.newGroupRight'},{cmd:'sessionFiles.open',args:[{file:path.join(ws,'Beta.session')}]},{sleep:2500},{snap:'BEFORE'}]);
 await until(/cmds-done/,30000);await sleep(+process.env.SETTLE||1500);
 fs.appendFileSync(dl,JSON.stringify({tag:'=== '+mode})+'\n');
 if(mode==='kill'){killRun();await sleep(2000);}
 else if(mode==='quit'){send([{cmd:'workbench.action.quit'}]);await new Promise(r=>{p.on('exit',r);setTimeout(r,15000);});await sleep(1000);}
 else send([{cmd:'workbench.action.reloadWindow'}]);
 if(mode!=='reload')p=launch();
 await until(/===[\s\S]*"t10000"/,45000);
 console.log(fs.readFileSync(dl,'utf8').split('\n').filter(l=>/BEFORE|===/.test(l)||l).join('\n'));
}catch(e){console.log('ERR',e);}finally{
 killRun();
 const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
 for(const f of walk(path.join(ud,'logs')).sort()){const b=path.basename(f);const L=fs.readFileSync(f,'utf8').split(/\r?\n/);if(/Session Files/.test(b))console.log('--- ext '+f.split(path.sep).slice(-4).join('/')+'\n'+L.filter(l=>/adopt|attach|terminal|restor|closed|surviv/i.test(l)).join('\n'));if(/^(ptyhost|terminal)\.log/.test(b))console.log('--- '+b+'\n'+L.filter(l=>/fail|reviv|could not/i.test(l)).map(l=>l.slice(0,240)).join('\n'));}
 for(const id of ids){cl('stop',id);cl('rm',id);}await sleep(1000);try{fs.rmSync(ws,{recursive:true,force:true,maxRetries:3});fs.rmSync(ud,{recursive:true,force:true,maxRetries:3});}catch(e){console.log('cleanup',e.message);}
}})();
