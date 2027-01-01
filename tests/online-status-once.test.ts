import { describe, expect, it } from 'vitest';
import type { BrowserSocketHandlers } from '../src/game/networking/browserWsAdapter';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { encodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';

/**
 * ONLINE-POLISH-1: a refusal is written once on the status line. A late input is
 * counted in diagnostics and never becomes a lasting error.
 */

const ROOM = 'QZXWV7';

/** A controller on a fake socket; the test delivers the server's frames itself. */
function fake() {
  let handlers: BrowserSocketHandlers | null = null;
  const controller = new OnlineMatchController({
    socketFactory: (_url, socketHandlers) => {
      handlers = socketHandlers;
      return { send: () => undefined, close: () => undefined };
    },
  });
  controller.connect({ url: 'ws://fake.test', playerId: 'P1', roomCode: ROOM });
  const socket = (): BrowserSocketHandlers => {
    if (handlers === null) throw new Error('socket not opened');
    return handlers;
  };
  const deliver = (message: WsServerMessage): void => socket().onMessage(encodeWsServerMessage(message));
  socket().onOpen();
  return { controller, deliver, socket };
}

describe('a late input is not a lasting error', () => {
  it('leaves the match status and the detail alone', () => {
    const { controller, deliver } = fake();
    deliver({ version: 1, kind: 'join-result', accepted: true, playerIds: ['P1'] });
    expect(controller.status.state).toBe('joined');
    const before = controller.status;

    deliver({
      version: 1,
      kind: 'error',
      code: 'late-tick',
      message: 'Input target tick has already been consumed',
      targetTick: 3,
    });

    expect(controller.status.state).toBe('joined');
    expect(controller.status.message).toBe(before.message);
    expect(controller.status.detail).toBeUndefined();
  });

  it('keeps a real error visible as the detail', () => {
    const { controller, deliver } = fake();
    deliver({ version: 1, kind: 'join-result', accepted: true, playerIds: ['P1'] });

    deliver({ version: 1, kind: 'error', code: 'seat-in-use', message: 'Seat is in use' });

    expect(controller.status.state).toBe('joined');
    expect(controller.status.detail).toBe('seat-in-use: Seat is in use');
  });
});

describe('a refused join is written once', () => {
  it('names the refusal in the message and not again as the detail', () => {
    const { controller, deliver } = fake();
    deliver({ version: 1, kind: 'error', code: 'room-full', message: 'Every player slot in this room is taken' });

    expect(controller.status.state).toBe('error');
    expect(controller.status.message).toBe('Join denied (room-full): Every player slot in this room is taken');
    expect(controller.status.detail).toBeUndefined();
  });

  it('names a failed connection once', () => {
    const { controller, socket } = fake();
    socket().onError(new Error('boom'));

    expect(controller.status.state).toBe('error');
    expect(controller.status.message.split('boom').length - 1).toBe(1);
    expect(controller.status.detail).toBeUndefined();
  });
});
