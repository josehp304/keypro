import React, { useMemo, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
} from "remotion";
import { loadFont } from "@remotion/fonts";
import type { CaptionStyle, CompositionProps, Project, TextOverlay } from "../lib/types";
import { captionPages, layoutClips, speechIntervals, timelineWords, type PlacedClip, type TimelineWord } from "../lib/timeline";
import { FONTS, fontStack, fontWeightFor } from "../lib/defaults";
import { beatFxAt, fileUrl, gradeStyle, musicVolume, transitionIn, zoomAt } from "./effects";

// ---------------------------------------------------------------------------
// Fonts (bundled in /public/fonts so preview and export look identical)
// ---------------------------------------------------------------------------
let fontsRequested = false;
function useFonts(baseUrl: string) {
  useState(() => {
    if (fontsRequested || typeof window === "undefined") return 0;
    fontsRequested = true;
    for (const f of FONTS) {
      // Export: fonts come from the bundle's public dir (same origin). Preview: Next serves /public.
      const url = baseUrl ? staticFile(`fonts/${f.file}`) : `/fonts/${f.file}`;
      loadFont({ family: f.family, url, weight: f.weight }).catch(() => {});
    }
    return 0;
  });
}

const toFrame = (s: number, fps: number) => Math.round(s * fps);

export const Main: React.FC<CompositionProps> = ({ project, baseUrl }) => {
  useFonts(baseUrl);
  const { fps } = useVideoConfig();
  const placed = useMemo(() => layoutClips(project), [project]);
  const words = useMemo(() => timelineWords(project), [project]);
  const speech = useMemo(() => speechIntervals(project), [project]);

  return (
    <AbsoluteFill style={{ backgroundColor: project.background, overflow: "hidden" }}>
      {placed.map((pc) => {
        const from = toFrame(pc.start, fps);
        const dur = Math.max(1, toFrame(pc.end, fps) - from);
        return (
          <Sequence key={pc.clip.id} from={from} durationInFrames={dur} premountFor={Math.round(fps * 1.5)} name={pc.media?.name ?? "clip"}>
            <ClipLayer pc={pc} baseUrl={baseUrl} />
          </Sequence>
        );
      })}

      <MusicLayers project={project} baseUrl={baseUrl} speech={speech} />

      {project.look && (project.look.grain > 0 || project.look.letterbox > 0) ? <LookLayer letterbox={project.look.letterbox} grain={project.look.grain} /> : null}

      {project.captions.enabled && words.length > 0 ? <Captions words={words} style={project.captions} /> : null}

      {project.texts.map((t) => {
        const from = toFrame(t.start, fps);
        const dur = Math.max(1, toFrame(t.end, fps) - from);
        return (
          <Sequence key={t.id} from={from} durationInFrames={dur} name={`text: ${t.text.slice(0, 20)}`}>
            <TextLayer t={t} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// Video / image clip
// ---------------------------------------------------------------------------
const ClipLayer: React.FC<{ pc: PlacedClip; baseUrl: string }> = ({ pc, baseUrl }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { clip, media } = pc;
  if (!media) return null;

  const t = frame / fps;
  const srcTime = clip.in + t * clip.speed;
  const zoom = clip.scale * zoomAt(clip.zooms, srcTime);
  const fx = transitionIn(clip, t);
  const hit = beatFxAt(clip.fx, t);
  const grade = gradeStyle(clip.grade);
  const src = fileUrl(baseUrl, media.file);
  const pos = `${(clip.focusX * 100).toFixed(1)}% ${(clip.focusY * 100).toFixed(1)}%`;

  const fg: React.CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: clip.fit === "cover" ? "cover" : "contain",
    objectPosition: pos,
  };
  // Grow slightly while shaking so the frame edges never show.
  const cover = 1 + Math.abs(hit.rot) * 0.045 + (Math.abs(hit.tx) + Math.abs(hit.ty)) * 0.022;
  const transform = `translate(${(fx.translateX + hit.tx).toFixed(3)}%, ${hit.ty.toFixed(3)}%) rotate(${hit.rot.toFixed(3)}deg) scale(${(zoom * fx.scale * hit.scale * cover).toFixed(4)})`;
  const blur = fx.blur + hit.blur;
  const filter = `${grade.filter}${blur > 0.1 ? ` blur(${blur.toFixed(1)}px)` : ""}${hit.gray ? " grayscale(1) contrast(1.25)" : ""}${hit.invert ? " invert(1)" : ""}`;
  const glitch = Math.max(fx.glitch, hit.rgb);
  const flash = Math.max(fx.flash, hit.flash);

  const trimBefore = Math.max(0, Math.round(clip.in * fps));
  const trimAfter = Math.max(trimBefore + 1, Math.round(clip.out * fps));

  const renderMedia = (style: React.CSSProperties, muted: boolean) =>
    media.kind === "image" ? (
      <Img src={src} style={style} />
    ) : (
      <OffthreadVideo
        src={src}
        trimBefore={trimBefore}
        trimAfter={trimAfter}
        playbackRate={clip.speed}
        volume={muted || clip.muted ? 0 : clip.volume}
        muted={muted || clip.muted}
        style={style}
        pauseWhenBuffering
      />
    );

  return (
    <AbsoluteFill style={{ opacity: fx.opacity }}>
      <AbsoluteFill style={{ transform, transformOrigin: pos, filter }}>
        {clip.fit === "blur" ? (
          <AbsoluteFill style={{ transform: "scale(1.15)", filter: "blur(40px) brightness(0.7)" }}>
            {renderMedia({ ...fg, objectFit: "cover" }, true)}
          </AbsoluteFill>
        ) : null}
        <AbsoluteFill>{renderMedia(fg, false)}</AbsoluteFill>
        {glitch > 0 ? <GlitchLayer intensity={glitch} frame={frame} /> : null}
      </AbsoluteFill>
      {grade.overlays.map((o, i) => (
        <AbsoluteFill key={i} style={{ background: o.background, mixBlendMode: o.mixBlendMode as React.CSSProperties["mixBlendMode"], opacity: o.opacity, pointerEvents: "none" }} />
      ))}
      {flash > 0 ? <AbsoluteFill style={{ backgroundColor: "white", opacity: flash }} /> : null}
      {hit.strobe > 0 ? <AbsoluteFill style={{ backgroundColor: "black", opacity: hit.strobe }} /> : null}
    </AbsoluteFill>
  );
};

const GlitchLayer: React.FC<{ intensity: number; frame: number }> = ({ intensity, frame }) => {
  const bars = [0, 1, 2, 3, 4].map((i) => {
    const r = Math.abs(Math.sin((frame + 1) * 12.9898 + i * 78.233) * 43758.5453) % 1;
    return { top: r * 100, h: 2 + ((r * 97) % 8), x: (r - 0.5) * 30 * intensity, i };
  });
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <AbsoluteFill style={{ background: "rgba(255,0,80,0.25)", mixBlendMode: "screen", transform: `translateX(${12 * intensity}px)`, opacity: intensity }} />
      <AbsoluteFill style={{ background: "rgba(0,220,255,0.25)", mixBlendMode: "screen", transform: `translateX(${-12 * intensity}px)`, opacity: intensity }} />
      {bars.map((b) => (
        <div key={b.i} style={{ position: "absolute", left: 0, right: 0, top: `${b.top}%`, height: `${b.h}%`, background: "rgba(255,255,255,0.15)", transform: `translateX(${b.x}%)`, opacity: intensity }} />
      ))}
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// Film grain + cinema bars
// ---------------------------------------------------------------------------
let grainTile: string | null = null;
function getGrainTile(): string {
  if (grainTile) return grainTile;
  if (typeof document === "undefined") return "";
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(256, 256);
  let seed = 12345;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = 128 + ((seed >> 16) % 128) - 64;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  grainTile = c.toDataURL("image/png");
  return grainTile;
}

const LookLayer: React.FC<{ letterbox: number; grain: number }> = ({ letterbox, grain }) => {
  const frame = useCurrentFrame();
  const tile = grain > 0 ? getGrainTile() : "";
  const ox = (frame * 73) % 256;
  const oy = (frame * 151) % 256;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {tile ? (
        <AbsoluteFill style={{ backgroundImage: `url(${tile})`, backgroundRepeat: "repeat", backgroundSize: "256px 256px", backgroundPosition: `${ox}px ${oy}px`, mixBlendMode: "overlay", opacity: Math.min(0.6, grain * 0.45) }} />
      ) : null}
      {letterbox > 0 ? (
        <>
          <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: `${letterbox * 100}%`, background: "black" }} />
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${letterbox * 100}%`, background: "black" }} />
        </>
      ) : null}
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// Music / SFX
// ---------------------------------------------------------------------------
const MusicLayers: React.FC<{ project: Project; baseUrl: string; speech: [number, number][] }> = ({ project, baseUrl, speech }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const byId = new Map(project.media.map((m) => [m.id, m]));
  return (
    <>
      {project.audio.map((a) => {
        const m = byId.get(a.mediaId);
        if (!m) return null;
        const from = toFrame(a.start, fps);
        const len = Math.max(0.05, a.out - a.in);
        const dur = Math.min(Math.max(1, toFrame(len, fps)), durationInFrames - from);
        if (dur <= 0) return null;
        const visibleLen = dur / fps;
        const env = (f: number) =>
          musicVolume({
            base: a.volume,
            localT: f / fps,
            length: visibleLen,
            fadeIn: a.fadeIn,
            fadeOut: a.fadeOut,
            timelineT: a.start + f / fps,
            speech: a.duck ? speech : null,
          });
        // 0..1 how "muffled" the music is at this frame (smooth 60 ms ramps at range edges).
        const muffled = a.muffle?.length && m.muffledFile ? a.muffle : null;
        const mix = (f: number) => {
          if (!muffled) return 0;
          const t = a.start + f / fps;
          let v = 0;
          for (const [s0, s1] of muffled) {
            if (t < s0 - 0.06 || t > s1 + 0.06) continue;
            v = Math.max(v, Math.min(1, (t - (s0 - 0.06)) / 0.06, (s1 + 0.06 - t) / 0.06));
          }
          return v;
        };
        return (
          <Sequence key={a.id} from={from} durationInFrames={dur} layout="none" name={`audio: ${m.name}`}>
            <Audio src={fileUrl(baseUrl, m.file)} trimBefore={Math.round(a.in * fps)} trimAfter={Math.round(a.out * fps)} volume={(f) => env(f) * (1 - mix(f))} />
            {muffled ? (
              <Audio
                src={fileUrl(baseUrl, m.muffledFile!)}
                trimBefore={Math.round(a.in * fps)}
                trimAfter={Math.round(a.out * fps)}
                volume={(f) => env(f) * 0.9 * mix(f)}
              />
            ) : null}
          </Sequence>
        );
      })}
    </>
  );
};

// ---------------------------------------------------------------------------
// Animated captions
// ---------------------------------------------------------------------------
const Captions: React.FC<{ words: TimelineWord[]; style: CaptionStyle }> = ({ words, style }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const pages = useMemo(() => captionPages(words, style.wordsPerPage), [words, style.wordsPerPage]);
  const t = frame / fps;
  const page = pages.find((p) => t >= p.start && t < p.end);
  if (!page) return null;

  const since = t - page.start;
  const sinceF = Math.max(0, since * fps);
  let scale = 1;
  let opacity = 1;
  let ty = 0;
  switch (style.animation) {
    case "pop":
      scale = interpolate(spring({ frame: sinceF, fps, config: { damping: 14, stiffness: 260, mass: 0.6 } }), [0, 1], [0.72, 1]);
      break;
    case "bounce":
      scale = interpolate(spring({ frame: sinceF, fps, config: { damping: 7, stiffness: 220, mass: 0.6 } }), [0, 1], [0.5, 1]);
      break;
    case "slide":
      ty = interpolate(spring({ frame: sinceF, fps, config: { damping: 16, stiffness: 200 } }), [0, 1], [60, 0]);
      opacity = Math.min(1, since / 0.1);
      break;
    case "fade":
      opacity = Math.min(1, since / 0.15, Math.max(0, (page.end - t) / 0.12));
      break;
  }

  const ff = fontStack(style.fontFamily);
  const fw = fontWeightFor(style.fontFamily);
  const emoji = style.emojis ? page.words.find((w) => w.meta.emoji)?.meta.emoji : undefined;
  const emojiWord = emoji ? page.words.find((w) => w.meta.emoji) : undefined;
  const emojiSince = emojiWord ? Math.max(0, (t - emojiWord.start) * fps) : 0;
  const emojiScale = emojiWord && t >= emojiWord.start ? spring({ frame: emojiSince, fps, config: { damping: 9, stiffness: 200 } }) : 0;
  const stroke = style.strokeWidth > 0 ? { WebkitTextStroke: `${style.strokeWidth * 2}px ${style.strokeColor}`, paintOrder: "stroke fill" as const } : {};

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: (width * (1 - style.maxWidth)) / 2,
          width: width * style.maxWidth,
          top: height * style.y,
          transform: `translateY(-50%) translateY(${ty}px) scale(${scale})`,
          opacity,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        {emoji ? (
          <div style={{ fontSize: style.fontSize * 1.3, lineHeight: 1, marginBottom: style.fontSize * 0.15, transform: `scale(${emojiScale})` }}>{emoji}</div>
        ) : null}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "center",
            columnGap: style.fontSize * 0.28,
            rowGap: style.fontSize * 0.08,
            fontFamily: ff,
            fontWeight: fw,
            fontSize: style.fontSize,
            lineHeight: 1.12,
            textAlign: "center",
          }}
        >
          {page.words.map((w, i) => {
            const next = page.words[i + 1];
            const spoken = t >= w.start;
            const active = spoken && (next ? t < next.start : true);
            const isEmph = !!w.meta.emphasis;
            let color = style.color;
            if (style.animation === "karaoke") color = spoken ? style.highlightColor : style.color;
            else if (active || isEmph) color = style.highlightColor;
            const wordScale =
              active && style.animation !== "karaoke" && style.animation !== "none"
                ? interpolate(spring({ frame: Math.max(0, (t - w.start) * fps), fps, config: { damping: 12, stiffness: 300, mass: 0.5 } }), [0, 1], [1, isEmph ? 1.18 : 1.08])
                : isEmph
                  ? 1.1
                  : 1;
            const boxed = active && style.highlightBg;
            return (
              <span
                key={w.key}
                style={{
                  color,
                  display: "inline-block",
                  transform: `scale(${wordScale})`,
                  textTransform: style.uppercase ? "uppercase" : "none",
                  textShadow: style.shadow ? "0 6px 24px rgba(0,0,0,0.55)" : undefined,
                  background: boxed ? style.highlightBg : undefined,
                  borderRadius: boxed ? style.fontSize * 0.18 : undefined,
                  padding: style.highlightBg ? `0 ${style.fontSize * 0.14}px` : undefined,
                  opacity: style.animation === "karaoke" || spoken || style.wordsPerPage === 1 || style.animation === "none" || style.animation === "fade" ? 1 : 0.92,
                  ...(boxed ? {} : stroke),
                }}
              >
                {w.text}
              </span>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// Text overlays
// ---------------------------------------------------------------------------
const TextLayer: React.FC<{ t: TextOverlay }> = ({ t }) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const sec = frame / fps;
  const remaining = (durationInFrames - frame) / fps;
  let scale = 1;
  let opacity = 1;
  let ty = 0;
  let text = t.text;
  switch (t.animation) {
    case "pop":
      scale = interpolate(spring({ frame, fps, config: { damping: 13, stiffness: 240, mass: 0.6 } }), [0, 1], [0.6, 1]);
      break;
    case "bounce":
      scale = interpolate(spring({ frame, fps, config: { damping: 6, stiffness: 180, mass: 0.7 } }), [0, 1], [0.3, 1]);
      break;
    case "fade":
      opacity = Math.min(1, sec / 0.3);
      break;
    case "slide-up":
      ty = interpolate(spring({ frame, fps, config: { damping: 16, stiffness: 180 } }), [0, 1], [80, 0]);
      opacity = Math.min(1, sec / 0.15);
      break;
    case "typewriter": {
      const chars = Math.floor((sec / Math.max(0.4, Math.min(1.5, t.text.length * 0.04))) * t.text.length);
      text = t.text.slice(0, Math.max(0, chars));
      break;
    }
  }
  if (t.animation !== "none") opacity *= Math.min(1, remaining / 0.15);
  const ff = fontStack(t.fontFamily);
  const stroke = t.stroke ? { WebkitTextStroke: `${Math.max(4, t.fontSize * 0.12)}px ${t.stroke}`, paintOrder: "stroke fill" as const } : {};
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: width * t.x,
          top: height * t.y,
          width: width * t.maxWidth,
          transform: `translate(-50%, -50%) translateY(${ty}px) scale(${scale})`,
          opacity,
          display: "flex",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            fontFamily: ff,
            fontWeight: fontWeightFor(t.fontFamily),
            fontSize: t.fontSize,
            lineHeight: 1.15,
            color: t.color,
            textAlign: "center",
            textTransform: t.uppercase ? "uppercase" : "none",
            background: t.background || undefined,
            padding: t.background ? `${t.fontSize * 0.2}px ${t.fontSize * 0.4}px` : undefined,
            borderRadius: t.background ? t.fontSize * 0.22 : undefined,
            whiteSpace: "pre-wrap",
            textShadow: t.background ? undefined : "0 6px 24px rgba(0,0,0,0.45)",
            ...stroke,
          }}
        >
          {text}
        </div>
      </div>
    </AbsoluteFill>
  );
};
