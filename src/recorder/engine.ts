import { appendVideoChunk } from '../shared/db';

export interface RecordingResult {
  sessionId: string;
  durationMs: number;
  mimeType: string;
  videoSizeBytes: number;
}

function pickSupportedMimeType(hasAudio: boolean): string {
  const candidates = hasAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm',
      ]
    : [
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4;codecs=avc1',
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];

  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

export class RecordingEngine {
  private readonly sessionId: string;
  private readonly stream: MediaStream;
  private readonly startedAtMs: number;
  private readonly mimeType: string;
  private readonly recorder: MediaRecorder;
  private readonly previewVideo: HTMLVideoElement;
  private readonly onExternalStop?: () => void;

  private chunkIndex = 0;
  private totalBytes = 0;
  private pausedAtMs: number | null = null;
  private accumulatedPausedMs = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private stopped = false;
  private stopPromise: Promise<RecordingResult> | null = null;
  private resolveStop: ((result: RecordingResult) => void) | null = null;

  constructor(options: {
    sessionId: string;
    stream: MediaStream;
    startedAtMs: number;
    onExternalStop?: () => void;
  }) {
    this.sessionId = options.sessionId;
    this.stream = options.stream;
    this.startedAtMs = options.startedAtMs;
    this.onExternalStop = options.onExternalStop;

    const hasAudio = this.stream.getAudioTracks().length > 0;
    this.mimeType = pickSupportedMimeType(hasAudio);

    this.previewVideo = document.createElement('video');
    this.previewVideo.muted = true;
    this.previewVideo.playsInline = true;
    this.previewVideo.srcObject = this.stream;
    void this.previewVideo.play().catch(() => {});

    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond: 3_000_000,
    };
    if (this.mimeType) {
      recorderOptions.mimeType = this.mimeType;
    }

    this.recorder = new MediaRecorder(this.stream, recorderOptions);
    this.recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        const idx = this.chunkIndex++;
        const blob = event.data;
        this.totalBytes += blob.size;
        this.writeChain = this.writeChain
          .then(() => appendVideoChunk(this.sessionId, idx, blob))
          .catch((err) => {
            console.error('[PathMark] Failed to persist video chunk', err);
          });
      }
    };

    this.recorder.onstop = async () => {
      await this.writeChain;
      this.cleanupTracks();
      const durationMs = this.computeDurationMs();
      const result: RecordingResult = {
        sessionId: this.sessionId,
        durationMs,
        mimeType: this.recorder.mimeType || this.mimeType || 'video/webm',
        videoSizeBytes: this.totalBytes,
      };
      this.resolveStop?.(result);
    };

    // Detect external track stop (e.g. user clicked Chrome's "Stop sharing" banner)
    for (const track of this.stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (!this.stopped) {
          this.onExternalStop?.();
        }
      });
    }

    this.recorder.start(1000);
  }

  public getMimeType(): string {
    return this.recorder.mimeType || this.mimeType || 'video/webm';
  }

  public pause(): void {
    if (this.recorder.state === 'recording') {
      this.recorder.pause();
      this.pausedAtMs = Date.now();
    }
  }

  public resume(): void {
    if (this.recorder.state === 'paused') {
      if (this.pausedAtMs !== null) {
        this.accumulatedPausedMs += Math.max(0, Date.now() - this.pausedAtMs);
        this.pausedAtMs = null;
      }
      this.recorder.resume();
    }
  }

  private computeDurationMs(): number {
    const activePauseMs =
      this.pausedAtMs !== null ? Math.max(0, Date.now() - this.pausedAtMs) : 0;
    return Math.max(0, Date.now() - this.startedAtMs - this.accumulatedPausedMs - activePauseMs);
  }

  public captureFrameDataUrl(): string | null {
    const video = this.previewVideo;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }

  public stop(): Promise<RecordingResult> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    this.stopped = true;

    this.stopPromise = new Promise<RecordingResult>((resolve) => {
      this.resolveStop = resolve;
      if (this.recorder.state === 'inactive') {
        void this.writeChain.then(() => {
          this.cleanupTracks();
          resolve({
            sessionId: this.sessionId,
            durationMs: this.computeDurationMs(),
            mimeType: this.getMimeType(),
            videoSizeBytes: this.totalBytes,
          });
        });
      } else {
        this.recorder.stop();
      }
    });

    return this.stopPromise;
  }

  private cleanupTracks(): void {
    for (const track of this.stream.getTracks()) {
      track.stop();
    }
    this.previewVideo.srcObject = null;
  }
}
