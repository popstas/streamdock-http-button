// A manager that holds requests, and one poll failing next to the other.
import { describe, expect, it } from 'vitest';
import {
  svg,
  answerFrame,
  pause,
  manager,
  received,
  setupBoard,
  until,
  pictures,
  answerPictures,
  emit,
  pushAnswer,
  appear,
  appearAnswers,
  registered
} from './claude-wt-plugin.harness.mjs';

describe('built claude-wt plugin against a fake OpenDeck', () => {
  setupBoard();

  it('with a manager that holds the request, a new frame is drawn at once, not on the next 2 s poll', async () => {
    await registered();
    manager.answers.long = true;
    appearAnswers();
    await until(() => answerPictures(1).length);
    await until(() => manager.answers.held.length === 1);
    const gets = manager.answers.gets;

    const frame = answerFrame('a2', 'x');
    const body = JSON.stringify(frame);
    manager.answers.frame = frame;
    const since = Date.now();
    for (const res of manager.answers.held.splice(0)) {
      res.writeHead(200, { etag: '"a2"', 'content-type': 'application/json', 'x-answers-wait': '10000' }).end(body);
    }
    await until(() => answerPictures(1).length === 2);
    expect(answerPictures(1)[1]).toBe(svg('x'));
    expect(Date.now() - since).toBeLessThan(500);

    // The next request is held again: no spinning.
    await until(() => manager.answers.held.length === 1);
    await pause(500);
    expect(manager.answers.gets).toBe(gets + 1);

    // A press while a request is held: the POST does not wait for it, the next keys come from its answer.
    manager.answers.next = { frame: answerFrame('a3', 'y') };
    const pressedAt = Date.now();
    pushAnswer(1);
    await until(() => manager.answers.presses.length);
    expect(manager.answers.presses).toEqual([{ key: 1, version: 'a2', status: 200 }]);
    await until(() => answerPictures(1).length === 3);
    expect(answerPictures(1)[2]).toBe(svg('y'));
    expect(Date.now() - pressedAt).toBeLessThan(500);
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('with a manager that holds the slots request, new slots are drawn at once and a press goes by their version', async () => {
    await registered();
    manager.slotsLong = true;
    appear(1);
    await until(() => pictures(1).length);
    await until(() => manager.slotsHeld.length === 1);
    const gets = manager.slotsGets;

    Object.assign(manager, { version: 'v2', labels: ['A'], known: ['v2'] });
    const slots = [{ slot: 1, svg: svg('A') }];
    const since = Date.now();
    for (const res of manager.slotsHeld.splice(0)) {
      res.writeHead(200, { etag: '"v2"', 'content-type': 'application/json', 'x-slots-wait': '10000' })
        .end(JSON.stringify({ version: 'v2', count: 1, slots }));
    }
    await until(() => pictures(1).length === 2);
    expect(pictures(1)[1]).toBe(svg('A'));
    expect(Date.now() - since).toBeLessThan(500);

    // The next request is held again: no spinning.
    await until(() => manager.slotsHeld.length === 1);
    await pause(500);
    expect(manager.slotsGets).toBe(gets + 1);

    emit('keyUp', 1);
    await until(() => manager.presses.length);
    expect(manager.presses).toEqual([{ slot: 1, version: 'v2', status: 200 }]);
    expect(received.some((message) => message.event === 'showAlert')).toBe(false);
  }, 20000);

  it('keeps one poll working while the other one fails', async () => {
    manager.answers.down = 500;
    await registered();
    appear(1);
    appearAnswers();
    await until(() => pictures(1).length);
    Object.assign(manager, { version: 'v2', labels: ['A'] });
    await until(() => pictures(1).length === 2);
    expect(pictures(1)[1]).toBe(svg('A'));
    expect(answerPictures(1)).toEqual([]);

    manager.slotsDown = 500;
    Object.assign(manager.answers, { frame: answerFrame('a1', '1a', '1b'), down: 0 });
    await until(() => answerPictures(1).length);
    expect(answerPictures(1)).toEqual([svg('1a')]);
    manager.answers.frame = answerFrame('a2', '2a', '2b');
    await until(() => answerPictures(1).length === 2);
    expect(pictures(1)).toHaveLength(2);
  }, 20000);
});
