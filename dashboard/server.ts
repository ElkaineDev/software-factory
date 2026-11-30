// Lokales Dashboard: liest Runner-Log und metrics.jsonl, zeigt laufende Jobs, Issues und Läufe.
// Start: bun dashboard/server.ts  →  http://localhost:4100  (nur lokal, ohne Login)
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = homedir();
const CONFIG = process.env.FACTORY_CONFIG ?? join(HOME, ".software-factory/config.json");
const LOG = process.env.FACTORY_LOG ?? join(HOME, "Library/Logs/software-factory.log");
const PORT = Number(process.env.PORT ?? 4100);

const lines = (path: string) => {
  try {
    return readFileSync(path, "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch { return []; }
};
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const LABEL: Record<string, string> = {
  new: "Neu", checking: "In Prüfung", question: "Rückfrage", rejected: "Abgelehnt", approved: "Freigegeben",
  working: "In Arbeit", accepting: "Abnahme", review: "Review", done: "Fertig", failed: "Fehlgeschlagen",
};
const PHASE: Record<string, string> = { check: "Prüfung", build: "Entwicklung", accept: "Abnahme", improve: "Verbesserung" };
const time = (t: string) => new Date(t).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const mins = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);

function page(): string {
  const cfg = (() => { try { return JSON.parse(readFileSync(CONFIG, "utf8")); } catch { return {}; } })();
  const metrics = lines(join(cfg.dataDir ?? "", "metrics.jsonl"));
  const log = lines(LOG);
  const key = (e: any) => `${e.repo}#${e.issue}#${e.phase}`;

  // Laufend = gestartet, aber noch kein job:finished danach
  const running = new Map<string, any>();
  for (const e of log) {
    if (e.event === "job:started") running.set(key(e), e);
    if (e.event === "job:finished") running.delete(key(e));
  }
  // Letzter Status pro Issue
  const issues = new Map<string, any>();
  for (const e of log) {
    if (!e.issue) continue;
    const k = `${e.repo}#${e.issue}`;
    const cur = issues.get(k) ?? { repo: e.repo, issue: e.issue, cost: 0 };
    if (e.event === "job:finished") Object.assign(cur, { status: e.status, t: e.t, problem: e.problem }), (cur.cost += e.costUsd ?? 0);
    if (e.event === "job:done") Object.assign(cur, { status: "done", t: e.t });
    issues.set(k, cur);
  }
  for (const r of running.values()) {
    const i = issues.get(`${r.repo}#${r.issue}`);
    if (i) i.status = r.phase === "check" ? "checking" : r.phase === "accept" ? "accepting" : "working";
  }
  const lastStart = log.filter((e) => e.event === "runner:started").at(-1);
  const lastEvent = log.at(-1);
  const cost = metrics.reduce((s, m) => s + (m.costUsd ?? 0), 0);
  const secs = metrics.reduce((s, m) => s + (m.seconds ?? 0), 0);
  const accepts = metrics.filter((m) => m.phase === "accept");
  const passed = accepts.filter((m) => m.status === "review").length;
  const board = cfg.project?.owner ? `https://github.com/users/${cfg.project.owner}/projects/${cfg.project.number}` : "";

  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>Factory Dashboard</title><style>
:root{--bg:#fafafa;--fg:#18181b;--mut:#71717a;--card:#fff;--line:#e4e4e7;--ok:#16a34a;--warn:#ca8a04;--bad:#dc2626;--run:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--fg:#fafafa;--mut:#a1a1aa;--card:#18181b;--line:#27272a}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 8px}
.mut{color:var(--mut)}a{color:inherit}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:16px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}.tile b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}th{font-weight:500;color:var(--mut);font-size:12px}
tr:last-child td{border-bottom:0}.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;border:1px solid currentColor}
.s-done,.s-review,.s-approved{color:var(--ok)}.s-question,.s-rejected{color:var(--warn)}.s-failed{color:var(--bad)}.s-checking,.s-working,.s-accepting{color:var(--run)}
.wrap{overflow-x:auto}</style></head><body><main>
<h1>Software Factory</h1>
<div class="mut">Runner gestartet ${lastStart ? esc(time(lastStart.t)) : "–"} · letzte Aktivität ${lastEvent ? esc(time(lastEvent.t)) : "–"} · Modell ${esc(cfg.model ?? "opus")} · max. ${esc(cfg.maxParallel ?? 2)} parallel${board ? ` · <a href="${esc(board)}">Board</a>` : ""} · aktualisiert alle 10 s</div>
<div class="grid">
<div class="tile"><span class="mut">Läuft gerade</span><b>${running.size}</b></div>
<div class="tile"><span class="mut">Issues</span><b>${issues.size}</b></div>
<div class="tile"><span class="mut">Läufe gesamt</span><b>${metrics.length}</b></div>
<div class="tile"><span class="mut">Abnahme bestanden</span><b>${accepts.length ? Math.round((passed / accepts.length) * 100) + " %" : "–"}</b></div>
<div class="tile"><span class="mut">Rechenzeit</span><b>${mins(secs)}</b></div>
<div class="tile"><span class="mut">Kosten (lt. CLI)</span><b>${cost.toFixed(2)} $</b></div>
</div>
<h2>Läuft gerade</h2>${running.size ? `<div class="wrap"><table><tr><th>Issue</th><th>Phase</th><th>Seit</th><th>Container</th></tr>${[...running.values()].map((r) => `<tr><td><a href="https://github.com/${esc(r.repo)}/issues/${esc(r.issue)}">${esc(r.repo)}#${esc(r.issue)}</a></td><td>${esc(PHASE[r.phase] ?? r.phase)}</td><td>${esc(time(r.t))}</td><td class="mut">${esc(r.container)}</td></tr>`).join("")}</table></div>` : `<p class="mut">Nichts. Die Factory wartet auf Issues mit Label <code>${esc(cfg.label ?? "factory")}</code>.</p>`}
<h2>Issues</h2>${issues.size ? `<div class="wrap"><table><tr><th>Issue</th><th>Status</th><th>Zuletzt</th><th>Kosten</th></tr>${[...issues.values()].reverse().map((i) => `<tr><td><a href="https://github.com/${esc(i.repo)}/issues/${esc(i.issue)}">${esc(i.repo)}#${esc(i.issue)}</a></td><td><span class="pill s-${esc(i.status)}">${esc(LABEL[i.status] ?? i.status ?? "Neu")}</span>${i.problem ? `<div class="mut">${esc(i.problem)}</div>` : ""}</td><td>${i.t ? esc(time(i.t)) : "–"}</td><td>${i.cost.toFixed(2)} $</td></tr>`).join("")}</table></div>` : `<p class="mut">Noch keine.</p>`}
<h2>Letzte Läufe</h2>${metrics.length ? `<div class="wrap"><table><tr><th>Zeit</th><th>Issue</th><th>Phase</th><th>Ergebnis</th><th>Dauer</th><th>Schritte</th><th>Kosten</th></tr>${metrics.slice(-20).reverse().map((m) => `<tr><td>${esc(time(m.t))}</td><td>${esc(m.repo)}#${esc(m.issue)}</td><td>${esc(PHASE[m.phase] ?? m.phase)}</td><td><span class="pill s-${esc(m.status)}">${esc(LABEL[m.status] ?? m.status)}</span></td><td>${mins(m.seconds ?? 0)}</td><td>${esc(m.turns ?? "–")}</td><td>${(m.costUsd ?? 0).toFixed(2)} $</td></tr>`).join("")}</table></div>` : `<p class="mut">Noch keine.</p>`}
</main></body></html>`;
}

// Live-Zustand für die Büro-Ansicht: wo steht jedes Issue gerade, wer arbeitet, was ist zuletzt passiert
function state() {
  const cfg = (() => { try { return JSON.parse(readFileSync(CONFIG, "utf8")); } catch { return {}; } })();
  const log = lines(LOG);
  const running = new Map<string, any>();
  const previews = new Map<string, any>();
  const where = new Map<string, any>(); // repo#issue → { room, since, ... }
  const ROOM: Record<string, string> = {
    new: "inbox", question: "boss", rejected: "boss", approved: "build", review: "boss", done: "archive", failed: "boss",
    checking: "check", working: "build", accepting: "accept",
  };
  for (const e of log) {
    if (!e.issue) continue;
    const k = `${e.repo}#${e.issue}`;
    const cur = where.get(k) ?? { repo: e.repo, issue: e.issue, room: "inbox", status: "new", cost: 0 };
    if (e.event === "job:started") {
      running.set(`${k}#${e.phase}`, e);
      Object.assign(cur, { room: e.phase === "check" ? "check" : e.phase === "accept" ? "accept" : "build", status: "busy", since: e.t });
    }
    if (e.event === "job:finished") {
      running.delete(`${k}#${e.phase}`);
      Object.assign(cur, { room: ROOM[e.status] ?? "boss", status: e.status, since: e.t, problem: e.problem });
      cur.cost += e.costUsd ?? 0;
    }
    if (e.event === "job:done") Object.assign(cur, { room: "archive", status: "done", since: e.t });
    if (e.event === "preview:started") previews.set(k, e);
    if (e.event === "preview:stopped") previews.delete(k);
    where.set(k, cur);
  }
  const SAY: Record<string, (e: any) => string> = {
    "job:started": (e) => `${PHASE[e.phase] ?? e.phase} beginnt mit #${e.issue}`,
    "job:finished": (e) => `${PHASE[e.phase] ?? e.phase} fertig mit #${e.issue} → ${LABEL[e.status] ?? e.status}`,
    "job:done": (e) => `#${e.issue} gemergt, ab ins Archiv`,
    "preview:started": (e) => `Vorschau für PR #${e.pr} läuft`,
    "preview:stopped": (e) => `Vorschau für #${e.issue} abgebaut`,
    "runner:started": () => `Factory hat die Türen geöffnet`,
  };
  return {
    now: new Date().toISOString(),
    model: cfg.model ?? "opus",
    maxParallel: cfg.maxParallel ?? 2,
    board: cfg.project?.owner ? `https://github.com/users/${cfg.project.owner}/projects/${cfg.project.number}` : "",
    running: [...running.values()].map((r) => ({ repo: r.repo, issue: r.issue, phase: r.phase, since: r.t })),
    previews: [...previews.values()].map((p) => ({ issue: p.issue, pr: p.pr, url: p.url })),
    issues: [...where.values()].map((i) => ({ ...i, label: LABEL[i.status] ?? (i.status === "busy" ? "arbeitet" : i.status) })),
    events: log.filter((e) => SAY[e.event]).slice(-14).reverse().map((e) => ({ t: e.t, text: SAY[e.event](e) })),
  };
}

const OFFICE = join(import.meta.dir, "office.html");
Bun.serve({
  hostname: "127.0.0.1", port: PORT,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/api/state") return Response.json(state());
    if (path === "/office") return new Response(Bun.file(OFFICE), { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });
  },
});
console.log(`Dashboard: http://localhost:${PORT}`);
