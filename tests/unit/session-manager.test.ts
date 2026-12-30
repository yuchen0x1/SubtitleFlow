import { describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../../apps/extension/src/background/session-manager';
import { defaultSettings } from '../../apps/extension/src/shared/settings';

describe('SessionManager', () => {
  it('prevents duplicate starts and releases a session on stop', async () => {
    const startCapture = vi.fn(async () => 'stream-1');
    const stopCapture = vi.fn(async () => undefined);
    const manager = new SessionManager({ startCapture, stopCapture });

    const first = await manager.start(7, defaultSettings, { title: 'Demo', site: 'example.com', url: 'https://example.com', hasVideo: true, hasNativeSubtitles: false, tabId: 7 });
    const second = await manager.start(7, defaultSettings, first.video);

    expect(first.sessionId).toBe(second.sessionId);
    expect(startCapture).toHaveBeenCalledTimes(1);
    expect(manager.get(7)?.status).toBe('CAPTURING');

    await manager.stop(7);
    expect(stopCapture).toHaveBeenCalledWith('stream-1');
    expect(manager.get(7)).toBeUndefined();
  });

  it('stops a capture that finishes starting after stop was requested', async () => {
    let finishCaptureStart!: (captureId: string) => void;
    const startCapture = vi.fn(() => new Promise<string>((resolve) => {
      finishCaptureStart = resolve;
    }));
    const stopCapture = vi.fn(async () => undefined);
    const manager = new SessionManager({ startCapture, stopCapture });

    const startPromise = manager.start(9, defaultSettings);
    await Promise.resolve();
    const stopPromise = manager.stop(9);

    expect(manager.get(9)?.status).toBe('STOPPING');
    finishCaptureStart('late-stream');

    const startedSession = await startPromise;
    await expect(stopPromise).resolves.toBeUndefined();
    expect(startedSession).toMatchObject({ captureId: 'late-stream', status: 'STOPPED' });
    expect(stopCapture).toHaveBeenCalledExactlyOnceWith('late-stream');
    expect(manager.get(9)).toBeUndefined();
  });

  it('starts a new capture only after an in-flight stop has released the old one', async () => {
    let finishCaptureStart!: (captureId: string) => void;
    let finishCaptureStop!: () => void;
    const startCapture = vi.fn()
      .mockImplementationOnce(() => new Promise<string>((resolve) => { finishCaptureStart = resolve; }))
      .mockResolvedValueOnce('new-stream');
    const stopCapture = vi.fn(() => new Promise<void>((resolve) => { finishCaptureStop = resolve; }));
    const manager = new SessionManager({ startCapture, stopCapture });

    const starting = manager.start(11, defaultSettings);
    await Promise.resolve();
    const stopping = manager.stop(11);
    finishCaptureStart('old-stream');
    await starting;
    await Promise.resolve();
    const restarting = manager.start(11, defaultSettings);

    expect(startCapture).toHaveBeenCalledTimes(1);
    finishCaptureStop();
    await stopping;
    const replacement = await restarting;
    expect(startCapture).toHaveBeenCalledTimes(2);
    expect(replacement.captureId).toBe('new-stream');
    expect(manager.get(11)?.sessionId).toBe(replacement.sessionId);
  });
});
