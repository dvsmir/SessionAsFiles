/*
 * SessionAsFiles spike harness — settles S-2 (does VS Code restore an extension-created
 * EDITOR-AREA terminal across a window reload?) and S-3 (does '\x1a' reach a process
 * through Windows conpty via Terminal.sendText?).
 *
 * Everything is logged by APPENDING to observations.log so that evidence survives the
 * extension-host restart that a window reload causes. An in-process test cannot straddle
 * a reload; a file can.
 *
 * The scenario runner is driven by runner.json on disk (also reload-proof):
 *   { "scenario": "s2" | "s3" | "idle", "variant": "version" | "sleep" | "attach", "step": <int> }
 */

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const LOG = path.join(DIR, 'observations.log');
const RUNNER = path.join(DIR, 'runner.json');
const ATTACH_TARGET = path.join(DIR, 'attach-target.txt');
const DONE = path.join(DIR, 'DONE.txt');

const CLAUDE = 'C:\\Users\\Dmitriy.Smirnov\\.local\\bin\\claude.exe';
const PWSH = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';

// ---------------------------------------------------------------- log plumbing

function append(obj) {
	try {
		fs.appendFileSync(LOG, JSON.stringify(obj) + '\n', 'utf8');
	} catch (e) {
		try { fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), tag: 'LOG_FAILURE', error: String(e) }) + '\n', 'utf8'); } catch (_) { /* give up */ }
	}
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function readRunner() {
	try { return JSON.parse(fs.readFileSync(RUNNER, 'utf8')); }
	catch (e) { return { scenario: 'idle', variant: null, step: 0, readError: String(e) }; }
}

function writeRunner(r) {
	try { fs.writeFileSync(RUNNER, JSON.stringify(r, null, 2), 'utf8'); }
	catch (e) { append({ ts: new Date().toISOString(), tag: 'RUNNER_WRITE_FAILURE', error: String(e) }); }
}

// ---------------------------------------------------------------- snapshotting

function safeCreationOptions(co) {
	if (!co) return null;
	const out = { __ownKeys: [] };
	try { out.__ownKeys = Object.keys(co); } catch (_) { /* ignore */ }
	const keys = ['name', 'shellPath', 'shellArgs', 'cwd', 'strictEnv', 'hideFromUser', 'isTransient', 'message', 'location', 'pty', 'env', 'iconPath', 'color', 'shellIntegrationNonce'];
	for (const k of keys) {
		let v;
		try { v = co[k]; } catch (_) { continue; }
		if (v === undefined) continue;
		try {
			if (k === 'cwd' && v && typeof v === 'object' && v.fsPath) v = { uri: v.toString(), fsPath: v.fsPath };
			else if (k === 'iconPath') v = (v && v.id) ? { themeIcon: v.id } : String(v);
			else if (k === 'color') v = (v && v.id) ? { themeColor: v.id } : String(v);
			else if (k === 'pty') v = '<ExtensionTerminalOptions.pty present>';
			else v = JSON.parse(JSON.stringify(v));
			out[k] = v;
		} catch (e) {
			out[k] = '<unserializable: ' + String(e) + '>';
		}
	}
	return out;
}

async function processIdOf(term) {
	try {
		return await Promise.race([
			Promise.resolve(term.processId).then(v => (v === undefined ? null : v)),
			sleep(1500).then(() => 'TIMEOUT_1500ms')
		]);
	} catch (e) { return '<error: ' + String(e) + '>'; }
}

async function snapshot(tag, extra) {
	const runner = readRunner();
	const cfg = vscode.workspace.getConfiguration('terminal.integrated');
	let insp = null;
	try { insp = cfg.inspect('enablePersistentSessions'); } catch (_) { /* ignore */ }

	const terminals = [];
	for (const t of vscode.window.terminals) {
		terminals.push({
			name: t.name,
			processId: await processIdOf(t),
			exitStatus: t.exitStatus === undefined ? undefined : { code: t.exitStatus.code, reason: t.exitStatus.reason },
			state: t.state ? { isInteractedWith: t.state.isInteractedWith, shell: t.state.shell } : null,
			isActive: vscode.window.activeTerminal === t,
			creationOptions: safeCreationOptions(t.creationOptions)
		});
	}

	const tabs = [];
	try {
		for (const g of vscode.window.tabGroups.all) {
			for (const t of g.tabs) {
				const input = t.input;
				let ctor = 'undefined';
				try { ctor = input === undefined ? 'undefined' : (input === null ? 'null' : (input.constructor ? input.constructor.name : typeof input)); } catch (_) { /* ignore */ }
				let isTerm = false;
				try { isTerm = input instanceof vscode.TabInputTerminal; } catch (_) { /* ignore */ }
				tabs.push({
					viewColumn: g.viewColumn,
					groupIsActive: g.isActive,
					label: t.label,
					isActive: t.isActive,
					inputCtor: ctor,
					isTabInputTerminal: isTerm,
					inputOwnKeys: input && typeof input === 'object' ? Object.keys(input) : []
				});
			}
		}
	} catch (e) {
		tabs.push({ error: String(e) });
	}

	const snap = Object.assign({
		ts: new Date().toISOString(),
		tag: tag,
		extHostPid: process.pid,
		vscodeVersion: vscode.version,
		appName: vscode.env.appName,
		remoteName: vscode.env.remoteName || null,
		workspace: (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath),
		runner: { scenario: runner.scenario, variant: runner.variant, step: runner.step },
		enablePersistentSessions: insp ? {
			effective: cfg.get('enablePersistentSessions'),
			defaultValue: insp.defaultValue,
			globalValue: insp.globalValue,
			workspaceValue: insp.workspaceValue,
			workspaceFolderValue: insp.workspaceFolderValue
		} : '<inspect failed>',
		terminalCount: vscode.window.terminals.length,
		terminals: terminals,
		tabCount: tabs.length,
		tabs: tabs
	}, extra || {});

	append(snap);
	return snap;
}

// ---------------------------------------------------------------- terminal creation

// Exactly the shape the real extension will use.
function createEditorTerminal(shellPath, shellArgs, name) {
	const opts = {
		location: { viewColumn: vscode.ViewColumn.Active },
		shellPath: shellPath,
		shellArgs: shellArgs,
		name: name || 'spike-term'
	};
	append({ ts: new Date().toISOString(), tag: 'createTerminal:request', options: JSON.parse(JSON.stringify(opts)) });
	const term = vscode.window.createTerminal(opts);
	term.show(false);
	return term;
}

function readAttachTarget() {
	try { return fs.readFileSync(ATTACH_TARGET, 'utf8').trim(); }
	catch (e) { return null; }
}

// ---------------------------------------------------------------- scenarios

async function runS2(runner) {
	const variant = runner.variant || 'version';
	let shellPath = CLAUDE, shellArgs = ['--version'], name = 'spike-term';

	if (variant === 'sleep') {
		shellPath = PWSH;
		shellArgs = ['-NoProfile', '-NoLogo', '-Command', 'Start-Sleep 600'];
		name = 'spike-term-sleep';
	} else if (variant === 'attach') {
		const id = readAttachTarget();
		if (!id) {
			append({ ts: new Date().toISOString(), tag: 's2:ABORT', reason: 'attach-target.txt missing or empty' });
			fs.writeFileSync(DONE, 'aborted: no attach target\n', 'utf8');
			return;
		}
		shellArgs = ['attach', id];
		name = 'spike-term-attach';
		append({ ts: new Date().toISOString(), tag: 's2:attachTarget', id: id });
	}

	if (runner.step === 0) {
		await snapshot('s2:' + variant + ':pre-create');
		createEditorTerminal(shellPath, shellArgs, name);
		await sleep(1500);
		await snapshot('s2:' + variant + ':t+1.5s-after-create');
		await sleep(5000);
		await snapshot('s2:' + variant + ':t+6.5s-after-create-BEFORE-RELOAD');
		writeRunner({ scenario: 's2', variant: variant, step: 1, ctrlzAfterReload: !!runner.ctrlzAfterReload });
		append({ ts: new Date().toISOString(), tag: 's2:' + variant + ':issuing-reloadWindow' });
		await sleep(500);
		await vscode.commands.executeCommand('workbench.action.reloadWindow');
		return;
	}

	if (runner.step === 1) {
		await snapshot('s2:' + variant + ':POST-RELOAD-t+0');
		await sleep(3000);
		await snapshot('s2:' + variant + ':POST-RELOAD-t+3s');
		await sleep(7000);
		await snapshot('s2:' + variant + ':POST-RELOAD-t+10s');

		// Is the RESTORED Terminal object a usable handle? Write Ctrl+Z to it: if the attach
		// client reacts, the adopted handle really is wired to the surviving pty.
		if (runner.ctrlzAfterReload) {
			const restored = vscode.window.terminals.filter(t => t.name === name)[0];
			if (!restored) {
				append({ ts: new Date().toISOString(), tag: 's2z:NO-RESTORED-TERMINAL-FOUND', lookingFor: name });
			} else {
				append({ ts: new Date().toISOString(), tag: 's2z:sendText-x1a-to-RESTORED-terminal', name: restored.name, processId: await processIdOf(restored) });
				restored.sendText('\x1a', false);
				await sleep(2000);
				await snapshot('s2z:t+2s-AFTER-CTRLZ-ON-RESTORED', {
					targetStillInWindowTerminals: vscode.window.terminals.indexOf(restored) !== -1,
					targetExitStatus: restored.exitStatus === undefined ? 'undefined (still running)' : { code: restored.exitStatus.code, reason: restored.exitStatus.reason }
				});
				await sleep(6000);
				await snapshot('s2z:t+8s-AFTER-CTRLZ-ON-RESTORED', {
					targetStillInWindowTerminals: vscode.window.terminals.indexOf(restored) !== -1,
					targetExitStatus: restored.exitStatus === undefined ? 'undefined (still running)' : { code: restored.exitStatus.code, reason: restored.exitStatus.reason }
				});
			}
		}

		writeRunner({ scenario: 's2', variant: variant, step: 2 });
		try { fs.writeFileSync(DONE, 's2:' + variant + ' complete at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	await snapshot('s2:' + variant + ':idle-step' + runner.step);
}

async function runS3(runner) {
	if (runner.step !== 0) { await snapshot('s3:idle-step' + runner.step); return; }

	const id = readAttachTarget();
	if (!id) {
		append({ ts: new Date().toISOString(), tag: 's3:ABORT', reason: 'attach-target.txt missing or empty' });
		try { fs.writeFileSync(DONE, 'aborted: no attach target\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	await snapshot('s3:pre-create', { attachTarget: id });
	const term = createEditorTerminal(CLAUDE, ['attach', id], 'spike-term-attach');
	await sleep(3000);
	await snapshot('s3:t+3s-after-attach');
	await sleep(9000);
	await snapshot('s3:t+12s-after-attach-BEFORE-CTRLZ');

	append({ ts: new Date().toISOString(), tag: 's3:sendText-x1a', addNewLine: false });
	term.sendText('\x1a', false);

	await sleep(2000);
	await snapshot('s3:t+2s-AFTER-CTRLZ', {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
	});
	await sleep(8000);
	await snapshot('s3:t+10s-AFTER-CTRLZ', {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
	});

	writeRunner({ scenario: 's3', variant: runner.variant || null, step: 1 });
	try { fs.writeFileSync(DONE, 's3 complete at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
}

// Control for S-3: write benign, non-submitting text instead of '\x1a'. If the client is still
// alive afterwards, the S-3 exit is attributable to the control character and not to "any write
// kills an attach client".
async function runS3Control(runner) {
	if (runner.step !== 0) { await snapshot('s3ctl:idle-step' + runner.step); return; }

	const id = readAttachTarget();
	if (!id) {
		append({ ts: new Date().toISOString(), tag: 's3ctl:ABORT', reason: 'attach-target.txt missing or empty' });
		try { fs.writeFileSync(DONE, 'aborted: no attach target\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	await snapshot('s3ctl:pre-create', { attachTarget: id });
	const term = createEditorTerminal(CLAUDE, ['attach', id], 'spike-term-attach');
	await sleep(3000);
	await snapshot('s3ctl:t+3s-after-attach');
	await sleep(9000);
	await snapshot('s3ctl:t+12s-after-attach-BEFORE-BENIGN-WRITE');

	append({ ts: new Date().toISOString(), tag: 's3ctl:sendText-benign', text: 'spikecontrol', addNewLine: false });
	term.sendText('spikecontrol', false); // no newline => nothing is submitted => zero tokens

	await sleep(2000);
	await snapshot('s3ctl:t+2s-AFTER-BENIGN-WRITE', {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
	});
	await sleep(8000);
	await snapshot('s3ctl:t+10s-AFTER-BENIGN-WRITE', {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
	});

	writeRunner({ scenario: 's3ctl', variant: runner.variant || null, step: 1 });
	try { fs.writeFileSync(DONE, 's3ctl complete at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
}

// R-134 also covers "reopen", which is a different code path from "reload": the window is
// really closed (pty host may go away) and the workbench later restores the editor layout.
// step 0 attaches then GRACEFULLY closes the window; the operator relaunches; step 1 records
// what came back.
async function runS2Reopen(runner) {
	const id = readAttachTarget();
	if (!id) {
		append({ ts: new Date().toISOString(), tag: 's2reopen:ABORT', reason: 'attach-target.txt missing or empty' });
		try { fs.writeFileSync(DONE, 'aborted: no attach target\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	if (runner.step === 0) {
		await snapshot('s2reopen:pre-create', { attachTarget: id });
		createEditorTerminal(CLAUDE, ['attach', id], 'spike-term-attach');
		await sleep(6000);
		await snapshot('s2reopen:BEFORE-GRACEFUL-CLOSE');
		writeRunner({ scenario: 's2reopen', variant: runner.variant || null, step: 1 });
		append({ ts: new Date().toISOString(), tag: 's2reopen:issuing-closeWindow' });
		try { fs.writeFileSync(DONE, 's2reopen step 0 complete (window closing) at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
		await sleep(500);
		await vscode.commands.executeCommand('workbench.action.closeWindow');
		return;
	}

	if (runner.step === 1) {
		await snapshot('s2reopen:POST-REOPEN-t+0');
		await sleep(3000);
		await snapshot('s2reopen:POST-REOPEN-t+3s');
		await sleep(7000);
		await snapshot('s2reopen:POST-REOPEN-t+10s');
		writeRunner({ scenario: 's2reopen', variant: runner.variant || null, step: 2 });
		try { fs.writeFileSync(DONE, 's2reopen step 1 complete at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	await snapshot('s2reopen:idle-step' + runner.step);
}

// S-3 confound control. `claude attach` STEALS a session: a second attach evicts the first
// client, which also exits 0 — so "the client exited" alone does not prove '\x1a' was delivered.
// These two scenarios run the client under attach-wrapper.cmd, which keeps stdout on the conpty
// (TUI intact) but redirects stderr to a file, so the eviction message can be looked for.
//
//   s3wrap  — ONE client, then Ctrl+Z. Expect: client exits, stderr has NO eviction message.
//   s3evict — ONE client, then a SECOND attach terminal. Expect: first client exits, stderr
//             DOES carry the eviction message. This is the positive control that gives the
//             eviction signature on this machine.
const WRAPPER = path.join(DIR, 'attach-wrapper.cmd');

async function runS3Wrapped(runner) {
	const evict = runner.scenario === 's3evict';
	const tag = evict ? 's3evict' : 's3wrap';
	if (runner.step !== 0) { await snapshot(tag + ':idle-step' + runner.step); return; }

	const id = readAttachTarget();
	if (!id) {
		append({ ts: new Date().toISOString(), tag: tag + ':ABORT', reason: 'attach-target.txt missing or empty' });
		try { fs.writeFileSync(DONE, 'aborted: no attach target\n', 'utf8'); } catch (_) { /* ignore */ }
		return;
	}

	const errLog = path.join(DIR, tag + '-stderr.log');
	try { fs.unlinkSync(errLog); } catch (_) { /* fresh run */ }

	await snapshot(tag + ':pre-create', { attachTarget: id, stderrLog: errLog });
	const term = createEditorTerminal(WRAPPER, [id, errLog], 'spike-term-attach');
	await sleep(3000);
	await snapshot(tag + ':t+3s-after-attach');
	await sleep(9000);
	await snapshot(tag + ':t+12s-after-attach');

	if (evict) {
		append({ ts: new Date().toISOString(), tag: tag + ':creating-SECOND-attach-terminal-to-force-eviction' });
		createEditorTerminal(CLAUDE, ['attach', id], 'spike-term-attach-2');
	} else {
		append({ ts: new Date().toISOString(), tag: tag + ':sendText-x1a', addNewLine: false });
		term.sendText('\x1a', false);
	}

	const label = evict ? ':AFTER-SECOND-ATTACH' : ':AFTER-CTRLZ';
	await sleep(2000);
	await snapshot(tag + ':t+2s' + label, {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
	});
	await sleep(8000);
	let stderrTail = null;
	try { stderrTail = fs.readFileSync(errLog, 'utf8'); } catch (e) { stderrTail = '<unreadable: ' + String(e) + '>'; }
	await snapshot(tag + ':t+10s' + label, {
		targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
		targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason },
		stderrLogContents: stderrTail
	});

	writeRunner({ scenario: runner.scenario, variant: runner.variant || null, step: 1 });
	try { fs.writeFileSync(DONE, tag + ' complete at ' + new Date().toISOString() + '\n', 'utf8'); } catch (_) { /* ignore */ }
}

// ---------------------------------------------------------------- activation

async function activate(context) {
	append({ ts: new Date().toISOString(), tag: 'ACTIVATE', extHostPid: process.pid, vscodeVersion: vscode.version });

	context.subscriptions.push(
		vscode.window.onDidOpenTerminal(t => append({ ts: new Date().toISOString(), tag: 'event:onDidOpenTerminal', name: t.name, creationOptions: safeCreationOptions(t.creationOptions) })),
		vscode.window.onDidCloseTerminal(t => append({
			ts: new Date().toISOString(), tag: 'event:onDidCloseTerminal', name: t.name,
			exitStatus: t.exitStatus === undefined ? undefined : { code: t.exitStatus.code, reason: t.exitStatus.reason }
		}))
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('spike.createTerminal', async () => {
			createEditorTerminal(CLAUDE, ['--version'], 'spike-term');
			await sleep(1500);
			await snapshot('cmd:createTerminal:t+1.5s');
		}),
		vscode.commands.registerCommand('spike.createAttachTerminal', async () => {
			const id = readAttachTarget();
			if (!id) { vscode.window.showErrorMessage('spike: attach-target.txt missing/empty'); append({ ts: new Date().toISOString(), tag: 'cmd:createAttachTerminal:ABORT' }); return; }
			createEditorTerminal(CLAUDE, ['attach', id], 'spike-term-attach');
			await sleep(3000);
			await snapshot('cmd:createAttachTerminal:t+3s', { attachTarget: id });
		}),
		vscode.commands.registerCommand('spike.sendCtrlZ', async () => {
			const term = vscode.window.terminals[0];
			if (!term) { append({ ts: new Date().toISOString(), tag: 'cmd:sendCtrlZ:ABORT', reason: 'no terminals' }); return; }
			append({ ts: new Date().toISOString(), tag: 'cmd:sendCtrlZ:sending', target: term.name });
			term.sendText('\x1a', false);
			await sleep(2000);
			await snapshot('cmd:sendCtrlZ:t+2s', {
				targetName: term.name,
				targetStillInWindowTerminals: vscode.window.terminals.indexOf(term) !== -1,
				targetExitStatus: term.exitStatus === undefined ? 'undefined (still running)' : { code: term.exitStatus.code, reason: term.exitStatus.reason }
			});
		}),
		vscode.commands.registerCommand('spike.dump', async () => { await snapshot('cmd:dump'); }),
		vscode.commands.registerCommand('spike.reload', async () => {
			await snapshot('cmd:reload:before');
			await vscode.commands.executeCommand('workbench.action.reloadWindow');
		})
	);

	const runner = readRunner();
	append({ ts: new Date().toISOString(), tag: 'runner:loaded', runner: runner });

	try {
		if (runner.scenario === 's2') await runS2(runner);
		else if (runner.scenario === 's3') await runS3(runner);
		else if (runner.scenario === 's3ctl') await runS3Control(runner);
		else if (runner.scenario === 's3wrap' || runner.scenario === 's3evict') await runS3Wrapped(runner);
		else if (runner.scenario === 's2reopen') await runS2Reopen(runner);
		else await snapshot('idle:activation-snapshot');
	} catch (e) {
		append({ ts: new Date().toISOString(), tag: 'SCENARIO_ERROR', scenario: runner.scenario, error: String(e), stack: e && e.stack ? String(e.stack) : null });
	}
}

function deactivate() {
	append({ ts: new Date().toISOString(), tag: 'DEACTIVATE', extHostPid: process.pid });
}

module.exports = { activate, deactivate };
