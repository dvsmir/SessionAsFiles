/**
 * The extension-host entry point (`--extensionTestsPath`). Runs every compiled `*.test.js` beside this
 * file under Mocha's TDD interface.
 */

import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';

export async function run(): Promise<void> {
  const mocha = new Mocha({
    ui: 'tdd',
    color: true,
    // The R-130 gate dispatches a real job and waits on a real daemon; the default 2 s is meaningless
    // here. Individual tests still set their own budgets.
    timeout: 240_000,
    slow: 10_000,
  });

  const here = __dirname;
  const [only, except] = [process.env.SESSION_FILES_IT_ONLY, process.env.SESSION_FILES_IT_EXCEPT];
  const selected = (name: string): boolean =>
    name.endsWith('.test.js') && (!only || name.startsWith(only)) && (!except || !name.startsWith(except));
  for (const file of fs.readdirSync(here).filter(selected).sort()) {
    mocha.addFile(path.join(here, file));
  }

  await new Promise<void>((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) {
        reject(new Error(`${failures} integration test(s) failed`));
      } else {
        resolve();
      }
    });
  });
}
