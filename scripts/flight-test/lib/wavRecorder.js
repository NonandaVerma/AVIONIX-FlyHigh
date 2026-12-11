/**
 * Test-only Web Audio PCM WAV + Opus WebM recorder and muxer for Playwright runs.
 *
 * Intercepts `AudioNode.prototype.connect(..., ctx.destination)` via `addInitScript`
 * BEFORE page modules execute, tapping the exact mixed audio stream reaching
 * `ctx.destination` into BOTH:
 *   1. A lossless 48 kHz 16-bit mono PCM `.wav` file (for RMS/waveform telemetry)
 *   2. A live Chrome-encoded `audio/webm;codecs=opus` track (for stream-copy muxing
 *      into the continuous `.webm` flight video via Playwright's bundled `ffmpeg`)
 */
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

function makeWavHeader(dataBytes, sampleRate, channels = 1, bitsPerSample = 16) {
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

export function findPlaywrightFfmpeg() {
  const localApp = process.env.LOCALAPPDATA;
  if (!localApp) return null;
  const cacheDir = join(localApp, 'ms-playwright');
  if (!existsSync(cacheDir)) return null;
  const dirs = readdirSync(cacheDir)
    .filter((d) => d.startsWith('ffmpeg-'))
    .sort()
    .reverse();
  for (const d of dirs) {
    const exe = join(cacheDir, d, process.platform === 'win32' ? 'ffmpeg-win64.exe' : 'ffmpeg-linux');
    if (existsSync(exe)) return exe;
  }
  return null;
}

export function muxWebmWithAudio({ videoPath, audioWebmPath, outputPath, offsetSec = 0 }) {
  const ffmpegExe = findPlaywrightFfmpeg();
  if (!ffmpegExe) {
    return { muxed: false, reason: 'Playwright ffmpeg binary not found' };
  }
  if (!existsSync(videoPath) || !existsSync(audioWebmPath)) {
    return { muxed: false, reason: 'Missing video or audio input file' };
  }
  const tmpOut = resolve(dirname(outputPath), `__muxed_${Date.now()}.webm`);
  const args = [
    '-y',
    '-i', videoPath,
    ...(offsetSec > 0.02 ? ['-itsoffset', offsetSec.toFixed(3)] : []),
    '-i', audioWebmPath,
    '-c', 'copy',
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-shortest',
    tmpOut,
  ];
  try {
    execFileSync(ffmpegExe, args, { encoding: 'utf8', stdio: 'pipe' });
    renameSync(tmpOut, outputPath);
    let streamSummary = '';
    try {
      execFileSync(ffmpegExe, ['-i', outputPath], { encoding: 'utf8', stdio: 'pipe' });
    } catch (probeErr) {
      streamSummary = (probeErr.stderr || '').toString();
    }
    const hasVideo = /Stream #0:0.*Video:\s*vp[89]/i.test(streamSummary);
    const hasAudio = /Stream #0:1.*Audio:\s*opus/i.test(streamSummary);
    return {
      muxed: hasVideo && hasAudio,
      hasVideo,
      hasAudio,
      offsetSec: +offsetSec.toFixed(3),
      ffmpegExe,
    };
  } catch (err) {
    try { rmSync(tmpOut, { force: true }); } catch {}
    return { muxed: false, reason: err?.stderr?.toString() || err?.message || String(err) };
  }
}

export async function attachWavRecorder(context, page, wavPath, opusWebmPath = null) {
  mkdirSync(dirname(wavPath), { recursive: true });
  const fd = openSync(wavPath, 'w');
  let sampleRate = 48000;
  writeSync(fd, makeWavHeader(0, sampleRate), 0, 44, 0);

  let opusFd = null;
  let opusBytes = 0;
  if (opusWebmPath) {
    mkdirSync(dirname(opusWebmPath), { recursive: true });
    opusFd = openSync(opusWebmPath, 'w');
  }

  const pageInitWall = Date.now();
  let firstAudioWall = null;
  let dataBytes = 0;
  let totalSamples = 0;
  let globalSumSq = 0;
  let globalMaxAbs = 0;
  let globalNonZero = 0;
  let activePhase = 'INIT';
  const phaseStats = new Map();

  function getPhaseBucket(phase) {
    if (!phaseStats.has(phase)) {
      phaseStats.set(phase, { samples: 0, nonZero: 0, sumSq: 0, maxAbs: 0 });
    }
    return phaseStats.get(phase);
  }

  let closed = false;

  await page.exposeFunction('__agyMarkAudioStart', () => {
    if (firstAudioWall === null) firstAudioWall = Date.now();
  });

  await page.exposeFunction('__agyPushOpusChunk', (b64) => {
    if (closed || opusFd === null || !b64) return;
    const chunk = Buffer.from(b64, 'base64');
    if (chunk.length > 0) {
      writeSync(opusFd, chunk, 0, chunk.length, opusBytes);
      opusBytes += chunk.length;
    }
  });

  await page.exposeFunction('__agyPushAudioPcm', (sr, floats) => {
    if (closed || !Array.isArray(floats) || floats.length === 0) return;
    if (sr && Number.isFinite(sr)) sampleRate = sr;

    const pcmBuf = Buffer.allocUnsafe(floats.length * 2);
    const bucket = getPhaseBucket(activePhase);

    for (let i = 0; i < floats.length; i++) {
      const f = floats[i];
      const clamped = f > 1 ? 1 : f < -1 ? -1 : f;
      const i16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      pcmBuf.writeInt16LE(i16, i * 2);

      const af = Math.abs(f);
      totalSamples++;
      globalSumSq += f * f;
      if (af > globalMaxAbs) globalMaxAbs = af;
      if (af > 1e-6) globalNonZero++;

      bucket.samples++;
      bucket.sumSq += f * f;
      if (af > bucket.maxAbs) bucket.maxAbs = af;
      if (af > 1e-6) bucket.nonZero++;
    }

    writeSync(fd, pcmBuf, 0, pcmBuf.length, 44 + dataBytes);
    dataBytes += pcmBuf.length;
  });

  await context.addInitScript(() => {
    if (window.__agyWavTapInstalled) return;
    window.__agyWavTapInstalled = true;

    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
      try {
        if (target && this.context && target === this.context.destination && !this.__agyIsTapNode) {
          const ctx = this.context;
          if (!ctx.__agyWavTap) {
            const proc = ctx.createScriptProcessor(4096, 1, 1);
            proc.__agyIsTapNode = true;
            const mute = ctx.createGain();
            mute.gain.value = 0;
            mute.__agyIsTapNode = true;
            let pending = [];
            proc.onaudioprocess = (ev) => {
              const ch = ev.inputBuffer.getChannelData(0);
              for (let i = 0; i < ch.length; i++) pending.push(ch[i]);
              if (pending.length >= 16384) {
                const batch = pending;
                pending = [];
                if (typeof window.__agyPushAudioPcm === 'function') {
                  window.__agyPushAudioPcm(ctx.sampleRate, batch);
                }
              }
            };
            origConnect.call(proc, mute);
            origConnect.call(mute, ctx.destination);
            ctx.__agyWavTap = proc;

            let opusDest = null;
            let opusRec = null;
            let opusStopPromise = Promise.resolve();
            try {
              opusDest = ctx.createMediaStreamDestination();
              opusDest.__agyIsTapNode = true;
              const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
                ? 'audio/webm;codecs=opus'
                : 'audio/webm';
              opusRec = new MediaRecorder(opusDest.stream, { mimeType: mime, audioBitsPerSecond: 128000 });
              opusRec.ondataavailable = async (ev) => {
                if (ev.data && ev.data.size > 0 && typeof window.__agyPushOpusChunk === 'function') {
                  const u8 = new Uint8Array(await ev.data.arrayBuffer());
                  let bin = '';
                  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
                  await window.__agyPushOpusChunk(btoa(bin));
                }
              };
              opusStopPromise = new Promise((res) => {
                opusRec.onstop = res;
              });
              opusRec.start(400);
              if (typeof window.__agyMarkAudioStart === 'function') window.__agyMarkAudioStart();
            } catch {
              opusDest = null;
              opusRec = null;
            }
            ctx.__agyOpusDest = opusDest;

            ctx.__agyFlushAudioTap = async (stopOpus = false) => {
              if (pending.length > 0 && typeof window.__agyPushAudioPcm === 'function') {
                const batch = pending;
                pending = [];
                await window.__agyPushAudioPcm(ctx.sampleRate, batch);
              }
              if (stopOpus && opusRec && opusRec.state !== 'inactive') {
                try {
                  opusRec.stop();
                  await opusStopPromise;
                } catch {}
              }
            };
          }
          if (this !== ctx.__agyWavTap && !this.__agyTappedToWav) {
            this.__agyTappedToWav = true;
            origConnect.call(this, ctx.__agyWavTap);
            if (ctx.__agyOpusDest) origConnect.call(this, ctx.__agyOpusDest);
          }
        }
      } catch {
        // Never interfere with application audio routing
      }
      return origConnect.apply(this, [target, ...rest]);
    };
  });

  return {
    setPhase(label) {
      activePhase = label;
    },
    async flush(stopOpus = false) {
      try {
        await page.evaluate(async (stop) => {
          window.__audio?.probe?.();
          if (typeof window.__agyFlushAudioTap === 'function') await window.__agyFlushAudioTap(stop);
        }, stopOpus);
      } catch {
        // Page might already be closing
      }
    },
    getPhaseSummary() {
      const out = {};
      for (const [k, b] of phaseStats.entries()) {
        out[k] = {
          durationSec: +(b.samples / sampleRate).toFixed(2),
          samples: b.samples,
          nonZeroSamples: b.nonZero,
          rms: b.samples > 0 ? +Math.sqrt(b.sumSq / b.samples).toFixed(5) : 0,
          peak: +b.maxAbs.toFixed(5),
        };
      }
      return out;
    },
    async finalize() {
      await this.flush(true);
      await new Promise((r) => setTimeout(r, 150));
      if (!closed) {
        closed = true;
        writeSync(fd, makeWavHeader(dataBytes, sampleRate), 0, 44, 0);
        closeSync(fd);
        if (opusFd !== null) closeSync(opusFd);
      }
      const durationSec = +(totalSamples / sampleRate).toFixed(2);
      const rms = totalSamples > 0 ? +Math.sqrt(globalSumSq / totalSamples).toFixed(5) : 0;
      const startOffsetSec = firstAudioWall !== null
        ? Math.max(0, +((firstAudioWall - pageInitWall) / 1000).toFixed(3))
        : 0;
      return {
        path: wavPath,
        opusWebmPath,
        opusBytes,
        startOffsetSec,
        sampleRate,
        channels: 1,
        bitsPerSample: 16,
        dataBytes,
        fileSizeBytes: 44 + dataBytes,
        fileSizeMB: +((44 + dataBytes) / (1024 * 1024)).toFixed(2),
        durationSec,
        totalSamples,
        nonZeroSamples: globalNonZero,
        rms,
        peak: +globalMaxAbs.toFixed(5),
        phases: this.getPhaseSummary(),
      };
    },
  };
}
