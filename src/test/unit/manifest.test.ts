/**
 * The parts of package.json that code or a specification relies on by name: the colour of a question
 * (R-306, R-905), the styles of the signs (R-300) and the icon of session files (R-308).
 *
 * Specs: openspec/specs/explorer-badges, openspec/specs/accessibility
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

import { DECORATION_LEVELS, DECORATION_STYLES, present } from '../../core/presentation';

const root = path.resolve(__dirname, '../../..');
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');

type Manifest = {
  contributes: {
    colors: { id: string; defaults: Record<string, string> }[];
    languages: { extensions: string[]; icon: { light: string; dark: string } }[];
    configuration: { properties: Record<string, { enum?: string[]; default?: unknown }> };
  };
};
const { contributes } = JSON.parse(read('package.json')) as Manifest;

test('the colour of a question exists for every kind of theme (R-306, R-905)', () => {
  const color = contributes.colors.find(({ id }) => id === present('needs-input').color);
  assert.deepEqual(Object.keys(color?.defaults ?? {}).sort(), ['dark', 'highContrast', 'highContrastLight', 'light']);
});

test('the settings offer what the code knows (R-300, R-306)', () => {
  const { properties } = contributes.configuration;
  assert.deepEqual(properties['sessionFiles.decorations.style']?.enum, [...DECORATION_STYLES]);
  assert.equal(properties['sessionFiles.decorations.style']?.default, 'dots');
  assert.deepEqual([...(properties['sessionFiles.decorations.level']?.enum ?? [])].sort(), [...DECORATION_LEVELS].sort());
});

test('session files have an icon, and it is there (R-308)', () => {
  const language = contributes.languages.find(({ extensions }) => extensions.includes('.session'));
  assert.ok(language);
  for (const icon of [language.icon.light, language.icon.dark]) {
    assert.match(read(icon), /^<svg /);
  }
});

test('every text of the manifest is translated', () => {
  const texts = JSON.parse(read('package.nls.json')) as Record<string, string>;
  const used = [...read('package.json').matchAll(/"%([^%"]+)%"/g)].map((found) => found[1] ?? '');
  assert.deepEqual(used.filter((key) => texts[key] === undefined), []);
});
