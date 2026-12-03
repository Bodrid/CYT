---
name: post-clips
description: Use when the user wants to post, upload, publish or schedule video clips to YouTube and/or TikTok (Shorts, TikToks, "post these clips"). Posts local clip files with title, description and tags through the cyt tool on this PC.
---

# Post clips with cyt

`cyt` posts clip files from this PC to YouTube (as Shorts when vertical and up to 3 minutes) and TikTok. Run it as:

```
{{CYT}} <command>
```

## Posting a batch

1. Work out each clip's title, description and tags the way the user normally does (they may already have them).
2. Write a batch file (a JSON list) to a temp folder, e.g. `%TEMP%\cyt-batch.json`. In JSON, write Windows paths with forward slashes (`C:/Clips/a.mp4`) or doubled backslashes.
3. Run `{{CYT}} add "<batch file>"`. For more than 3 clips, run it in the background so a slow upload doesn't hit the command timeout, then check `{{CYT}} list`.
4. Report each result to the user: link, status, and any `note` or `error` word for word.

If `add` prints `problems`, nothing was queued: fix those posts and run it again.

## Fields (only `file` and `title` are required)

```json
[{
  "file": "C:/Clips/clutch.mp4",
  "title": "1v4 clutch on Ascent",
  "description": "Full stream on the channel.",
  "tags": ["valorant", "gaming", "clutch"],
  "platforms": ["youtube", "tiktok"],
  "at": "2026-12-05T18:00:00-04:00",
  "needsApproval": false,
  "youtube": { "privacy": "public", "category": "20", "madeForKids": false, "playlist": "PL...", "thumbnail": "C:/Clips/clutch.jpg" },
  "tiktok": { "mode": "drafts", "caption": "1v4 clutch #valorant", "privacy": "PUBLIC_TO_EVERYONE", "coverMs": 1500 }
}]
```

- Defaults: both platforms, post now, no approval, YouTube public, category 20, not made for kids, TikTok `drafts`.
- `at`: a future time in the user's local time **with its UTC offset**. YouTube holds scheduled videos itself; TikTok posts go out on the PC's next 5-minute check after that time.
- `category`: `20` for gaming clips, `22` (People & Blogs) for podcast clips, unless the user says otherwise.
- `playlist`: an id from `{{CYT}} playlists`; match the user's playlist by name.
- `thumbnail`: a .jpg/.png up to 2 MB (YouTube only).
- TikTok has no tags: by default the caption is the title plus the tags as hashtags. Set `tiktok.caption` to write it yourself (max 2200 characters).
- `tiktok.mode`: `drafts` sends the clip to the user's TikTok inbox to post from the app. `direct` posts it straight away; until TikTok audits the app, direct posts are private.
- Limits: YouTube title 100 characters, description 5000, tags 500 in total, and no `<` or `>` in the title or description.

## Approval

When the user wants to check posts first, set `"needsApproval": true`. They approve on the cyt page: run `{{CYT}} serve` and tell them to click Approve. **Never approve posts for them**; there is deliberately no command for it.

## Other commands

- `{{CYT}} list`: every post with its status (`queued`, `uploading`, `done`, `failed`), link, note and error.
- `{{CYT}} retry <id>`: run a failed post again. If its error says "interrupted" or "connection lost", ask the user to check their channel first: it may already be posted.
- `{{CYT}} connect youtube` / `{{CYT}} connect tiktok`: sign in again when an error says the sign-in expired. Posts that were waiting go out once they reconnect.
- A clip is refused if it's already posted or queued for that platform.
