// Export worker: bundles the Remotion composition and renders a project to MP4.
// Spawned by /api/render as a separate Node process so long renders never block the web server.
// Usage: node scripts/render-worker.mjs <jobId>
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";

const root = process.cwd();
const DATA = process.env.KEYPRO_DATA_DIR || path.join(root, "data");
const jobId = process.argv[2];
const jobFile = path.join(DATA, "jobs", `${jobId}.json`);
const propsFile = path.join(DATA, "jobs", `${jobId}.props.json`);

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Keep the job in memory and write it out. On Windows the web server may be reading the
// job file at the very moment we replace it, which makes rename fail with EPERM/EBUSY.
// So retry, fall back to a plain write, and never let a progress update kill the render.
let jobState = JSON.parse(fs.readFileSync(jobFile, "utf8"));
const readJob = () => jobState;
const writeJob = (patch, { important = false } = {}) => {
  jobState = { ...jobState, ...patch };
  const data = JSON.stringify(jobState);
  const tmp = `${jobFile}.${process.pid}.tmp`;
  const tries = important ? 20 : 3;
  for (let i = 0; i < tries; i++) {
    try {
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, jobFile);
      return;
    } catch {
      sleepSync(important ? 100 : 25);
    }
  }
  try {
    fs.writeFileSync(jobFile, data); // last resort: overwrite in place
  } catch (e) {
    if (important) console.error("Could not save job state:", e);
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
};

// Remotion's own file server defaults to port 3000 — the same port as the keypro web
// server. On Windows its free-port check can pass anyway (IPv4 vs IPv6), and the renderer
// then loads keypro's page instead of the video bundle. So pick a port the OS says is free.
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

async function main() {
  const job = readJob();
  const inputProps = JSON.parse(fs.readFileSync(propsFile, "utf8"));
  writeJob({ status: "bundling", progress: 0 });

  const serveUrl = await bundle({
    entryPoint: path.join(root, "src", "remotion", "index.ts"),
    publicDir: path.join(root, "public"),
    enableCaching: true,
    onProgress: (p) => writeJob({ status: "bundling", progress: (p / 100) * 0.05 }),
  });

  const port = await freePort();
  const composition = await selectComposition({ serveUrl, id: "Main", inputProps, port });
  const p = inputProps.project;
  const targetH = { "1080p": 1080, "720p": 720, "480p": 480 }[job.quality] ?? 1080;
  const shortSide = Math.min(p.width, p.height);
  // Scale must give whole, even pixel sizes for H.264.
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(p.width, p.height);
  let n = Math.round((Math.min(1, targetH / shortSide)) * g);
  if (((p.width / g) * n) % 2 || ((p.height / g) * n) % 2) n += 1;
  const scale = Math.min(1, n / g);

  const safeName = String(p.name || "export").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "export";
  const output = `${safeName} ${job.quality} ${jobId.slice(0, 6)}.mp4`;
  const outPath = path.join(DATA, "exports", output);

  let last = 0;
  await renderMedia({
    composition,
    serveUrl,
    port,
    codec: "h264",
    crf: 18,
    pixelFormat: "yuv420p",
    audioBitrate: "320k",
    scale,
    inputProps,
    outputLocation: outPath,
    concurrency: Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))),
    timeoutInMilliseconds: 120000,
    onProgress: ({ progress }) => {
      const now = Date.now();
      if (now - last > 500 || progress >= 1) {
        last = now;
        writeJob({ status: "rendering", progress: 0.05 + progress * 0.95 });
      }
    },
  });

  writeJob({ status: "done", progress: 1, output }, { important: true });
  fs.rmSync(propsFile, { force: true });
}

main().catch((e) => {
  console.error(e);
  try {
    writeJob({ status: "error", error: String(e?.message || e).slice(0, 1500) }, { important: true });
  } catch {}
  process.exit(1);
});
