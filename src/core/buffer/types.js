// @ts-check

/** @typedef {{ blob: Blob, mimeType: string, durationMs: number, targetDurationMs: number, width: number, height: number, hasAudio: boolean }} ReplayClip */
/** @typedef {{ kind: "webcodecs" | "mediarecorder", start(): Promise<void>, stop(): Promise<void>, getBufferedMs(): number,
 *   capture(options: { beforeMs: number, afterMs: number }): Promise<ReplayClip> }} ReplayBuffer */
/** @typedef {{ beforeSeconds: number, afterSeconds: number, frameRate: number, resolution: "480p" | "720p" | "1080p" }} BufferOptions */

export {};
