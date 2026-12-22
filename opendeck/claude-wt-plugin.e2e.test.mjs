// Polls, redraws and presses of the built plugin. The files are split so that
// vitest runs their real-time waits side by side.
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  PLUGIN_DIR,
  svg,
  BLANK,
  answerFrame,
  answerFrame5,
  pause,
  manager,
  wss,
  child,
  received,
  setupBoard,
  until,
  pictures,
  answerPictures,
  emit,
  emitAnswer,
  pushAnswer,
  appear,
  appearAnswers,
  registered
} from './claude-wt-plugin.harness.mjs';

describe('built claude-wt plugin against a fake OpenDeck', () => {
  setupBoard();

  it('polls once for all keys, redraws what changed, presses by version and exits with OpenDeck', async () => {
    expect(await registered()).toEqual({ event: 'registerPlugin', uuid: PLUGIN_DIR });

    [1, 2, 3].forEach(appear);
    await until(() => pictures(3).length);
    expect(pictures(1)).toEqual([svg('a')]);
    expect(pictures(2)).toEqual([svg('b')]);
    expect(pictures(3)[0]).not.toContain('<text'); // above count: blank
    expect(manager.statuses).toEqual([200]);

    await until(() => manager.statuses.length === 2);
    expect(manager.statuses).toEqual([200, 304]);

    Object.assign(manager, { version: 'v2', labels: ['a', 'B'], known: ['v1', 'v2'] });
    await until(() => pictures(2).length === 2);
    expect(pictures(2)[1]).toBe(svg('B'));
    expect(pictures(1)).toHaveLength(1);

    emit('keyDown', 2);
    emit('keyUp', 2);
    emit('keyUp', 3);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 2, version: 'v2', status: 200 }]);

    // v2 is forgotten. The new order appears together with the 409, so a
    // regular poll cannot get ahead of the press.
    Object.assign(manager, { known: [], afterConflict: { version: 'v5', labels: ['x', 'y'], known: ['v5'] } });
    emit('keyUp', 1);
    await until(() => pictures(1).length === 2);
    expect(manager.presses.at(-1)).toEqual({ slot: 1, version: 'v2', status: 409 });
    expect(pictures(1)[1]).toBe(svg('x'));
    emit('keyUp', 1);
    await until(() => manager.presses.length === 3);
    expect(manager.presses.at(-1)).toEqual({ slot: 1, version: 'v5', status: 200 });
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);

    [1, 2, 3].forEach((slot) => emit('willDisappear', slot));
    await pause(300);
    const polls = manager.statuses.length;
    await pause(2500);
    expect(manager.statuses).toHaveLength(polls);

    const exited = once(child, 'exit');
    wss.clients.forEach((client) => client.terminate());
    expect((await exited)[0]).toBe(0);
  }, 20000);

  it('serves slots and answers together, and shows the next question from the press itself', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    [1, 2].forEach(appear);
    appearAnswers();
    await until(() => pictures(2).length && answerPictures(5).length);
    expect([1, 2].map(pictures)).toEqual([[svg('a')], [svg('b')]]);
    expect([1, 2, 3, 4].map(answerPictures)).toEqual([[svg('1a')], [svg('1b')], [BLANK], [BLANK]]);
    // Not in the frame of this older manager: blank too.
    expect(answerPictures(5)).toHaveLength(1);
    expect(answerPictures(5)[0]).not.toContain('<text');
    expect(manager.answers.gets).toBe(1);

    // From the press on, polls of the answers hang: only its answer can bring the question.
    manager.answers.next = { frame: answerFrame('a2', '2a', '2b', '2c'), hang: true };
    pushAnswer(4); // blank
    pushAnswer(5); // blank, not in the frame
    pushAnswer(2);
    pushAnswer(1); // the first press is not answered yet
    await until(() => answerPictures(3).length === 2);
    expect([1, 2, 3, 4].map((key) => answerPictures(key).at(-1))).toEqual([svg('2a'), svg('2b'), svg('2c'), BLANK]);
    expect(manager.answers.presses).toEqual([{ key: 2, version: 'a1', status: 200 }]);

    // The next press goes with the new version, the slots still work.
    manager.answers.next = { frame: answerFrame5('a3', '3a', '3b', '3c', '3d', '3e') };
    pushAnswer(3);
    await until(() => answerPictures(5).at(-1) === svg('3e'));
    expect(manager.answers.presses.at(-1)).toEqual({ key: 3, version: 'a2', status: 200 });
    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v1', status: 200 }]);

    // A manager that knows key 5 takes its press.
    manager.answers.next = { frame: answerFrame('a4', 'Enter') };
    pushAnswer(5);
    await until(() => answerPictures(1).at(-1) === svg('Enter'));
    expect(manager.answers.presses.at(-1)).toEqual({ key: 5, version: 'a3', status: 200 });
    expect(answerPictures(5).at(-1)).not.toContain('<text');
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('sends a held answer key with hold=1 while it is held, and nothing on its release', async () => {
    manager.answers.frame = answerFrame('a1', '1a', '1b');
    await registered();
    appearAnswers();
    await until(() => answerPictures(1).length);

    manager.answers.next = { frame: answerFrame('a2', '2a', '2b') };
    emitAnswer('keyDown', 1);
    await until(() => manager.answers.presses.length, 3000);
    expect(manager.answers.presses).toEqual([{ key: 1, version: 'a1', status: 200, hold: '1' }]);
    await until(() => answerPictures(1).at(-1) === svg('2a'));
    emitAnswer('keyUp', 1);
    await pause(300);
    expect(manager.answers.presses).toHaveLength(1);

    // A short press goes on keyUp, without the flag.
    pushAnswer(2);
    await until(() => manager.answers.presses.length === 2);
    expect(manager.answers.presses[1]).toEqual({ key: 2, version: 'a2', status: 200 });
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);
});
