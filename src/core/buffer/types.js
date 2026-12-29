// @ts-check

/** @typedef {import("../orientation.js").Rotation} Rotation */
/** @typedef {{ blob: Blob, mimeType: string, durationMs: number, targetDurationMs: number, width: number, height: number, hasAudio: boolean, appliedRotation: Rotation }} ReplayClip */
/** appliedRotation: rotação pedida que ficou gravada no arquivo (0 quando o remux falhou e o blob original ficou sem correção). */
/** @typedef {{ kind: "webcodecs" | "mediarecorder", start(): Promise<void>, stop(): Promise<void>, getBufferedMs(): number,
 *   capture(options: { beforeMs: number, afterMs: number, rotation?: Rotation }): Promise<ReplayClip> }} ReplayBuffer */
/** @typedef {{ type: "key" | "delta", timestamp: number, duration: number, data: Uint8Array }} StoredChunk */
/** @typedef {{ codec: "aac" | "opus", numberOfChannels: number, sampleRate: number }} AudioMuxFormat */
/** @typedef {{ chunks: StoredChunk[], decoderConfig: AudioDecoderConfig, format: AudioMuxFormat }} AudioTrack */
/** @typedef {{ beforeSeconds: number, afterSeconds: number, frameRate: number, resolution: import("../settings.js").Resolution, digitalZoom?: (() => number) | null, onRecordFallback?: (() => void) | null, onAudioLost?: (() => void) | null, onRecorderFailure?: (() => void) | null }} BufferOptions */

export {};
