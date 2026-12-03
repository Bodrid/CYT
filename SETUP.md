# Setting up CYT (Windows)

You do steps 1–3 once. You do step 4 on **each** PC (laptop and desktop).
Both PCs share the same Google project and TikTok app; each PC signs in on
its own.

## 1. Google (YouTube)

1. Go to <https://console.cloud.google.com/>, signed in with the **personal**
   Google account that owns your channel. Create a project called `CYT`.
2. **APIs & Services → Library** → search **YouTube Data API v3** → **Enable**.
3. **Google Auth Platform** (it may be called *OAuth consent screen*):
   - App name `CYT`, your email as the support and contact email.
   - Audience: **External**. Under **Test users**, add your own Google account.
4. **Clients → Create client → Desktop app**, name it `CYT`. Copy the
   **Client ID** and **Client secret**; `cyt setup` asks for them.

Good to know:
- While the app is in "Testing", Google signs you out of CYT about once a
  week. CYT will tell you; run `cyt connect youtube` and it carries on with
  anything that was waiting.
- **Until Google audits the project, every video CYT uploads is locked
  private for good** and can't be made public later. Use throwaway clips
  until then. To lift it, fill in the
  [YouTube API Services audit form](https://support.google.com/youtube/contact/yt_api_form)
  (describe it as a personal tool that uploads your own clips to your own
  channel). Once approved, open `%USERPROFILE%\.cyt\config.json` and set
  `"youtubeAudited": true`.
- Custom thumbnails need a phone-verified channel
  (<https://www.youtube.com/verify>).

## 2. TikTok

1. Go to <https://developers.tiktok.com/>, log in with your TikTok account,
   then **Manage apps → Connect an app**.
2. Fill in the app details: name `CYT`, an icon, a short description, and
   these links (they work once step 3 is done):
   - Terms of Service: `https://bodrid.github.io/CYT/terms.html`
   - Privacy Policy: `https://bodrid.github.io/CYT/privacy.html`
   - Platform: **Desktop**.
3. **Add products:**
   - **Login Kit**. Desktop redirect URI: `http://127.0.0.1:8977/callback/tiktok`
   - **Content Posting API**. Turn on **Direct Post**.
4. **Scopes:** `user.info.basic`, `video.upload`, `video.publish`.
5. **Sandbox:** create a sandbox and add your TikTok account as a target
   user. Use the sandbox **Client key** and **Client secret** in `cyt setup`
   to start.
6. When it works, **submit the app for review** to move to production, and
   re-run `cyt setup` with the production keys.

Good to know:
- **Drafts mode** (the default) works before any audit: clips land in your
  TikTok inbox and you tap Post with whatever privacy you like.
- **Direct mode** before TikTok's audit only works if your TikTok account is
  set to private, and the posts are private. After the direct-post audit
  passes, set `"tiktokAudited": true` in `config.json`.
- TikTok's API has no scheduling, so scheduled TikTok posts go out on the
  PC's next 5-minute check after their time. If the PC was asleep, they go
  out when it wakes up.

## 3. The privacy and terms pages (GitHub Pages)

Once this branch is merged into `main`: on GitHub, open the repo's
**Settings → Pages → Deploy from a branch → `main` / `/docs`** and save.
After a minute the pages are live at `https://bodrid.github.io/CYT/`.

## 4. Install on each PC

In PowerShell:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
# close and reopen PowerShell, then:
cd $HOME
git clone https://github.com/Bodrid/CYT.git
cd CYT
npm link          # makes the "cyt" command available everywhere
cyt setup         # paste the 4 keys; creates the scheduler and the Claude skill
cyt connect youtube
cyt connect tiktok
```

`cyt setup` creates a hidden Windows scheduled task, **CYT run-due**, that
checks for due posts every 5 minutes while you're signed in. It also installs
the `post-clips` skill for Claude Code.

**Try it:** in Claude Code, say "post `C:\Clips\test.mp4` to YouTube as a
private test, title 'cyt test'". Then run `cyt serve` to see the page.

## Where things live

- `%USERPROFILE%\.cyt\config.json`: app keys and the two `...Audited` flags.
- `%USERPROFILE%\.cyt\tokens.json`: sign-ins. Never share or commit it.
- `%USERPROFILE%\.cyt\queue.json`: posts and history.
- `%USERPROFILE%\.cyt\errors.log`: anything that crashed.

To update: `cd $HOME\CYT; git pull; cyt setup` (press Enter to keep your
keys).
