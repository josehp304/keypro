"use client";
import type { ClipSuggestion, MediaAsset, Project, RenderJob, TrendTemplate } from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(text.slice(0, 200) || res.statusText);
  }
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data as T;
}
const post = <T,>(url: string, body: unknown) =>
  req<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const api = {
  listProjects: () => req<{ id: string; name: string; aspect: string; updatedAt: number; clips: number; thumb: string | null }[]>("/api/projects"),
  createProject: (body: { name: string; aspect: string; fromClip?: { projectId: string; mediaId: string; start: number; end: number; hook?: string } }) =>
    post<Project>("/api/projects", body),
  getProject: (id: string) => req<Project>(`/api/projects/${id}`),
  saveProject: (p: Project) =>
    req<Project>(`/api/projects/${p.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(p) }),
  deleteProject: (id: string) => req(`/api/projects/${id}`, { method: "DELETE" }),

  /** Streams the file as the raw request body, with upload progress. */
  upload: (projectId: string, file: File, onProgress?: (p: number) => void) =>
    new Promise<MediaAsset>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/projects/${projectId}/upload?name=${encodeURIComponent(file.name)}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          if (xhr.status >= 400) reject(new Error(data.error || "Upload failed"));
          else resolve(data);
        } catch {
          reject(new Error("Upload failed"));
        }
      };
      xhr.onerror = () => reject(new Error("Upload failed"));
      xhr.send(file);
    }),

  aiStatus: () => req<{ transcribe: { ok: boolean; provider: string; hint?: string }; llm: { ok: boolean; provider: string; hint?: string } }>("/api/ai/status"),
  transcribe: (projectId: string, mediaId?: string, language?: string) => post<Project>("/api/ai/transcribe", { projectId, mediaId, language, force: true }),
  cleanup: (body: { projectId: string; silences: boolean; fillers: boolean; minSilence: number; padding: number; language?: string }) =>
    post<Project>("/api/ai/cleanup", body),
  autoEdit: (body: { projectId: string; templateId: string; useAI: boolean; prompt?: string; language?: string }) =>
    post<{ project: Project; notes: string[]; title?: string }>("/api/ai/auto-edit", body),
  findClips: (body: { projectId: string; mediaId: string; count: number; minDur: number; maxDur: number; language?: string }) =>
    post<{ clips: ClipSuggestion[]; mode: string }>("/api/ai/find-clips", body),
  chat: (body: { projectId: string; message: string; playhead?: number; selection?: string | null }) =>
    post<{ project: Project; reply: string; changes: string[]; errors: string[] }>("/api/ai/chat", body),
  copiedList: () => req<import("./types").CopiedTemplate[]>("/api/copied"),
  copiedFromMedia: (projectId: string, mediaId: string) => post<import("./types").CopiedTemplate>("/api/copied/from-media", { projectId, mediaId }),
  copiedDelete: (id: string) => req(`/api/copied?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  copiedRename: (id: string, name: string) => req(`/api/copied`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, name }) }),
  /** Upload + analyse a reference video; onProgress gets upload progress, then the promise waits for analysis. */
  copiedUpload: (file: File, onProgress?: (p: number) => void) =>
    new Promise<import("./types").CopiedTemplate>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/copied?rights=1&name=${encodeURIComponent(file.name)}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        try {
          const d = JSON.parse(xhr.responseText);
          if (xhr.status >= 400) reject(new Error(d.error || "Analysis failed"));
          else resolve(d);
        } catch {
          reject(new Error("Analysis failed"));
        }
      };
      xhr.onerror = () => reject(new Error("Upload failed"));
      xhr.send(file);
    }),
  copyEdit: (body: {
    projectId: string;
    templateId: string;
    footageIds?: string[];
    music: "original" | "mine" | "none";
    musicMediaId?: string;
    keepTexts: boolean;
    matchAspect: boolean;
    fxIntensity: number;
    keepClipAudio: boolean;
    seed: number;
  }) => post<{ project: Project; summary: string; warnings?: string[] }>("/api/ai/copy-edit", body),
  beatEdit: (body: import("./beatedit").BeatEditOptions & { projectId: string }) => post<{ project: Project; summary: string }>("/api/ai/beat-edit", body),
  detectBeats: (projectId: string, mediaId: string) => post<Project>("/api/ai/beats", { projectId, mediaId }),
  generateTemplate: (description: string) => post<TrendTemplate>("/api/ai/template", { description }),

  templates: () => req<TrendTemplate[]>("/api/templates"),
  saveTemplate: (t: TrendTemplate) => post<TrendTemplate>("/api/templates", t),
  deleteTemplate: (id: string) => req(`/api/templates?id=${encodeURIComponent(id)}`, { method: "DELETE" }),

  render: (projectId: string, quality: RenderJob["quality"]) => post<RenderJob>("/api/render", { projectId, quality }),
  job: (id: string) => req<RenderJob>(`/api/render/${id}`),
};

export const fileUrl = (file: string) => `/api/files/${encodeURIComponent(file)}`;
