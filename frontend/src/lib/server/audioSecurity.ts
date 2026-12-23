import crypto from "crypto";
import type { AudioMimeType } from "./intelligence";

export class AudioValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioValidationError";
  }
}

export const MAX_VOICE_SECONDS = 90;
/** 90 s of phone audio is well under 1 MB at the bitrate the app records; iPhones may use more. */
export const MAX_VOICE_BYTES = 2_500_000;
const MIN_VOICE_BYTES = 800;

/** Identify the container from its first bytes. The type the browser claims is not trusted. */
export function detectAudioType(buf: Buffer): AudioMimeType | null {
  if (buf.length < 12) return null;
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return "audio/webm";
  const head = buf.toString("latin1", 0, 12);
  if (head.startsWith("OggS")) return "audio/ogg";
  if (head.slice(4, 8) === "ftyp") return "audio/mp4";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WAVE") return "audio/wav";
  if (head.startsWith("ID3") || (buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2)) return "audio/mpeg";
  return null;
}

export function validateVoiceUpload(buf: Buffer): { contentType: AudioMimeType; sha256: string } {
  if (buf.length > MAX_VOICE_BYTES) throw new AudioValidationError("The recording is too long. Please record a shorter message.");
  if (buf.length < MIN_VOICE_BYTES) throw new AudioValidationError("The recording is empty. Please record again.");
  const contentType = detectAudioType(buf);
  if (!contentType) throw new AudioValidationError("This audio format is not supported.");
  return { contentType, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
}
