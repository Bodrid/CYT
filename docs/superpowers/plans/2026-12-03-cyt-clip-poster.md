# CYT Clip Poster Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local `cyt` command and page that let Claude Code post clip files from a Windows PC to YouTube and TikTok.

**Architecture:** One Node.js CLI (`cyt.js`) over small `lib/` modules: a JSON store with a short lock, pure post logic (validation, due-picking, recovery), platform clients (YouTube, TikTok, OAuth), a runner that claims and posts items, and a localhost page for sign-in and approvals. Windows Task Scheduler runs `cyt run-due` every 5 minutes through a hidden VBScript launcher.

**Tech Stack:** Node.js ≥ 20, no npm dependencies, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-03-cyt-clip-poster-design.md`

## Global Constraints

- No npm dependencies; built-in `fetch`, `http`, `crypto`, `fs`, `child_process`, `readline` only.
- Data in `process.env.CYT_HOME || ~/.cyt` (`config.json`, `tokens.json`, `queue.json`); nothing written to the repo.
- Page and OAuth redirects on `http://127.0.0.1:8977`.
- Google scope `https://www.googleapis.com/auth/youtube.force-ssl`; Google PKCE challenge base64url(SHA256).
- TikTok scopes `user.info.basic,video.upload,video.publish`; TikTok PKCE challenge **hex**(SHA256).
- Limits: YouTube title ≤100, description ≤5000, neither may contain `<` or `>`, tags ≤500 chars (YouTube counting), TikTok caption ≤2200, thumbnail jpg/png ≤2 MB, clip `.mp4/.mov/.webm`.
- Defaults: both platforms, now, no approval, YouTube `public`, category `20`, madeForKids `false`, TikTok `drafts`, direct privacy `PUBLIC_TO_EVERYONE`.
- Approval only from the page. Interrupted uploads never retried automatically.

## Review Focus

1. Batch JSON saved by Windows tools with a UTF-8 BOM: must parse (test in Task 2).
2. Clip deleted or moved after `add`, before its time: fail with the path in the message, don't crash the run (Task 3).
3. PC asleep past a TikTok post's time: posted on the next run, not skipped (Task 2 `duePlatforms`).
4. `cyt add` and the scheduled `run-due` running at once: an item claimed by a live process is never picked twice (Task 3).
5. Upload succeeded but thumbnail/playlist/status-poll failed: marked done with a note, never failed (failed = retryable = double post) (Task 3).

---

### Task 1: Store

**Files:** Create `lib/store.js`, `package.json`, `.gitignore`; Test `test/store.test.js`

**Interfaces — Produces:** `DIR: string`; `read(name: string, fallback: any): any`; `write(name: string, value: any): void` (temp file + rename); `update(fn: (queue: Post[]) => T): Promise<T>` (lock file `queue.lock`, created with `wx`, retried 100 ms up to 10 s, removed if older than 60 s; reads `queue.json`, runs `fn`, writes).

- [ ] Test: `update` persists a mutation; two concurrent `update` calls both land (array length 2).
- [ ] Run `node --test` → FAIL; implement; → PASS; commit.

### Task 2: Post logic (pure)

**Files:** Create `lib/posts.js`; Test `test/posts.test.js`

**Interfaces — Produces:**
- `parseBatch(text: string): object[]`: strips BOM, accepts object or array.
- `validatePost(raw, ctx): { post, errors: string[] }` with `ctx = { now: Date, connected: {youtube, tiktok}, existing: Post[], stat: path => {size, mtimeMs} | null }`. Input fields: `file, platforms, at, needsApproval, title, description, tags, youtube{privacy, category, madeForKids, playlist, thumbnail}, tiktok{caption, mode, privacy, coverMs}`. Output `Post = { id, file, fp, createdAt, at|null, needsApproval, approvedAt|null, title, description, tags, youtube: {...opts, status:'queued'}|null, tiktok: {...opts, status:'queued'}|null }`.
- `buildCaption(title: string, tags: string[]): string`: `title` + ` #tag` (spaces removed), cut to 2200.
- `tagsLength(tags: string[]): number`: Σ(len + 2 if contains space) + commas.
- `duePlatforms(post, now: Date): ('youtube'|'tiktok')[]`: status `queued`, approved, and `at` ≤ now; YouTube also when `at` > now + 15 min (uploads with `publishAt`).
- `recoverInterrupted(post, isAlive: pid => boolean): boolean`: `uploading` with dead pid → `failed`, error `interrupted — check your channel before retrying`.
- `fingerprint(file, stat): string` = `resolved path|size|mtimeMs`.

- [ ] Tests: defaults applied; errors for title >100, `<` in title, tags >500, past `at`, `.avi`, missing file, unconnected platform, oversize thumbnail; duplicate refused when existing post with same fp has that platform not `failed`, allowed when `failed`; duplicate inside one batch; BOM batch parses; caption builder; `duePlatforms` approval/time/15-minute YouTube window; recovery with dead vs live pid.
- [ ] FAIL → implement → PASS → commit.

### Task 3: Runner

**Files:** Create `lib/runner.js`; Test `test/runner.test.js`

**Interfaces:**
- Consumes: `update`, `duePlatforms`, `recoverInterrupted`.
- Produces: `runDue(deps = defaultDeps, now = new Date()): Promise<Result[]>`; `Result = { id, file, platform, status, url?, note?, error? }`. `deps = { post: { youtube(post), tiktok(post) } => {url?, id?, note?}, isAlive }`. Errors carry `err.kind`: `'auth'|'limit'` keep status `queued` with `error` set; anything else → `failed`. Claim (status `uploading`, `pid`, `startedAt`) inside `update`, post outside it, record inside `update`. Missing clip file → `failed` with path.

- [ ] Tests: success → `done` with url; `auth` error → stays `queued`; generic error → `failed`; item `uploading` by live pid not picked; missing file → failed message contains path.
- [ ] FAIL → implement → PASS → commit.

### Task 4: Platform clients

**Files:** Create `lib/oauth.js`, `lib/youtube.js`, `lib/tiktok.js`; Test `test/platforms.test.js`

**Interfaces — Produces:**
- `oauth.pkce(platform): {verifier, challenge}`; `oauth.authUrl(platform, state, challenge): string`; `oauth.exchange(platform, code, verifier): Promise<void>` (saves tokens); `oauth.accessToken(platform): Promise<string>` (refresh 60 s early; failure → `kind:'auth'` with reconnect message); `oauth.connected(): {youtube, tiktok}`.
- `youtube.post(post): Promise<{id, url, note?}>`: resumable `videos.insert` (`snippet,status`, `publishAt` when scheduled), then `thumbnails.set` and `playlistItems.insert`; their failures become `note`. `youtube.playlists(): Promise<{id,title}[]>`.
- `tiktok.chunkPlan(size): {chunk_size, total_chunk_count, ranges}` (≤64 MB one chunk; else 10 MB chunks, last absorbs remainder). `tiktok.post(post): Promise<{id, note?}>`: drafts → inbox init; direct → `creator_info` check then `video/init`; upload chunks; poll `status/fetch` every 3 s up to 5 min; timeout → note, not error.
- API errors mapped to `kind` (401/`access_token_invalid` → auth; `quotaExceeded`, `rateLimitExceeded`, `rate_limit_exceeded`, `spam_risk_too_many_*` → limit).

- [ ] Tests: TikTok PKCE challenge is 64 hex chars and equals sha256 hex; Google is base64url; `chunkPlan` for 3 MB, 64 MB, 150 MB.
- [ ] FAIL → implement → PASS → commit.

### Task 5: CLI, page, setup, skill, docs

**Files:** Create `cyt.js`, `lib/server.js`, `lib/setup.js`, `skill/post-clips/SKILL.md`, `SETUP.md`, `README.md`, `docs/index.html`, `docs/privacy.html`, `docs/terms.html`; Test `test/server.test.js`

**Interfaces — Produces:** commands `setup | add <file> | list | run-due | retry <id> | playlists | serve | connect <youtube|tiktok>`; uncaught errors appended to `~/.cyt/errors.log`. `server.renderPage(queue, connected, token): string` (all user text HTML-escaped); POST `/approve|/delete|/retry` require the session token; `/connect/:p` and `/callback/:p` run OAuth with `state`. Setup writes `run-due.vbs` and `schtasks /Create /F /SC MINUTE /MO 5 /TN "CYT run-due"`, copies the skill with the absolute `cyt.js` path filled in.

- [ ] Tests: `renderPage` escapes `<script>` in a title; POST without token → 403.
- [ ] End-to-end smoke with `CYT_HOME` temp dir: `add` with a real ffmpeg test clip and an unconnected platform prints a validation error; `list` prints JSON.
- [ ] FAIL → implement → PASS → commit and push.
