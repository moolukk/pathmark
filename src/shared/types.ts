export type CaptureMode = 'tab' | 'display';

export type RecordingStatus = 'idle' | 'recording' | 'paused' | 'stopping';

export interface ActiveRecordingState {
  status: RecordingStatus;
  sessionId: string | null;
  mode: CaptureMode | null;
  tabId: number | null;
  windowId: number | null;
  studioTabId: number | null;
  startedAtMs: number | null;
  pausedAtMs: number | null;
  accumulatedPausedMs: number;
  annotationCount: number;
  startUrl: string | null;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio: number;
}

export interface DomContextSummary {
  selector: string;
  tag: string;
  text: string;
  role?: string;
}

export interface SessionRecord {
  id: string;
  startedAtMs: number;
  endedAtMs: number | null;
  durationMs: number;
  mode: CaptureMode;
  startUrl: string;
  startTitle: string;
  mimeType: string;
  videoSizeBytes: number;
  status: 'recording' | 'completed';
}

export interface AnnotationRecord {
  id: string;
  sessionId: string;
  index: number;
  createdAtMs: number;
  elapsedMs: number;
  timestampLabel: string;
  url: string;
  pageTitle: string;
  note: string;
  box: BoundingBox;
  extraBoxes?: BoundingBox[];
  blurBoxes?: BoundingBox[];
  domContext?: DomContextSummary;
  screenshotBlob: Blob;
  screenshotFilename: string;
}

export interface AnnotationDraftPayload {
  elapsedMs: number;
  url: string;
  pageTitle: string;
  note: string;
  box: BoundingBox;
  extraBoxes?: BoundingBox[];
  blurBoxes?: BoundingBox[];
  domContext?: DomContextSummary;
  screenshotDataUrl: string;
}

export type ExtensionMessage =
  | { type: 'PING_CONTENT' }
  | { type: 'GET_RECORDING_STATE' }
  | { type: 'GET_CONTENT_CONTEXT' }
  | { type: 'START_TAB_RECORDING'; tabId: number; windowId: number; url: string; title: string; includeMic?: boolean }
  | { type: 'START_DISPLAY_RECORDING_FROM_STUDIO'; sessionId: string; startedAtMs: number; url: string; title: string; studioTabId?: number }
  | { type: 'OPEN_DISPLAY_STUDIO'; grantMic?: boolean }
  | { type: 'PAUSE_RECORDING' }
  | { type: 'RESUME_RECORDING' }
  | { type: 'STOP_RECORDING' }
  | { type: 'DISCARD_RECORDING' }
  | { type: 'OFFSCREEN_START_CAPTURE'; sessionId: string; streamId: string; startedAtMs: number; includeMic?: boolean }
  | { type: 'OFFSCREEN_PAUSE_CAPTURE' }
  | { type: 'OFFSCREEN_RESUME_CAPTURE' }
  | { type: 'OFFSCREEN_STOP_CAPTURE' }
  | { type: 'OFFSCREEN_DISCARD_CAPTURE' }
  | { type: 'OFFSCREEN_RECORDING_READY'; sessionId: string }
  | { type: 'OFFSCREEN_CAPTURE_ERROR'; sessionId: string; error: string }
  | { type: 'STUDIO_PAUSE_CAPTURE' }
  | { type: 'STUDIO_RESUME_CAPTURE' }
  | { type: 'STUDIO_STOP_CAPTURE' }
  | { type: 'STUDIO_DISCARD_CAPTURE' }
  | { type: 'RECORDING_FINISHED'; sessionId: string; durationMs: number; mimeType: string; videoSizeBytes: number }
  | { type: 'CAPTURE_VISIBLE_TAB' }
  | { type: 'CAPTURE_STREAM_FRAME' }
  | { type: 'SAVE_ANNOTATION'; payload: AnnotationDraftPayload }
  | { type: 'TOGGLE_ANNOTATION_OVERLAY' }
  | { type: 'STATE_UPDATED'; state: ActiveRecordingState };

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };
