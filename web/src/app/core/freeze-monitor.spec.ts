import { describe, expect, it } from 'vitest';
import { causeOf } from './freeze-monitor';

describe('what set a freeze off', () => {
  const at = 10_000;
  it('puts what just happened on the page first', () => {
    expect(causeOf(at, { returned: at - 1000, live: at - 500 })).toBe('returning');
    expect(causeOf(at, { live: at - 2500, input: at - 100 })).toBe('live');
    expect(causeOf(at, { save: at - 800 })).toBe('save');
    expect(causeOf(at, { input: at - 300 })).toBe('input');
  });
  it('forgets things that happened a while ago', () => {
    expect(causeOf(at, { returned: at - 5000, live: at - 4000, input: at - 1500 })).toBe('drawing');
  });
  it("otherwise goes by what the browser says ran longest", () => {
    expect(causeOf(at, {}, { type: 'event-listener', name: 'BUTTON.onclick' })).toBe('input');
    expect(causeOf(at, {}, { type: 'event-listener', name: 'WebSocket.onmessage' })).toBe('loading');
    expect(causeOf(at, {}, { type: 'resolve-promise', name: 'Response.json.then' })).toBe('loading');
    expect(causeOf(at, {}, { type: 'user-callback', name: 'FrameRequestCallback' })).toBe('drawing');
    expect(causeOf(at, {}, { type: 'user-callback', name: 'TimerHandler:setInterval' })).toBe('timer');
    expect(causeOf(at, {})).toBe('drawing');
  });
});
