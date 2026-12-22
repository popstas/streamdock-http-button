// The "more" menu.
import { describe, expect, it } from 'vitest';
import {
  MORE_ACTION,
  MORE_CTX,
  svg,
  answerFrame,
  answerFrame5,
  pause,
  manager,
  received,
  setupBoard,
  until,
  picturesOf,
  pictures,
  answerPictures,
  emitTo,
  emit,
  managerUrl,
  appear,
  appearAnswers,
  registered
} from './claude-wt-plugin.harness.mjs';

describe('built claude-wt plugin against a fake OpenDeck', () => {
  setupBoard();

  it('re-reads the slots as soon as the menu opens and closes, not on the next 2 s poll', async () => {
    await registered();
    appear(1);
    appear(2);
    appearAnswers();
    emitTo(MORE_ACTION, MORE_CTX, 'willAppear', 1, { managerUrl: managerUrl() });
    await until(() => pictures(2).length && answerPictures(1).length && picturesOf(MORE_CTX).length);

    manager.answers.menu = { ...answerFrame5('m1', 'terminal'), mode: 'menu' };
    manager.answers.slotsOnMore = { version: 'kids', labels: ['child1', 'child2'], known: ['v1', 'kids'] };
    const openedAt = Date.now();
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => pictures(2).at(-1) === svg('child2'));
    const openTook = Date.now() - openedAt;
    expect(openTook).toBeLessThan(300);
    expect(pictures(1).at(-1)).toBe(svg('child1'));

    // A slot of the new row is pressed by its version.
    emit('keyDown', 1);
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'kids', status: 200 }]);

    // The menu closes by itself (a timeout of the manager): the poll of the answers
    // brings it, and the slots follow at once. The manager changes them only when
    // it gives that frame, so the 2 s poll of the slots cannot be the one that wins.
    manager.answers.slotsOnFrame = { version: 'v3', labels: ['a', 'b'] };
    manager.answers.frame = answerFrame('a2', '1a');
    await until(() => answerPictures(1).at(-1) === svg('1a'), 3000);
    const closedAt = Date.now();
    await until(() => pictures(2).at(-1) === svg('b'), 3000);
    const closeTook = Date.now() - closedAt;
    expect(closeTook).toBeLessThan(300);
  }, 20000);

  it('opens the "more" menu from its key and by a long press on a slot, and alerts with an older manager', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    appear(1);
    appearAnswers();
    emitTo(MORE_ACTION, MORE_CTX, 'willAppear', 1, { managerUrl: managerUrl() });
    await until(() => pictures(1).length && answerPictures(1).length && picturesOf(MORE_CTX).length);
    expect(picturesOf(MORE_CTX)[0]).toContain('>...</text>');
    expect(picturesOf(MORE_CTX)[0]).not.toContain('#ffc107');

    // An older manager: 404, an alert on the key, the answer keys stay.
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => received.some((message) => message.event === 'showAlert'));
    expect(received.filter((message) => message.event === 'showAlert')).toEqual([{ event: 'showAlert', context: MORE_CTX }]);
    expect(answerPictures(1)).toEqual([svg('1a')]);

    manager.answers.menu = { ...answerFrame5('m1', 'terminal', 'zed', 'explorer', 'codex', 'pr'), mode: 'menu' };
    ['keyDown', 'keyUp'].forEach((event) => emitTo(MORE_ACTION, MORE_CTX, event, 1));
    await until(() => answerPictures(5).at(-1) === svg('pr'));
    expect(manager.answers.mores).toEqual(['']);
    await until(() => picturesOf(MORE_CTX).at(-1).includes('#ffc107'));

    // Held past the threshold: the menu for the session of slot 1, the window is not raised.
    emit('keyDown', 1);
    await until(() => manager.answers.mores.length === 2, 3000);
    emit('keyUp', 1);
    expect(manager.answers.mores[1]).toBe('?slot=1&v=v1');
    await pause(300);
    expect(manager.presses).toEqual([]);

    // A short press still raises it.
    emit('keyDown', 1);
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v1', status: 200 }]);
    expect(manager.answers.mores).toHaveLength(2);
  }, 20000);
});
