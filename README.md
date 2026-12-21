# keypro — AI video editor (web)

Edit Reels, Shorts, TikToks and YouTube videos in the browser. Pick a trend template and the AI does the edit: captions, jump cuts, filler removal, punch-in zooms, hook text, colour and transitions. Then fine-tune everything on a real timeline.

Built with **Next.js 16 + React 19 + Tailwind 4**, **Remotion 4** (the same composition drives the live preview and the MP4 export), and **ffmpeg** for media processing.

---

## Quick start (Windows / macOS / Linux)

Requires Node.js 20 or newer.

```bash
cd D:\my_code\keypro
npm install
copy .env.example .env.local      # macOS/Linux: cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

> **Newer npm blocks install scripts.** If `npm install` warns that scripts were blocked for `ffmpeg-static`, run
> `npm install-scripts approve ffmpeg-static esbuild` and then `npm rebuild ffmpeg-static`. Otherwise uploads fail with "ffmpeg not found".
> Or just double-click **start-keypro.bat**, which installs and starts everything.

For a faster production build: `npm run build` then `npm start`.

> The first export downloads a headless Chrome (~100 MB) that Remotion uses to render. Exports go to `data/exports/`.

### API keys (`.env.local`)

The editor, timeline, silence removal and export all work **without any keys**. Add keys to turn on the AI features:

| Feature | Key | Notes |
|---|---|---|
| Auto captions, filler-word cuts, AI cuts | `TRANSCRIBE_API_KEY` | A free **Groq** key works (whisper-large-v3-turbo, word timestamps). OpenAI also works: set `TRANSCRIBE_BASE_URL=https://api.openai.com/v1`, `TRANSCRIBE_MODEL=whisper-1`. |
| Malayalam / Indian languages | `TRANSCRIBE_PROVIDER=elevenlabs` + `ELEVENLABS_API_KEY` | ElevenLabs Scribe is much better than Whisper for Malayalam. |
| AI editor (cuts, hooks, key words, viral clip finder, trend → template) | `ANTHROPIC_API_KEY` | Or `LLM_PROVIDER=openai` with any OpenAI-compatible API: Groq, OpenRouter, or local **Ollama** (`LLM_BASE_URL=http://localhost:11434/v1`, no key needed). |

Without an LLM key the app uses built-in heuristics for hooks, key words and clip picking.

Restart `npm run dev` after editing `.env.local`.

---

## What it does

### AI Editor chat (right panel) — "Cursor for video"
Type what you want and the AI edits the project directly. For example:
- "Make a phonk car edit from my clips, 20 seconds, title GT3 RS"
- "Cut the part where I talk about pricing"
- "Slow-mo the first 2 seconds"
- "Add shake on every beat after the drop"
- "Make the captions green and smaller"
- "Make it under 30 seconds"

It can see your clips, the music's beats, the captions and the transcript. It works with high-level tools (trend styles, beat edits, transcription, silence and filler removal) and precise ones (cut, split, speed, speed ramps, zooms, effects, text, captions, music, colour grade, aspect ratio).

When it needs the transcript first, it transcribes, then finishes the job in the same turn. Each reply lists what it changed, and **Undo this edit** (or Ctrl+Z) reverts it. The chat is saved with the project. The **Properties** tab next to the chat holds the manual controls for whatever you select.

Full chat needs an LLM key (`ANTHROPIC_API_KEY`, or Groq/OpenRouter/Ollama via `LLM_PROVIDER=openai`). Without one, the chat still understands simple commands such as "phonk car edit 15s", "remove silences", "add captions", "teal-orange grade" and "add text "Part 2"".

### Copy an edit (Styles → 🪄 Copy an edit)
Upload any Reel, TikTok or Short whose edit you like, or pick a video already in the project. You tick a box confirming you have the right to use it as a reference. keypro reverse-engineers the edit:
- **Cuts:** found with the TransNet V2 shot-detection model (`models/transnetv2.onnx`, runs locally on the CPU via onnxruntime) at the video's own frame rate. Flash frames and dips to black are bridged so they don't count as cuts. Stutters (the same shot repeated) are detected separately. Fast pans are checked for motion continuity so they aren't mistaken for cuts. Without the model it falls back to frame differences.
- **Camera motion inside a shot:** a feature tracker measures zoom, rotation and shift between frames, giving zoom punches, slow push-ins and camera shake.
- **Speed ramps:** fast and slow-motion parts of each shot (e.g. 1x → 3x → 0.3x) from the motion speed and held frames.
- **Effects and look:** flash and fade transitions, black & white hits, strobes, colour grade and cinema bars.
- **Timing:** checked against the soundtrack's beats ("cut on the beat 100%").
- **On-screen text** (words, position, colour, timing) and the style name, read with AI vision (Gemini or Claude). If the main model is busy it falls back to a lighter one.

**Rights policy:** only the edit *recipe* is kept (cut timing, effects, beat grid, text). The uploaded reference video and its soundtrack are deleted straight after analysis, and only a small blurred thumbnail is kept.

- **What each shot shows:** AI vision labels every reference shot (wide / close-up / detail, subject such as car, wheel, interior or person, the angle, and whether it moves).

The result is saved as a template under **My copied edits**. **Create my edit** fills each shot slot with the best moment from your clips. For every slot it weighs:
- **Content:** your clips are labelled the same way (once, then cached), so a close-up-of-a-wheel slot gets a wheel close-up from your footage.
- **Movement:** busy moments for fast parts, calmer ones for slow parts.
- **Quality:** sharpness, exposure (no black or blown-out frames) and handheld jitter. Blurry, dark or shaky moments lose. Fast shots are allowed some motion blur.
- **Variety:** moments aren't reused while there's fresh footage.

It rebuilds speed ramps (motion blur on the fast part, music muffled in the slow-mo) and re-times everything onto the beats of **your own song**, with the drops lined up.

**Not enough footage?** The dialog shows how much footage the edit uses against what you've picked. If you run short, reused moments get a different crop so repeats don't look identical. After the copy, the AI chat lists what was missing: how many more seconds to film, and which kinds of shots had no close match (e.g. "close-up of wheel; POV of interior").

You can also ask the chat: "copy my latest copied edit with my clips".

Limits: tested on a synthetic reference, not on many real Reels yet. On that test, about 4 in 5 zoom punches and shakes are found (effects hidden under flash or blur transitions are missed). Content matching needs an AI key; without one, shots are matched by movement and quality only. Subject cut-outs, 3D zooms and light leaks aren't detected.

### Styles gallery (left panel)
A gallery of trending styles, filtered by **Car edits**, **Instagram**, **Montage** and **Talking / reels**. Pick one and keypro rebuilds the video from your uploaded clips, photos and music:
- **Music styles:** Phonk Car Edit, Cinematic Car, JDM Night, Smooth Showcase, Velocity Edit, Photo Dump Beat Sync (photos work too), Travel Montage, Gym Motivation, Hype/Sports, and the 2026 trends: Phonk Velocity 2026, Glitch Hook, AMV / Anime Edit and Year Recap.
- **Talking styles:** Hormozi-style, Hype, Podcast, Storytime, Explainer, Malayalam, Aesthetic Vlog and Cinematic.
- **New trends:** describe a trend in words and the AI turns it into a new style.

### AI and trend editing
- **Trend templates** (Trends tab): Bold Talking Head (Hormozi style), Hype/Challenge (MrBeast style), Podcast Clip, Storytime, Explainer, Malayalam Reel, Aesthetic Vlog, Montage/Edit, Cinematic YouTube. Applying one:
  1. transcribes the speech (word-level),
  2. cuts silences, "um/uh" and the gaps between words,
  3. has the LLM remove false starts, repeated takes and rambling, and pick the hook and key words,
  4. adds the template's animated captions, emoji, punch-in zooms (on key words or on a rhythm), colour grade, cut transitions and an on-screen hook.
- **Create a template from a trend**: describe a new trend in words ("green one-word captions, glitch cuts, moody grade…") and the AI turns it into a reusable template, saved in `data/trends.json`. You can also save any project's current look as a template.
- **Viral clip finder**: upload a long video (podcast, stream, YouTube video), press *Find viral clips*, and the AI scores the best 20–60 s moments. *Create short* makes a new 9:16 project with your chosen template already applied.
- **Quick tools** (AI tab): transcribe, remove silences (with adjustable threshold and padding), and remove filler words.

### Beat edits — car edits, sports, montages (Beat edit tab)
Upload a song (phonk, drill, EDM, anything with drums) plus your car clips, choose a style, and press **Make the edit**:
- **Beat detection:** finds the BPM, every beat, the bars and the **drop** in the song. No API key needed; it runs locally with ffmpeg.
- **Shot picking:** scans the footage for movement (launches, drifts, rollers) and skips cuts that are already in your clips. It avoids reusing the same moment.
- **Cuts:** every cut lands exactly on a beat. Slow-mo build-up before the drop, then crazy jump cuts after it: every beat, half beats, **stutters** (the same shot repeated in 16th notes) and **velocity ramps** (fast, then slow-mo on the next beat).
- **Effects on the beats:** camera shake, zoom punches, white flashes, RGB glitch, strobe, motion blur, black & white hits and invert flashes. Whip, zoom and flash transitions on bar changes.
- **Look:** grade per style, plus film grain and cinema bars.
- **Curved velocity ramps** (2026 styles): fast → faster → hard slow-mo → ease out, instead of a single speed jump. The music is muffled (low-pass) during slow-mo and opens up again after it.
- **Sound effects layer:** whooshes on whip/zoom transitions, an impact on the drop, a riser into it, exhaust pops on bars, turbo flutter on ramps, glitch hits and camera shutters on photos. Bundled in `public/sfx/`, toggle with *Sound effects*.
- **Hook:** extra effects in the first seconds to stop the scroll.
- **Styles:** Phonk Car Edit, Cinematic Car, JDM Night, Hype/Sports, Smooth Showcase, Phonk Velocity 2026, Glitch Hook, AMV and Year Recap. You can override the cut speed (chill / normal / insane), the effects strength, the engine sound under the music and the title on the drop.
- **Shuffle** builds a new version with different shots. Everything stays editable afterwards:
  - Click a clip to add or tune its beat effects.
  - Turn a clip into a fast → slow-mo ramp with one click.
  - Clip edges and text **snap to the beat markers** on the audio track; the drop is shown in red.

### Pro editing
- Timeline with video, text, captions and audio tracks: trim by dragging clip edges, reorder by dragging, split (S), delete, zoom the timeline, scrub, and auto-scroll.
- Per clip: speed (0.25–4×), volume and mute, fill / fit / blurred-background fit, reframe (move the crop for 16:9 → 9:16), scale, colour looks (vivid, warm, cool, teal & orange, film, moody, B&W), brightness, contrast, saturation, vignette, transitions (fade, flash, zoom, slide, whip, glitch) and keyframed punch-in zooms.
- Text overlays: 5 presets, 9 bundled fonts (including Noto Sans Malayalam), outline, background box and pop / bounce / slide / typewriter animations. Drag text directly on the preview.
- Captions: click any word on the timeline to fix its text, add an emoji, mark emphasis or hide it. Styling covers font, size, words per line, karaoke / pop / bounce / slide, colours, highlight box and position.
- Music: auto-ducks under speech, with fade in and fade out.
- Aspect ratios: 9:16, 16:9, 1:1 and 4:5. Frame rate: 24, 25, 30 or 60.
- Undo and redo (Ctrl+Z / Ctrl+Shift+Z), autosave, and keyboard shortcuts (Space, S, Del, ←/→, Shift+←/→).
- HEVC and iPhone videos, MKV, AVI and similar formats are converted to an H.264 proxy on upload so they play in the browser.
- Export as an H.264 MP4 at 1080p, 720p or 480p. Export runs in a separate worker process with live progress.

---

## Project layout

```
src/
  app/                 Next.js pages + API routes
    api/projects       create / load / save / upload media
    api/ai/*           transcribe, cleanup, auto-edit, find-clips, template
    api/render         start export + poll progress
    api/files|exports  media + export streaming (HTTP Range)
  components/editor/   Editor, Timeline, Inspector, Sidebar (Media/Trends/AI/Text/Captions), Player, Export
  remotion/            The video composition (Main.tsx) – used by preview AND export
  lib/                 Shared types, timeline math, templates, store (zustand + immer)
  server/              ffmpeg helpers, transcription, LLM client, auto-edit engine, storage
scripts/render-worker.mjs   Remotion bundle + renderMedia (spawned per export)
public/fonts/          Bundled caption fonts (offline, identical in preview/export)
public/sfx/            Bundled sound effects (whoosh, impact, riser, exhaust pops…)
models/transnetv2.onnx Shot-detection model used by Copy an edit
data/                  Created at runtime: projects/, media/, exports/, jobs/, trends.json
```

### How an edit is stored
A project is JSON. Clips reference **source time** (`in`/`out`), and transcripts are stored per media file in source time. Captions, zooms and word edits therefore stay correct when you cut, reorder or change speed. `lib/timeline.ts` maps source time to timeline time.

---

## Notes
- **Remotion licence:** Remotion is free for individuals and companies with up to 3 people. If keypro becomes a product run by a bigger team, you need a Remotion company licence (remotion.pro).
- Everything is stored locally in `data/`. Deleting a project removes its JSON file; uploaded media stays in `data/media/` until you delete it yourself.
- Set `KEYPRO_DATA_DIR` to keep data elsewhere, for example on another drive.

## Roadmap ideas
- Beat edits: follow the car with auto-reframe, and matching cuts to the song's vocal phrases
- Copy an edit: subject cut-out / text-behind-subject, 3D zoom, light leaks
- Face/subject tracking auto-reframe (16:9 → 9:16) with MediaPipe
- B-roll from Pexels per sentence, a stock SFX library (whoosh, pop, ding on cuts), beat-synced cuts to music
- GPU export path (ffmpeg NVENC on the RTX card) for long YouTube videos
- Multi-track overlays (picture-in-picture, green screen), keyframe editor
- Auth + cloud storage for a hosted version
