/**
 * Presentation invariants (R-300, R-301, R-303, R-306, R-900, R-905). The accessibility rule is only
 * real if something checks it on every state, including states added later: a glyph *and* words, never
 * colour alone, and a badge that fits the two-character API limit.
 *
 * The other half is R-306 — *how loudly* the Explorer speaks. Two regressions are silent in the worst
 * way: a working session that gains colour and starts to look like an alert, and a working session
 * that loses its dot and disappears from the tree altogether. Neither is something a screenshot
 * review catches reliably.
 *
 * Specs: openspec/specs/explorer-badges, openspec/specs/accessibility
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Derived, DerivedState } from '../../core/derive';
import {
  attentionOf,
  badgesFile,
  badgesFolder,
  comparePriority,
  DECORATION_LEVELS,
  effectiveAttention,
  PARKED_TOOLTIP,
  present,
  presentDerived,
  rollup,
  type Signal,
  wantsUser,
} from '../../core/presentation';

const ALL_STATES: DerivedState[] = [
  'needs-input',
  'failed',
  'done',
  'working',
  'idle',
  'awaiting-first',
  'stopped',
  'unknown',
  'dangling',
  'unbound',
];

const derived = (state: DerivedState, parked = false): Derived => ({ state, parked, tier1Evidence: false });

test('every state has an icon and words, so nothing depends on colour (R-900)', () => {
  for (const state of ALL_STATES) {
    const p = present(state);
    assert.ok(p.icon.length > 0, `${state} has no icon`);
    assert.ok(p.label.trim().length > 0, `${state} has no label`);
    assert.ok(!/^#/.test(p.color ?? ''), `${state} hard-codes a colour (R-905)`);
  }
});

test('a badge is at most two characters — a hard API limit', () => {
  for (const state of ALL_STATES) {
    const badge = present(state).badge;
    if (badge !== undefined) {
      assert.ok(badge.length >= 1 && badge.length <= 2, `${state} badge ${JSON.stringify(badge)}`);
    }
  }
});

// The table describes every state; whether the Explorer *shows* it is `badgesFile`'s business, below.
test('only "not started" is undecorated: an unbound file is not a status', () => {
  assert.equal(present('unbound').badge, undefined);
  assert.equal(present('unbound').color, undefined);
  for (const state of ALL_STATES.filter((s) => s !== 'unbound')) {
    assert.ok(present(state).badge, `${state} needs a badge`);
    assert.ok(present(state).color, `${state} needs a colour`);
  }
});

test('the yellow warning belongs to exactly one state (R-305)', () => {
  const yellow = ALL_STATES.filter((state) => present(state).color === 'charts.yellow');
  assert.deepEqual(yellow, ['needs-input'], 'nothing else may claim attention');
});

test('working is weak by construction: a dot, and no colour change (R-306)', () => {
  const working = present('working');
  assert.equal(working.badge, '●', 'the origin idea: a dot in the tree');
  assert.equal(working.color, 'foreground', 'the file name must not change colour while an agent works');
  // The prominent tier is prominent *because* it is coloured; nothing else may borrow those colours.
  const loud = new Set([present('needs-input').color, present('done').color, present('failed').color]);
  for (const state of ALL_STATES.filter((s) => !wantsUser(s))) {
    assert.ok(!loud.has(present(state).color), `${state} must not look like a question or an ending`);
  }
});

test('priorities are a strict total order, most urgent first (R-301)', () => {
  const priorities = ALL_STATES.map((state) => present(state).priority);
  assert.equal(new Set(priorities).size, priorities.length, 'two states share a priority');
  const sorted = [...ALL_STATES].sort(comparePriority);
  assert.deepEqual(sorted, ALL_STATES, 'the table is already listed in aggregation order');
  // What matters for a collapsed folder: a question beats an ending, and an ending beats progress —
  // the prominent tier always wins over the weak one.
  assert.ok(comparePriority('needs-input', 'failed') < 0);
  assert.ok(comparePriority('failed', 'done') < 0);
  assert.ok(comparePriority('done', 'working') < 0, 'a finished session outranks a running one');
  assert.ok(comparePriority('working', 'idle') < 0);
  assert.ok(comparePriority('idle', 'unbound') < 0);
  assert.equal(comparePriority('idle', 'idle'), 0);
});

test('an unrecognised state falls back to neutral rather than throwing (R-713)', () => {
  const fallback = present('surprise' as DerivedState);
  assert.equal(fallback.label, present('unknown').label);
  assert.equal(fallback.badge, '?');
  // A state nobody has classified must not invent a reason to interrupt.
  assert.equal(attentionOf('surprise' as DerivedState), 'none');
});

test('every state says how loudly it wants the user (R-306)', () => {
  for (const state of ALL_STATES) {
    assert.ok(
      ['question', 'finished', 'progress', 'none'].includes(attentionOf(state)),
      `${state} is unclassified`,
    );
  }
  assert.deepEqual(
    ALL_STATES.filter((state) => attentionOf(state) === 'question'),
    ['needs-input'],
    'a question is a question — nothing else may pose as one',
  );
  assert.deepEqual(
    ALL_STATES.filter((state) => attentionOf(state) === 'finished'),
    ['failed', 'done'],
    'ended is ended, well or badly',
  );
  assert.deepEqual(
    ALL_STATES.filter((state) => attentionOf(state) === 'progress'),
    ['working'],
    'only work in progress is progress',
  );
  assert.deepEqual(
    ALL_STATES.filter(wantsUser),
    ['needs-input', 'failed', 'done'],
    'the prominent tier is exactly a question or an ending',
  );
});

test('the default level shows the weak dot plus what wants the user (R-306)', () => {
  const badged = ALL_STATES.filter((state) => badgesFile(state, 'progress'));
  assert.deepEqual(badged, ['needs-input', 'failed', 'done', 'working'], 'the whole default vocabulary');
  assert.equal(badgesFile('working', 'progress'), true, 'you can see that it is running');
  for (const quiet of ['idle', 'awaiting-first', 'stopped', 'unknown', 'dangling', 'unbound'] as DerivedState[]) {
    assert.equal(badgesFile(quiet, 'progress'), false, `${quiet} must stay quiet`);
  }
});

test('level "attention" is the strict variant: no progress indicator at all (R-306)', () => {
  const badged = ALL_STATES.filter((state) => badgesFile(state, 'attention'));
  assert.deepEqual(badged, ['needs-input', 'failed', 'done']);
  assert.equal(badgesFile('working', 'attention'), false, 'progress is not badged here');
});

test('level "all" brings back every glyph the table has (R-306)', () => {
  for (const state of ALL_STATES) {
    assert.equal(badgesFile(state, 'all'), present(state).badge !== undefined, state);
  }
  assert.equal(badgesFile('unbound', 'all'), false, 'a file that never started is not a session');
});

test('the levels nest: each shows everything the quieter one does', () => {
  for (const state of ALL_STATES) {
    if (badgesFile(state, 'attention')) {
      assert.ok(badgesFile(state, 'progress'), `${state} visible at attention but not progress`);
    }
    if (badgesFile(state, 'progress')) {
      assert.ok(badgesFile(state, 'all'), `${state} visible at progress but not all`);
    }
  }
  assert.deepEqual([...DECORATION_LEVELS], ['attention', 'progress', 'all']);
});

test('folders: questions only at "attention", the file rule otherwise (R-301, R-306)', () => {
  for (const state of ALL_STATES) {
    assert.equal(badgesFolder(state, 'attention'), state === 'needs-input', state);
    assert.equal(badgesFolder(state, 'progress'), badgesFile(state, 'progress'), `${state} at level progress`);
    assert.equal(badgesFolder(state, 'all'), badgesFile(state, 'all'), `${state} at level all`);
  }
});

test('the rollup shows the most urgent thing inside a folder (R-301, R-306)', () => {
  const item = (state: DerivedState, seen = false): Signal => ({ state, seen });
  const signalOf = (i: Signal): Signal => i;
  const stateOf = (i: Signal): DerivedState => i.state;

  // The default: a running session shows as a weak dot on its folder; idle contributes nothing.
  const busy = [item('working'), item('idle')];
  const rolledBusy = rollup(busy, signalOf, 'progress');
  assert.equal(rolledBusy?.winner.state, 'working');
  assert.deepEqual(rolledBusy?.visible.map(stateOf), ['working'], 'the tooltip counts what is badged');

  // A finished session outranks a running one: the prominent tier wins the folder.
  assert.equal(rollup([item('working'), item('done')], signalOf, 'progress')?.winner.state, 'done');
  // And a question outranks everything.
  const asking = [item('working'), item('done'), item('idle'), item('needs-input')];
  assert.equal(rollup(asking, signalOf, 'progress')?.winner.state, 'needs-input');
  assert.equal(rollup(asking, signalOf, 'progress')?.visible.length, 3);

  // The strict level keeps the old behaviour: a folder speaks only for a question.
  assert.equal(rollup([item('working'), item('done'), item('idle')], signalOf, 'attention'), undefined);
  const strict = rollup(asking, signalOf, 'attention');
  assert.equal(strict?.winner.state, 'needs-input');
  assert.deepEqual(strict?.visible.map(stateOf), ['needs-input'], 'the tooltip counts questions only');
  assert.equal(rollup([item('failed'), item('done')], signalOf, 'attention'), undefined);

  // At level all everything counts and the worst state wins.
  const everything = rollup(asking, signalOf, 'all');
  assert.equal(everything?.winner.state, 'needs-input');
  assert.equal(everything?.visible.length, 4);
  assert.equal(rollup([item('idle'), item('working')], signalOf, 'all')?.winner.state, 'working');

  assert.equal(rollup([], signalOf, 'all'), undefined, 'an empty folder is not a status');
  assert.equal(rollup([item('unbound')], signalOf, 'all'), undefined, 'nor is a folder of unstarted files');
  assert.equal(rollup([item('idle'), item('stopped')], signalOf, 'progress'), undefined, 'nothing running, nothing asking');

  // R-307: a finished session the user has looked at no longer lights its folder; a running one does.
  assert.equal(rollup([item('done', true), item('idle')], signalOf, 'progress'), undefined, 'read news is not news');
  assert.equal(rollup([item('done', true), item('working')], signalOf, 'progress')?.winner.state, 'working');
  assert.equal(rollup([item('needs-input', true)], signalOf, 'attention'), undefined, 'a looked-at question too');
  assert.equal(rollup([item('done', true)], signalOf, 'all')?.winner.state, 'done', 'the ambient view shows state, not news');
});

test('news that has been read stops being badged; a fact does not (R-307)', () => {
  for (const state of ['needs-input', 'done', 'failed'] as DerivedState[]) {
    assert.equal(badgesFile(state, 'progress', false), true, `${state} unseen is news`);
    assert.equal(badgesFile(state, 'progress', true), false, `${state} seen is read`);
    assert.equal(badgesFile(state, 'attention', true), false, `${state} seen at attention`);
    assert.equal(badgesFile(state, 'all', true), true, `${state} still shows at all`);
    assert.equal(effectiveAttention(state, true), 'none');
    assert.equal(effectiveAttention(state, false), attentionOf(state));
  }
  // Looking at a running session changes nothing: the dot reports a fact.
  assert.equal(badgesFile('working', 'progress', true), true);
  assert.equal(effectiveAttention('working', true), 'progress');
  // Nor does it invent anything for quiet states.
  for (const quiet of ['idle', 'stopped', 'dangling'] as DerivedState[]) {
    assert.equal(badgesFile(quiet, 'progress', true), false);
    assert.equal(badgesFolder(quiet, 'progress', true), false);
  }
});

test('parked keeps the badge and drops the emphasis (R-303, R-136)', () => {
  const working = presentDerived(derived('working', true));
  assert.equal(working.badge, present('working').badge, 'the state is still what it is');
  assert.equal(working.color, 'descriptionForeground', 'but it must not read as an alert');

  // A failure is still a failure whether or not a process is parked… but it is de-emphasised too,
  // because "parked" is the reason there is no process, not a second problem.
  assert.equal(presentDerived(derived('failed', true)).color, 'descriptionForeground');
  assert.equal(presentDerived(derived('failed', false)).color, 'errorForeground');

  // Unbound has no emphasis to lose, and must not gain one.
  assert.equal(presentDerived(derived('unbound', true)).color, undefined);

  // Not parked: untouched.
  for (const state of ALL_STATES) {
    assert.deepEqual(presentDerived(derived(state, false)), present(state), state);
  }
});

test('presentDerived never mutates the shared table', () => {
  presentDerived(derived('needs-input', true));
  assert.equal(present('needs-input').color, 'charts.yellow');
});

test('the parked tooltip explains rather than alarms (R-136)', () => {
  assert.match(PARKED_TOOLTIP, /parked/);
  assert.ok(!/error|dead|crash|fail/i.test(PARKED_TOOLTIP), PARKED_TOOLTIP);
});
