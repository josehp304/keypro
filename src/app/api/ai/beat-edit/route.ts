import { getProject, mediaPath, updateProject } from "@/server/store";
import { analyseBeats } from "@/server/analysis";
import { applyFootageUpdates, prepareFootage } from "@/server/footage";
import { buildBeatEdit } from "@/server/beatedit";
import { BEAT_PRESETS, type BeatEditOptions } from "@/lib/beatedit";
import { makeMuffled } from "@/server/ffmpeg";
import { fail, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 3600;

/** Music-driven auto edit (car edits, montages): cuts + effects on the beat. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as BeatEditOptions & { projectId: string };
    const p = await getProject(body.projectId);
    if (!p) return fail("Project not found", 404);
    const music = p.media.find((m) => m.id === body.musicMediaId);
    if (!music || !music.hasAudio) return fail("Pick a song (upload an MP3 in the Media tab)", 400);

    // Analyse what's missing: beats for the song, motion for the footage.
    const beats = music.beats ?? (await analyseBeats(mediaPath(music.file)));
    const preset = BEAT_PRESETS.find((b) => b.id === body.presetId);
    const muffled = preset?.muffleSlowmo && !music.muffledFile ? await makeMuffled(music.file).catch(() => undefined) : undefined;
    const used = new Set(p.clips.map((c) => c.mediaId));
    const videos = p.media.filter(
      (m) => m.kind === "video" && m.id !== music.id && (body.footageIds?.length ? body.footageIds.includes(m.id) : !p.clips.length || used.has(m.id)),
    );
    const prep = await prepareFootage(videos, { labels: false });

    let summary = "";
    const saved = await updateProject(body.projectId, (latest) => {
      applyFootageUpdates(latest.media, prep.updates);
      for (const m of latest.media) {
        if (m.id === music.id) {
          m.beats = beats;
          if (muffled) m.muffledFile = muffled;
        }
      }
      const r = buildBeatEdit(latest, { ...body, seed: body.seed || Date.now() % 100000 });
      summary = r.summary;
      return r.project;
    });
    return json({ project: saved, summary });
  } catch (e) {
    return fail(e, 400);
  }
}
