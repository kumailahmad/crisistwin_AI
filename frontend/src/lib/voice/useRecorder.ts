"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_SECONDS = 90;
/** Loudest level (RMS, 0 to 1) under which a recording is treated as silence. */
const SILENCE_LEVEL = 0.012;
const FORMATS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

export interface Recording {
  blob: Blob;
  url: string;
  seconds: number;
  /** Nothing louder than background noise was picked up. */
  quiet: boolean;
}

export type RecorderError = "permission" | "unsupported";

export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [result, setResult] = useState<Recording | null>(null);
  const [error, setError] = useState<RecorderError | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<() => void>(() => {});
  const resultRef = useRef<Recording | null>(null);
  const mounted = useRef(true);

  const replaceResult = useCallback((next: Recording | null) => {
    if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    resultRef.current = next;
    setResult(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (recorder.current?.state === "recording") recorder.current.stop();
      cleanup.current();
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    };
  }, []);

  const start = useCallback(async () => {
    if (recorder.current?.state === "recording") return;
    setError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("unsupported");
      return;
    }
    setStarting(true);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      setStarting(false);
      setError((e as DOMException)?.name === "NotFoundError" ? "unsupported" : "permission");
      return;
    }
    if (!mounted.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
    const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    const startedAt = performance.now();
    let loudest = 0;

    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let metered = false;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
      if (ctx.state === "running") metered = true;
      loudest = Math.max(loudest, rms);
      setLevel(Math.min(1, rms * 6));
      const elapsed = (performance.now() - startedAt) / 1000;
      setSeconds(Math.floor(elapsed));
      if (elapsed >= MAX_SECONDS && rec.state === "recording") rec.stop();
    }, 100);

    cleanup.current = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => undefined);
      cleanup.current = () => {};
    };

    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      cleanup.current();
      if (!mounted.current) return;
      setRecording(false);
      setLevel(0);
      const blob = new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
      replaceResult({
        blob,
        url: URL.createObjectURL(blob),
        seconds: elapsed,
        quiet: elapsed < 1 || blob.size < 1000 || (metered && loudest < SILENCE_LEVEL),
      });
    };
    recorder.current = rec;
    replaceResult(null);
    setSeconds(0);
    rec.start(1000);
    setStarting(false);
    setRecording(true);
  }, [replaceResult]);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  /** Recording made with the phone's own recorder app, for browsers without MediaRecorder. */
  const useFile = useCallback(
    (file: File) => {
      setError(null);
      replaceResult({ blob: file, url: URL.createObjectURL(file), seconds: 0, quiet: file.size < 1000 });
    },
    [replaceResult]
  );

  const reset = useCallback(() => {
    replaceResult(null);
    setError(null);
    setSeconds(0);
  }, [replaceResult]);

  return { recording, starting, seconds, level, result, error, start, stop, useFile, reset };
}
