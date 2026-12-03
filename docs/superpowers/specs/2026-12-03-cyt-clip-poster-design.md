# CYT: post clips to YouTube and TikTok from Claude Code

Status: design, waiting for owner approval. Date: 2026-12-03.

## Intent

The owner makes lots of short clips (15–60 s, gaming and podcast) and posts
them to YouTube and TikTok. Posting them one by one by hand is the pain.
They already prepare each clip and its words with Claude and ffmpeg, so CYT
does not need to understand video. It only has to take a finished clip plus
its title, description and tags, and post it, in batches, when Claude Code
tells it to.

Personal use only: one person, two Windows PCs (a laptop and a desktop),
clips stored on each PC. The owner tried Buffer and disliked it; CYT
replaces it.

## Goals

- Claude Code posts a clip file from disk to YouTube, TikTok, or both, with
  title, description and tags, many clips in one go.
- Each post can go out now, at a scheduled time, or wait for the owner's
  approval.
- YouTube extras: privacy, category, playlist, made-for-kids, custom
  thumbnail, scheduled publish.
- TikTok extras: privacy, cover frame, post directly or send to TikTok drafts.
- Installed separately on both PCs; each works on its own.

## Non-goals

- No hosting, server or phone app. (A Claude Code session on the phone can
  reach a PC through Claude's Remote Control; nothing to build for that.)
- No syncing of queues or sign-ins between the two PCs.
- No video understanding, editing or transcoding.
- No other platforms, analytics, comments, or editing/deleting posts after
  they're up.
- No login for CYT itself (single user, runs only on the owner's PC).

## Anti-goals (failure even if it "works")

- Feels like Buffer: a dashboard you must click through for every post.
  Claude does the work; the page is only for connecting accounts and
  approving.
- A clip that silently didn't post, or looks posted but isn't public.
- The same clip posted twice.
- Sign-in tokens or app secrets ending up in the (public) repo.
- A console window flashing on screen every few minutes.

## Platform constraints (researched 2026-12-03)

**YouTube (Data API v3)**
- Uploads from an API project Google hasn't audited are locked private for
  good: they can't be made public later and there's no appeal. Lifting it
  needs the YouTube API Services audit form. Until then YouTube uploads are
  tests only.
- Default quota 10,000 units/day. Upload cost is reported as 1,600 units
  (about 6 uploads/day) or, under a newer scheme, 100 uploads/day. Builder
  checks the Cloud console. Either is enough for personal use.
- Sign-in: "Desktop app" OAuth client, loopback redirect, PKCE. While the
  consent screen is in "Testing", refresh tokens expire after 7 days; moving
  to production may need Google verification of the app (community reports
  conflict). Plan for weekly reconnects.
- Scope: `youtube.force-ssl` covers upload, thumbnails, playlists list and
  insert (builder confirms against the API reference).
- Scheduling is native: `privacyStatus=private` + `publishAt`. YouTube holds
  the video, so no PC needs to be on.
- Vertical/square clips up to 3 min become Shorts automatically.
- Custom thumbnails need a phone-verified channel and may not show in the
  Shorts feed.

**TikTok (Content Posting API + Login Kit)**
- Login Kit for Desktop allows `http://localhost` or `127.0.0.1` redirects
  with a port (wildcard port allowed); PKCE required.
- Scopes: `user.info.basic`, `video.upload` (drafts), `video.publish`
  (direct post).
- Until TikTok audits the app, direct posts are forced to private
  (`SELF_ONLY`). "Upload to inbox" (drafts) works without the audit: the clip
  lands in the TikTok app and the owner taps Post with any privacy.
- Direct post must call `creator_info/query` first and use a privacy level
  it returns.
- Upload with `source: FILE_UPLOAD` (file is on the PC). Small clips go in a
  single chunk (builder confirms chunk limits).
- No tags field (hashtags go inside the caption, up to 2,200 chars), no
  playlists, no made-for-kids, **no scheduling**. Cover = a frame timestamp
  (`video_cover_timestamp_ms`, direct post only).
- Tokens: access 24 h, refresh 365 days.
- App registration needs an icon, a terms URL and a privacy-policy URL. Start
  in Sandbox with the owner's account as a target user.

## Approaches

| | How | Trade-off |
|---|---|---|
| A. Hosted website (Cloudflare free) | Clips uploaded to a server, always-on scheduler, approve from phone | Extra upload step, more moving parts, secrets on a server |
| **B. Local app on each PC (chosen)** | Reads clips from disk, local page, Windows Task Scheduler | TikTok scheduled posts need the PC awake (late, not lost); approve only on that PC |
| C. Buffer or a similar service | Already connected | Owner tried it and dislikes it |

The owner picked B: the clips already live on the PCs, and there's nothing to
host.

## Design

### Pieces

1. **`cyt` command**: one Node.js script, no npm dependencies (built-in
   `fetch`, `http`, `crypto`, `fs`). This is what Claude Code runs.
2. **Local page**: served by `cyt serve` on `127.0.0.1` only. It has
   connect/reconnect buttons for YouTube and TikTok, the queue with
   Approve / Delete / Retry, and recent history with links. It also handles
   the sign-in redirects. It doesn't need to run all the time; one command
   opens it.
3. **Scheduler**: a Windows Task Scheduler task, created by `cyt setup`, runs
   `cyt run-due` every 5 minutes, hidden (no window).
4. **Claude Code skill `post-clips`**: lives in the repo and is copied by
   `cyt setup` to `%USERPROFILE%\.claude\skills\`, so it works in any folder.
   It teaches Claude to write a batch file and run `cyt add`.

### Data (in `%USERPROFILE%\.cyt\`, never in the repo)

- `config.json`: Google and TikTok client IDs and secrets, pasted in during
  setup.
- `tokens.json`: access and refresh tokens.
- `queue.json`: posts and history. Written atomically (temp file, then
  rename), with a lock so `run-due` and the page never post the same item at
  once.
  `shortcut: one JSON file, fine for personal volume; move to SQLite only if it gets slow.`

### Commands

- `cyt setup`: asks for the client IDs and secrets, writes the config,
  creates the scheduled task, installs the skill.
- `cyt add <file.json>`: input is a JSON file holding one post or a list.
  JSON avoids Windows command-line quoting trouble with long descriptions,
  emoji and new lines. It validates everything first and adds nothing if any
  post is invalid. Posts that are due now and need no approval go out
  immediately, one at a time, with a result line printed for each. The skill
  tells Claude to run big batches in the background so a slow upload doesn't
  hit its command timeout.
- `cyt list`: queue and history as JSON, for Claude.
- `cyt run-due`: posts everything that's due and approved. Quiet when
  there's nothing to do.
- `cyt retry <id>`: retries a failed post.
- `cyt playlists`: the owner's YouTube playlists (id and name), so Claude can
  pick one by name.
- `cyt serve`: starts the page and opens the browser.
- `cyt connect youtube|tiktok`: the same as the page's connect buttons.

Approving is only on the page, never through the command, so Claude can't
approve its own posts.

### A post (fields in the JSON)

```
file            path to .mp4/.mov/.webm on this PC
platforms       ["youtube","tiktok"]        default: both
at              ISO time with offset        default: now
needsApproval   true/false                  default: false
youtube: title (≤100, no < >), description (≤5000), tags (≤500 chars total),
         category (20 Gaming, 22 People & Blogs; Claude picks),
         privacy (public|unlisted|private, default public),
         madeForKids (default false), playlist (id), thumbnail (jpg/png ≤2 MB)
tiktok:  caption (≤2200; default = title + #tags),
         mode (drafts|direct, default drafts), privacy (direct only),
         coverMs (direct only)
```

### Posting

- **YouTube**: refresh the token, then a resumable upload (`videos.insert`,
  `snippet,status`), sending the file in one request.
  `shortcut: no resume after a dropped connection, fine for small clips.`
  Then `thumbnails.set` and `playlistItems.insert` if asked. A scheduled
  YouTube post is uploaded straight away with `publishAt`, unless it's
  waiting for approval, so YouTube holds it.
- **TikTok direct**: `creator_info/query`, check the privacy level is
  allowed, `post/publish/video/init`, upload the bytes, then poll
  `status/fetch` until `PUBLISH_COMPLETE` or failure.
- **TikTok drafts**: `post/publish/inbox/video/init`, upload, then poll until
  `SEND_TO_USER_INBOX`.
- **TikTok scheduled**: stays queued until due, then `run-due` posts it. If
  the PC was asleep, it goes out on the first run after waking.
- **Approval with a time**: if approved after its time has passed, it goes
  out at approval and the page shows it was late.
- **Results**: every result printed and stored, with the platform link or ID.
  While YouTube isn't audited, a YouTube result says "uploaded, locked
  private until Google's audit passes", so it's never mistaken for public.
  The same goes for TikTok direct posts before TikTok's audit.

### Safety and errors

- **Validate before adding**: file exists and type is allowed, text limits,
  `at` is in the future, platform is connected, thumbnail size. A clear
  message per problem.
- **No double posts**:
  - Each platform's state is saved as `uploading` before the upload starts.
    If a run finds a leftover `uploading` (crash or power loss), it marks it
    "interrupted, check your channel before retrying" instead of retrying on
    its own.
  - Adding a file (path + size + modified time) that's already posted to
    that platform is refused.
- **Sign-in expired or revoked**: the post stays queued (it isn't failed),
  and Claude and the page say "Reconnect YouTube/TikTok". It goes out on the
  first run after reconnecting.
- **Quota or rate limit hit** (YouTube daily quota, TikTok per-day posting
  caps or pending-drafts cap; a third-party report says 5 pending drafts):
  the post stays queued and is retried on later runs. YouTube quota resets
  at midnight Pacific.
- **Clip moved or deleted before its time**: failed, with the path in the
  message.
- **Page security**: binds to `127.0.0.1`; OAuth uses `state` + PKCE;
  approve/delete/retry need a per-session token, so a random website open in
  the browser can't trigger them.

### Tests

`node --test` on the logic: validation, caption building, picking what's
due, approval and time rules, the double-post guard, and recovery from
`uploading`. Platform calls are checked by hand against the owner's
accounts (TikTok Sandbox, YouTube private test uploads).

### One-time setup (owner, with a step-by-step guide in the repo)

1. Install Node.js LTS on both PCs (`winget install OpenJS.NodeJS.LTS`).
2. Google Cloud: project, enable YouTube Data API v3, consent screen
   (External, owner as test user), Desktop OAuth client.
3. TikTok for Developers: app, Login Kit (Desktop redirect), Content Posting
   API with direct post on, the scopes above, Sandbox with the owner's
   account.
4. Terms and privacy pages on GitHub Pages from this public repo (free).
5. Clone the repo on both PCs, run `node cyt.js setup`, connect both
   accounts on each.
6. Optional, for public posting: YouTube API audit form, then TikTok app
   review and direct-post audit. Drafts mode works before either.

One Google project and one TikTok app are shared by both PCs; each PC signs
in on its own.

## Calls made without asking (owner, check these)

- Node.js, no dependencies; data in `%USERPROFILE%\.cyt\`.
- Batch input is a JSON file written by Claude, not command-line flags.
- Defaults: both platforms, post now, no approval, YouTube public, TikTok
  drafts, made-for-kids off.
- Approval only on the page, never by Claude.
- Interrupted uploads are never retried automatically.
- Scheduler runs every 5 minutes.

## Left to the builder

File layout, the page's look (plain HTML is fine), port number, log format,
exact batch-file schema names, how the page closes.

## Skipped (name it if you want it)

Windows notifications on failure, YouTube "altered content" and TikTok
AI-label/branded-content toggles, TikTok comment/duet/stitch switches, Mac
or Linux support, resumable uploads for big files.
