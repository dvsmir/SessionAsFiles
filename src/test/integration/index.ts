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
  for (const file of fs.readdirSync(here).filter((name) => name.endsWith('.test.js')).sort()) {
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
