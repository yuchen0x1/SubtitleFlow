import type { AppSettings, SessionSnapshot, SessionStatus, VideoMetadata } from '../shared/types';

export interface SessionCaptureHooks {
  startCapture: (session: SessionRecord) => Promise<string>;
  stopCapture: (captureId: string) => Promise<void>;
}

export interface SessionRecord extends SessionSnapshot {
  settings: AppSettings;
  captureId?: string;
}

export class SessionManager {
  private readonly sessions = new Map<number, SessionRecord>();
  private readonly captureStarts = new Map<number, Promise<string>>();
  private readonly stops = new Map<number, Promise<void>>();
  private readonly hooks: SessionCaptureHooks;

  constructor(hooks: SessionCaptureHooks) {
    this.hooks = hooks;
  }

  async start(tabId: number, settings: AppSettings, video?: VideoMetadata): Promise<SessionRecord> {
    const pendingStop = this.stops.get(tabId);
    if (pendingStop) {
      await pendingStop;
      return this.start(tabId, settings, video);
    }
    const existing = this.sessions.get(tabId);
    if (existing && !['STOPPED', 'ERROR'].includes(existing.status)) return existing;
    const session: SessionRecord = {
      sessionId: crypto.randomUUID(),
      tabId,
      status: 'REQUESTING_AUDIO',
      video,
      sourceLanguage: settings.sourceLanguage,
      targetLanguage: settings.targetLanguage,
      displayMode: settings.displayMode,
      overlayVisible: settings.showOverlay,
      subtitleOffsetMs: 0,
      settings,
    };
    this.sessions.set(tabId, session);
    const captureStart = Promise.resolve().then(() => this.hooks.startCapture(session));
    this.captureStarts.set(tabId, captureStart);
    try {
      session.captureId = await captureStart;
      if (session.status === 'REQUESTING_AUDIO') session.status = 'CAPTURING';
      return session;
    } catch (error) {
      if (session.status !== 'STOPPING') {
        session.status = 'ERROR';
        session.error = error instanceof Error ? error.message : '音频采集启动失败';
      }
      throw error;
    } finally {
      if (this.captureStarts.get(tabId) === captureStart) this.captureStarts.delete(tabId);
    }
  }

  async pause(tabId: number): Promise<SessionRecord | undefined> {
    const session = this.sessions.get(tabId);
    if (!session || session.status === 'PAUSED') return session;
    if (session.status === 'CAPTURING' || session.status === 'RECOGNIZING' || session.status === 'TRANSLATING' || session.status === 'DISPLAYING') session.status = 'PAUSED';
    return session;
  }

  async resume(tabId: number): Promise<SessionRecord | undefined> {
    const session = this.sessions.get(tabId);
    if (!session || session.status !== 'PAUSED') return session;
    session.status = 'CAPTURING';
    return session;
  }

  stop(tabId: number): Promise<void> {
    const pendingStop = this.stops.get(tabId);
    if (pendingStop) return pendingStop;

    const session = this.sessions.get(tabId);
    if (!session) return Promise.resolve();
    session.status = 'STOPPING';

    const stopPromise = Promise.resolve().then(async () => {
      let stopped = false;
      try {
        let captureId = session.captureId;
        const captureStart = this.captureStarts.get(tabId);
        if (captureStart) {
          try {
            captureId ??= await captureStart;
            session.captureId ??= captureId;
          } catch {
            // Capture startup failed, so there is no stream to release.
          }
        }
        if (captureId) await this.hooks.stopCapture(captureId);
        stopped = true;
      } finally {
        if (stopped) {
          session.status = 'STOPPED';
          if (this.sessions.get(tabId) === session) this.sessions.delete(tabId);
        } else {
          session.status = 'CAPTURING';
        }
        this.stops.delete(tabId);
      }
    });
    this.stops.set(tabId, stopPromise);
    return stopPromise;
  }

  updateStatus(tabId: number, status: SessionStatus, error?: string): SessionRecord | undefined {
    const session = this.sessions.get(tabId);
    if (!session) return undefined;
    session.status = status;
    session.error = error;
    return session;
  }

  updateVideo(tabId: number, video: VideoMetadata): SessionRecord | undefined {
    const session = this.sessions.get(tabId);
    if (!session) return undefined;
    session.video = video;
    return session;
  }

  get(tabId: number): SessionRecord | undefined {
    return this.sessions.get(tabId);
  }

  all(): SessionRecord[] {
    return [...this.sessions.values()];
  }
}
