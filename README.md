# Grasp

**G**it-centric **R**untime for **A**utonomous **S**oftware **P**rojects.

Grasp verwaltet Git-Projekte und ihre Repositories, bindet Agenten an und
steuert Tasks, die Agenten auf Branches eines Repos abarbeiten. Der
Web-Servicer liefert UI und API aus einem einzigen, standalone Binary aus.

## Stack

| | |
| --- | --- |
| Runtime & Bundler | Bun 1.5 (Dev-Server mit HMR; `bun build --compile --aot` für Prod) |
| Backend | Elysia, `bun:sqlite` über einen TypeORM-Driver |
| Frontend | React 19, TanStack Router, TanStack Query, MUI, i18next/react-i18next |
| Datenbank | SQLite (Typ-ORM-Entities, `synchronize: true`) |

## Workflow

| Modus | Befehl | Was passiert |
| --- | --- | --- |
| **Dev** | `bun run dev` | Bun's Fullstack-Dev-Server bündelt das Frontend on-demand und lädt React/TSX/CSS per HMR neu. Kein Build-Schritt, kein separater Frontend-Server. Dev nutzt eine eigene Temp-DB pro Prozess (`/tmp/grasp-dev-<pid>.sqlite`). |
| **Dev (lokale DB)** | `bun run dev:local` | Wie Dev, aber mit `./grasp.db`. |
| **Build** | `bun run build` | `bun build --compile --aot` kompiliert Server **und** Frontend in ein standalone Binary (`dist/grasp`). Das Frontend ist eingebettet — auf der Zielmaschine braucht es weder `node_modules` noch Bun. |
| **Run** | `./dist/grasp` | Serviert API und vorgebautes Frontend aus dem Binary. |
| **Typecheck** | `bun run typecheck` | `bun check` |

## Konfiguration

| Env | Default | Bedeutung |
| --- | --- | --- |
| `PORT` | `3000` | HTTP-Port |
| `DATABASE_PATH` | Prod: `./grasp.db`; Dev: Temp-Datei pro Prozess | SQLite-Datei; relative Pfade werden gegen den cwd aufgelöst. |
| `NODE_ENV` | – | `development` (oder `--hot`/`--watch`) schaltet HMR und Dev-DB an. |

## Projektlayout

```
src/
├── server/
│   ├── index.ts            # Elysia-App; HTML-Import + Bun.serve-Routen (SPA + 404)
│   ├── db/
│   │   ├── index.ts        # DataSource (bun:sqlite), DB-Pfad-Auflösung
│   │   ├── bun-sqlite-driver.ts  # TypeORM-Driver auf bun:sqlite
│   │   └── entities.ts     # Project, Repository, Agent, Task, MetricSample
│   ├── keys.ts             # ED25519-Deploy-Keys pro Projekt (ssh-keygen)
│   ├── repo-probe.ts       # Provider-Erkennung + Verbindungstest (SSH/HTTPS-PAT)
│   ├── metrics.ts          # CPU/RAM-Worker: Ring-Puffer + DB-Persistenz
│   ├── system.ts           # Tool-/Runtime-Prüfungen für /api/system
│   └── routes/
│       ├── health.ts       # GET /api/health
│       ├── repos.ts        # Projekte, Repos, Deploy-Keys, Tasks
│       ├── agents.ts       # Globale + projektbezogene Agenten
│       └── system.ts       # GET /api/system
└── client/
    ├── index.html          # HTML-Einstieg (vom Server importiert)
    ├── main.tsx            # React-Root (HMR-sicher via import.meta.hot.data)
    ├── App.tsx             # Theme + QueryClientProvider + RouterProvider
    ├── router.tsx          # TanStack-Router-Tree (inkl. Splat-404)
    ├── api.ts              # TanStack-Query-Hooks
    ├── devtools.tsx        # Query-/Router-DevTools (nur Dev)
    ├── LanguageMenu.tsx    # Sprach-Dropdown (Flagge + Code) in der Topbar
    ├── i18n/
    │   ├── index.ts        # i18next-Setup: EN-Fallback, Browser-Detection, localStorage
    │   └── locales/        # en.json, de.json
    ├── grasp-icon.svg      # Icon + Favicon
    ├── styles.css
    └── routes/             # Seiten: Projekte (/projects), Projekt-Detail, System, About, 404
```

## API

**Health & System**

- `GET /api/health` — Health-Check
- `GET /api/system` — Tools (git, ssh, ssh-keygen), Projekt-Statistik, genutzte DB,
  Umgebungsvariablen (Secrets nur mit Name), CPU/RAM, Metrik-Historie

- `POST /api/system/restart` — Server neu starten (Header
  `x-grasp-action: restart`); der Prozess ersetzt sich per `execve` selbst,
  PID und Terminal bleiben. Nicht unter Windows.

**Worker** (`/api/workers`)

Jeder Worker ist ein Bun Worker (eigener Thread), der ein Script ausführt;
Kindprozesse des Scripts überleben einen Abbruch. Gestartet wird er nur aus dem Servercode über `startWorker({ name, script })`
(`src/server/workers/manager.ts`). Die System-Seite zeigt laufende Worker,
Livelogs und „Force Abort“. Zum Ausprobieren:
`GRASP_DEMO_WORKER=1 bun run dev`.

Die Erfassung der Systemmetriken läuft selbst als Worker „Systemmetriken“
(nicht abbrechbar, aber neu startbar; bleibt auch nach einem
Absturz in der Liste). Worker-Scripts, die ins Binary sollen, gehören als
zusätzlicher Einstiegspunkt ins `build`-Script.

- `GET /` — laufende und neu startbare Worker
- `POST /:workerId/restart` — Worker neu starten (nur neu startbare)
- `GET /:workerId/logs?after=<seq>` — Logzeilen nach dem Cursor
- `POST /:workerId/abort` — Thread hart beenden (`terminate()`)

**Projekte & Repositories** (`/api/projects`)

- `GET /` · `POST /` — Projekte auflisten / anlegen
- `GET /:projectId` · `DELETE /:projectId` — Projekt anzeigen / löschen
- `GET /:projectId/keys` — Deploy-Public-Key (lazy erzeugt)
- `POST /:projectId/keys/rotate` — Key-Paar neu erzeugen
- `GET /:projectId/repos` · `POST /:projectId/repos` — Repos auflisten / anlegen
- `POST /:projectId/repos/test` — Verbindungstest vor dem Speichern (SSH oder HTTPS-PAT); erkennt den Provider und den Nutzer des PAT
- `GET /:projectId/repos/:repoId` — Repo-Details
- `GET /:projectId/repos/:repoId/stats` — Live-Stats vom Provider (Commits, PRs, Issues, Branches)
- `PATCH /:projectId/repos/:repoId` · `DELETE …` — Repo anpassen (PAT, Default-Branch) / entfernen
- `GET /:projectId/repos/:repoId/snapshot` — gespeicherte Statistiken und Labels.
  Der Worker „Repo-Sync“ gleicht jedes Repo alle 30 Minuten ab
  (`GRASP_REPO_SYNC_MINUTES`); Labels gibt es für GitHub, GitLab und Gitea
- `GET /:projectId/repos/:repoId/files/content?path=` — Inhalt einer Datei des
  Default-Branches (per `git`, bis 1 MB; Binärdateien ohne Inhalt)
- `GET /:projectId/repos/:repoId/files?dir=` — Einträge eines Ordners im
  Default-Branch (ohne `dir` die Wurzel), für den Dateibaum. Den Index baut der
  Repo-Sync über `git`
- `POST /:projectId/repos/:repoId/sync` — Repo sofort abgleichen
- `GET / PUT /:projectId/repos/:repoId/workflow` — Workflow eines Repos:
  `{ enabled, rules: [{ query, agentId }] }`. Der Repo-Sync legt für offene
  Issues (GitHub, GitLab, Gitea) einen Task mit Status `queued` an. Die erste
  passende Regel gewinnt. Abfragen: Felder `label`, `author`, `title`, `body`,
  `assignee`, `milestone`;
  Operatoren `= != ~ !~ IN NOT IN`, `IS [NOT] EMPTY`; `AND OR NOT` und Klammern; Gruppen (nur
  GitHub) `maintainers() contributors() firstTimers() external() bots() codeowners()`
  (jeder, der in `CODEOWNERS` im Default-Branch steht; Teams nur mit PAT und
  `read:org`), z.B.
  `label = bug AND author NOT IN bots()`. Lässt sich eine Regel nicht
  entscheiden, wartet das Issue
- `GET / POST /:projectId/groups`, `PATCH / DELETE …/:groupId` — eigene
  Nutzergruppen (`{ name, members }`), in Regeln als
  `author IN group("Core-Team")`. `*` ist ein Platzhalter:
  `group("team-*")`, `group(*)` für alle eigenen. Umbenennen und Löschen ist
  gesperrt, wenn danach ein Name oder Muster einer Regel auf nichts mehr passt
- `GET /:projectId/repos/:repoId/issues` — offene Issues für die Vorschau
- `GET /:projectId/repos/:repoId/tasks` · `POST …` — Tasks eines Repos
- `PATCH …/tasks/:taskId` — Task-Status etc.
- `GET /:projectId/tasks` — alle Tasks des Projekts

Task-Status: `backlog → queued → in_progress → review → done` (fehlgeschlagen: `failed`).

**Agenten** (`/api/agents`, `/api/projects/:projectId/agents`)

Beim ersten Start einer Datenbank entstehen die globalen Agenten `Fullstack
Dev`, `Code Reviewer` und `Orchestrator`. Agenten-Definitionen sind immer
englisch.

- `GET / POST` — Agenten auflisten / anlegen (global oder pro Projekt).
  Pflicht beim Anlegen: `name`, `role`, `responsibilities`; `slug` optional.
  Jeder Agent hat eine eindeutige Kennung `global-<slug>` bzw.
  `project-<projekt-slug>-<slug>`
- `GET / PATCH / DELETE /:agentId` — Agent anzeigen / ändern / entfernen
  (`PATCH` auch für Projekt-Agenten; die Kennung bleibt unveränderlich)
- `GET /api/projects/:projectId/agents/global` — globale Agenten mit `active`
- `PUT / DELETE /api/projects/:projectId/agents/global/:agentId` — im Projekt
  aktivieren / deaktivieren. Ohne Aktivierung greift ein globaler Agent dort
  nicht (weder bei `resolve` noch bei der Task-Zuweisung)
- `GET /api/projects/:projectId/agents/resolve/:name` — Auflösung für die
  Ausführung: projekteigener Agent mit gleichem Namen schlägt den aktivierten globalen

## Routing

- **SPA-Deep-Links** (`/`, `/about`, `/projects`, `/projects/:slug`,
  `/system`) sind als HTML-Routen in
  `src/server/index.ts` (`SPA_PATHS`) registriert — in Dev wie in Prod.
- Unbekannte Pfade matcht der Splat `/*` und liefert die clientseitige
  404-Seite. `/api/*` antwortet mit JSON-404.
- Das Frontend wird **same-origin** ausgeliefert; `@elysiajs/cors` wird
  bewusst nicht genutzt (Preflight-OPTIONS kollidierten mit Bun.serve
  HTML-Routen).
- `import.meta.env.DEV` wird im Build per `--define` auf `false` gesetzt
  (Bun ersetzt nur `process.env.*`); DevTools werden dadurch im Binary
  weggelassen.

## Mehrsprachigkeit (i18n)

- **Bibliothek:** i18next + react-i18next + i18next-browser-languagedetector
  (alle MIT-lizenziert).
- **English-First:** `en` ist die Fallback-Sprache; fehlende Keys in einer
  anderen Sprache fallen auf EN zurück.
- **Browser-Detection first:** Ohne gespeicherte Wahl gilt die
  Browser-Sprache (nur unterstützte Sprachen werden übernommen, der Rest
  fällt auf EN zurück).
- **Speichern:** Eine explizite Wahl im Topbar-Dropdown (Länder-Flagge +
  Code, rechts in der Topbar) landet in `localStorage` unter `grasp.lang`
  und hat Vorrang vor der Browser-Erkennung.
- **Neue Sprache:** JSON in `src/client/i18n/locales/` anlegen, in
  `i18n/index.ts` registrieren und in `LOCALES` (Code, Label, Flagge)
  ergänzen.

## Sicherheit

- Der Private Key jedes Projekts liegt nur serverseitig in der DB
  (`select: false`) und verlässt die API nie; sichtbar ist der Public Key.
- PATs werden pro Repo in der DB gespeichert (`select: false`) und nur beim
  Verbindungstest genutzt; die API liefert sie nie zurück. **Noch nicht
  verschlüsselt** — die DB-Datei ist vertrauenswürdig zu behandeln.
- Secrets in `/api/system` erscheinen nur mit Namen und „gesetzt".

## Benötigte Tools

`git`, `ssh` und `ssh-keygen` müssen auf der Zielmaschine installiert sein
(`ssh` für den Repo-Zugangstest, `ssh-keygen` für die Deploy-Keys);
`/api/system` zeigt deren Status und Versionen an.