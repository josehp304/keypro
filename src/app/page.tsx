"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, fileUrl } from "@/lib/api";
import { ASPECTS } from "@/lib/defaults";
import type { Aspect } from "@/lib/types";
import { Button, Icon } from "@/components/ui";

type Row = Awaited<ReturnType<typeof api.listProjects>>[number];

const STARTERS: { aspect: Aspect; title: string; sub: string }[] = [
  { aspect: "9:16", title: "Reel / Short", sub: "1080×1920 · TikTok, Reels, Shorts" },
  { aspect: "16:9", title: "YouTube video", sub: "1920×1080 · long-form" },
  { aspect: "1:1", title: "Square", sub: "1080×1080 · feed post" },
  { aspect: "4:5", title: "Portrait feed", sub: "1080×1350 · Instagram feed" },
];

export default function Home() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api.listProjects().then(setRows).catch(() => setRows([]));
  }, []);

  const create = async (aspect: Aspect) => {
    setCreating(true);
    try {
      const p = await api.createProject({ name: `Untitled ${ASPECTS[aspect].hint.split(" ")[0]}`, aspect });
      router.push(`/editor/${p.id}`);
    } finally {
      setCreating(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this project? Uploaded media stays on disk.")) return;
    await api.deleteProject(id);
    setRows((r) => r?.filter((x) => x.id !== id) ?? null);
  };

  return (
    <main className="min-h-screen">
      <header className="border-b border-ink-800">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2">
            <div className="grid h-7 w-7 place-items-center rounded-md bg-volt text-ink-950 font-display text-sm">k</div>
            <span className="font-display text-lg tracking-tight">keypro</span>
            <span className="ml-2 rounded-full border border-ink-600 px-2 py-0.5 text-[10px] uppercase tracking-widest text-ink-400">AI editor</span>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-6 pt-12 pb-8">
        <h1 className="font-display text-4xl md:text-5xl leading-[1.05] tracking-tight max-w-3xl">
          Drop a clip. Pick a trend.
          <br />
          <span className="text-volt">Get a viral-ready edit.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-ink-300">
          Auto captions, silence & filler cuts, punch-in zooms, hooks and trend templates — plus a full timeline for pro edits when you want control.
        </p>

        <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
          {STARTERS.map((s) => (
            <button
              key={s.aspect}
              disabled={creating}
              onClick={() => create(s.aspect)}
              className="group rounded-xl border border-ink-700 bg-ink-900 p-4 text-left transition hover:border-volt/60 hover:bg-ink-850"
            >
              <div className="mb-4 flex h-24 items-center justify-center">
                <div
                  className="rounded-md border-2 border-ink-500 group-hover:border-volt transition-colors"
                  style={{
                    width: (ASPECTS[s.aspect].width / Math.max(ASPECTS[s.aspect].width, ASPECTS[s.aspect].height)) * 80,
                    height: (ASPECTS[s.aspect].height / Math.max(ASPECTS[s.aspect].width, ASPECTS[s.aspect].height)) * 80,
                  }}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="font-semibold">{s.title}</span>
                <span className="text-ink-500 group-hover:text-volt">
                  <Icon name="plus" />
                </span>
              </div>
              <div className="text-xs text-ink-400 mt-0.5">{s.sub}</div>
            </button>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-ink-400">Recent projects</h2>
        {rows === null ? (
          <div className="text-ink-500 text-sm">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-ink-700 p-10 text-center text-ink-400 text-sm">No projects yet — start one above.</div>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {rows.map((r) => (
              <div key={r.id} className="group overflow-hidden rounded-xl border border-ink-700 bg-ink-900 hover:border-ink-500">
                <button className="block w-full text-left" onClick={() => router.push(`/editor/${r.id}`)}>
                  <div
                    className="h-28 bg-ink-800 bg-cover bg-left"
                    style={r.thumb ? { backgroundImage: `url(${fileUrl(r.thumb)})`, backgroundSize: "auto 100%" } : undefined}
                  />
                  <div className="p-3">
                    <div className="truncate font-medium">{r.name}</div>
                    <div className="mt-0.5 text-xs text-ink-400">
                      {r.aspect} · {r.clips} clip{r.clips === 1 ? "" : "s"} · {new Date(r.updatedAt).toLocaleDateString()}
                    </div>
                  </div>
                </button>
                <div className="flex justify-end px-2 pb-2 opacity-0 group-hover:opacity-100">
                  <Button size="sm" variant="danger" onClick={() => remove(r.id)}>
                    <Icon name="trash" size={13} /> Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
