/**
 * All reads and writes of `.session` files. Two write paths, because there are two truths:
 *
 *  - The file is open as a `TextDocument` (the common case — the custom editor is open when we
 *    dispatch): edit line 0 through a `WorkspaceEdit` so the user's undo stack and any unsaved
 *    changes survive (R-221), then save, because an unsaved binding is not a binding.
 *  - The file is not open: rewrite the bytes. Only line 1 is touched; everything from the first line
 *    break onward is copied verbatim, never decoded (R-220).
 *
 * The byte path is compare-and-swap: stat, read, stat again, write, then read back and verify the id
 * that landed is the id we wrote. One retry, then `FILE_CONFLICT` — the file belongs to the user and
 * to git, so the extension loses ties (R-221).
 */

import * as vscode from 'vscode';

import { SessionError } from '../errors';
import { isCanonicalRef } from '../core/sandbox';
import {
  newSessionFileContent,
  parseSessionBytes,
  parseSessionText,
  replaceFirstLineBytes,
  type ParsedSessionFile,
} from '../core/sessionFile';
import type { Logger } from '../log';

export class SessionFileStore {
  constructor(private readonly log: Logger) {}

  /** The open document wins: it is what the user sees, dirty or not. */
  async read(uri: vscode.Uri): Promise<ParsedSessionFile> {
    const open = openDocument(uri);
    if (open) {
      return parseSessionText(open.getText());
    }
    return parseSessionBytes(await this.readBytes(uri));
  }

  async readBytes(uri: vscode.Uri): Promise<Uint8Array> {
    try {
      return await vscode.workspace.fs.readFile(uri);
    } catch (error) {
      throw new SessionError('FILE_UNPARSEABLE', `Could not read ${uri.fsPath}.`, String(error));
    }
  }

  async exists(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Create a new file. An unbound file is genuinely empty — no template, no comment (R-201) — unless its
   * session is to start in a sandbox, which is then all it says (R-651), or exists already (R-312).
   */
  async create(uri: vscode.Uri, options: { sandbox?: string; id?: string } = {}): Promise<void> {
    if (await this.exists(uri)) {
      throw new SessionError('FILE_CONFLICT', `${vscode.workspace.asRelativePath(uri)} already exists.`);
    }
    const { sandbox, id } = options;
    if (id !== undefined && !isCanonicalRef(id)) {
      throw new SessionError('DISPATCH_FAILED', `Refusing to write a non-canonical job id: ${id}`);
    }
    const content = newSessionFileContent(id ?? (sandbox && `${sandbox}/`));
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(content));
    this.log.info(`created ${uri.fsPath}${sandbox ? ` for sandbox ${sandbox}` : ''} (${id ?? 'unbound'})`);
  }

  /**
   * Write the binding. Idempotent: binding a file that already holds this id is a no-op, which is what
   * makes a duplicated dispatch harmless (R-113).
   */
  async bind(uri: vscode.Uri, id: string): Promise<void> {
    if (!isCanonicalRef(id)) {
      // Writing is strict (R-201): only 8 hex characters, after `<sandbox>/` when in one.
      throw new SessionError('DISPATCH_FAILED', `Refusing to write a non-canonical job id: ${id}`);
    }

    const current = await this.read(uri);
    if (current.kind === 'bound' && current.id === id && current.canonical) {
      this.log.debug(`bind ${uri.fsPath} → ${id} (already bound, no write)`);
      return;
    }

    const open = openDocument(uri);
    if (open) {
      await this.bindOpenDocument(open, id);
      return;
    }
    await this.bindClosedFile(uri, id);
  }

  private async bindOpenDocument(document: vscode.TextDocument, id: string): Promise<void> {
    const edit = new vscode.WorkspaceEdit();
    const firstLine = document.lineCount > 0 ? document.lineAt(0) : undefined;
    const range = firstLine
      ? new vscode.Range(firstLine.range.start, firstLine.range.end)
      : new vscode.Range(0, 0, 0, 0);
    // An empty document has no line break to preserve; give it one so the id is a *line*.
    const text = document.getText().length === 0 ? `${id}\n` : id;
    edit.replace(document.uri, range, text);

    if (!(await vscode.workspace.applyEdit(edit))) {
      throw new SessionError(
        'FILE_CONFLICT',
        `Could not write the job id into ${vscode.workspace.asRelativePath(document.uri)}.`,
        'applyEdit returned false',
      );
    }
    if (!(await document.save())) {
      throw new SessionError(
        'FILE_CONFLICT',
        `Wrote the job id into ${vscode.workspace.asRelativePath(document.uri)} but could not save it.`,
        'TextDocument.save returned false',
      );
    }
    this.log.info(`bound ${document.uri.fsPath} → ${id} (open document)`);
  }

  private async bindClosedFile(uri: vscode.Uri, id: string): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const before = await this.statOrUndefined(uri);
      const bytes = before ? await this.readBytes(uri) : new Uint8Array(0);
      const after = await this.statOrUndefined(uri);

      if (!sameStat(before, after)) {
        this.log.warn(`${uri.fsPath} changed while reading it; retrying bind (attempt ${attempt})`);
        continue;
      }

      const next = replaceFirstLineBytes(bytes, id);
      await vscode.workspace.fs.writeFile(uri, next);

      const verify = parseSessionBytes(await this.readBytes(uri));
      if (verify.kind === 'bound' && verify.id === id) {
        this.log.info(`bound ${uri.fsPath} → ${id}`);
        return;
      }
      this.log.warn(`bind verification failed for ${uri.fsPath}; retrying (attempt ${attempt})`);
    }

    throw new SessionError(
      'FILE_CONFLICT',
      `${vscode.workspace.asRelativePath(uri)} is being changed by something else; the job id was not written.`,
      `job ${id}`,
    );
  }

  private async statOrUndefined(uri: vscode.Uri): Promise<vscode.FileStat | undefined> {
    try {
      return await vscode.workspace.fs.stat(uri);
    } catch {
      return undefined;
    }
  }
}

function sameStat(a: vscode.FileStat | undefined, b: vscode.FileStat | undefined): boolean {
  if (!a || !b) {
    return a === b;
  }
  return a.mtime === b.mtime && a.size === b.size;
}

export function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === key && !doc.isClosed);
}
