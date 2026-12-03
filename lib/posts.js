// Pure post logic: parsing, validation with defaults, what's due, crash recovery.
const path = require('path');
const crypto = require('crypto');

const PLATFORMS = ['youtube', 'tiktok'];
const NAMES = { youtube: 'YouTube', tiktok: 'TikTok' };
const VIDEO_EXT = ['.mp4', '.mov', '.webm'];
const YT_PRIVACY = ['public', 'unlisted', 'private'];
const TT_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
const PUBLISH_AT_MIN_MS = 15 * 60000; // YouTube needs publishAt comfortably in the future

const len = s => [...s].length;

function parseBatch(text) {
  const data = JSON.parse(text.replace(/^﻿/, ''));
  return Array.isArray(data) ? data : [data];
}

function buildCaption(title, tags) {
  const caption = [title, ...tags.map(t => '#' + t.replace(/^#/, '').replace(/\s+/g, ''))].filter(Boolean).join(' ');
  return [...caption].slice(0, 2200).join('');
}

// YouTube counts a tag containing a space as quoted (+2), plus commas between tags.
const tagsLength = tags => tags.reduce((n, t) => n + len(t) + (/\s/.test(t) ? 2 : 0), 0) + Math.max(tags.length - 1, 0);

const fingerprint = (file, stat) => `${path.resolve(file)}|${stat.size}|${stat.mtimeMs}`;

function validatePost(raw, ctx) {
  const errors = [];
  const err = m => errors.push(m);
  const yt = raw.youtube || {};
  const tt = raw.tiktok || {};
  const platforms = raw.platforms ?? PLATFORMS;
  if (!Array.isArray(platforms) || !platforms.length || platforms.some(p => !PLATFORMS.includes(p)))
    err(`platforms must be a list of "youtube" and/or "tiktok"`);
  const on = p => Array.isArray(platforms) && platforms.includes(p);

  const file = raw.file;
  let stat = null;
  if (typeof file !== 'string' || !file) err('file is required');
  else if (!VIDEO_EXT.includes(path.extname(file).toLowerCase())) err(`${file}: clip must be .mp4, .mov or .webm`);
  else if (!(stat = ctx.stat(file))) err(`${file}: file not found`);

  const title = raw.title ?? '';
  const description = raw.description ?? '';
  const tags = raw.tags ?? [];
  if (!Array.isArray(tags) || tags.some(t => typeof t !== 'string')) err('tags must be a list of words');
  if (on('youtube')) {
    if (!title.trim()) err('title is required for YouTube');
    if (len(title) > 100) err(`title is ${len(title)} characters; YouTube allows 100`);
    if (/[<>]/.test(title) || /[<>]/.test(description)) err('YouTube titles and descriptions cannot contain < or >');
    if (len(description) > 5000) err(`description is ${len(description)} characters; YouTube allows 5000`);
    if (Array.isArray(tags) && tagsLength(tags) > 500) err(`tags add up to ${tagsLength(tags)} characters; YouTube allows 500`);
  }

  let at = null;
  if (raw.at != null) {
    const d = new Date(raw.at);
    if (isNaN(d)) err(`at "${raw.at}" is not a date and time`);
    else if (d <= ctx.now) err(`at ${raw.at} must be in the future`);
    else at = d.toISOString();
  }
  if (raw.needsApproval != null && typeof raw.needsApproval !== 'boolean') err('needsApproval must be true or false');

  let youtube = null;
  if (on('youtube')) {
    youtube = {
      privacy: yt.privacy ?? 'public',
      category: String(yt.category ?? '20'),
      madeForKids: yt.madeForKids ?? false,
      playlist: yt.playlist ?? null,
      thumbnail: yt.thumbnail ?? null,
      status: 'queued',
    };
    if (!YT_PRIVACY.includes(youtube.privacy)) err(`youtube.privacy must be one of ${YT_PRIVACY.join(', ')}`);
    if (!/^\d+$/.test(youtube.category)) err('youtube.category must be a number like 20 (Gaming) or 22 (People & Blogs)');
    if (typeof youtube.madeForKids !== 'boolean') err('youtube.madeForKids must be true or false');
    if (youtube.thumbnail) {
      const t = youtube.thumbnail;
      const ts = ctx.stat(t);
      if (!['.jpg', '.jpeg', '.png'].includes(path.extname(t).toLowerCase())) err(`${t}: thumbnail must be .jpg or .png`);
      else if (!ts) err(`${t}: thumbnail not found`);
      else if (ts.size > 2 * 1024 * 1024) err(`${t}: thumbnail must be 2 MB or smaller`);
    }
  }

  let tiktok = null;
  if (on('tiktok')) {
    tiktok = {
      caption: tt.caption ?? buildCaption(title, Array.isArray(tags) ? tags : []),
      mode: tt.mode ?? 'drafts',
      privacy: tt.privacy ?? 'PUBLIC_TO_EVERYONE',
      coverMs: tt.coverMs ?? null,
      status: 'queued',
    };
    if (!['drafts', 'direct'].includes(tiktok.mode)) err('tiktok.mode must be "drafts" or "direct"');
    if (!TT_PRIVACY.includes(tiktok.privacy)) err(`tiktok.privacy must be one of ${TT_PRIVACY.join(', ')}`);
    if (len(tiktok.caption) > 2200) err(`TikTok caption is ${len(tiktok.caption)} characters; TikTok allows 2200`);
    if (!tiktok.caption.trim()) err('TikTok needs a title or tiktok.caption');
    if (tiktok.coverMs != null && !(Number.isInteger(tiktok.coverMs) && tiktok.coverMs >= 0)) err('tiktok.coverMs must be a whole number of milliseconds');
  }

  for (const p of PLATFORMS) if (on(p) && !ctx.connected[p]) err(`${NAMES[p]} isn't connected on this PC: run "cyt connect ${p}"`);

  const fp = stat ? fingerprint(file, stat) : null;
  if (fp) {
    for (const p of PLATFORMS) {
      if (on(p) && ctx.existing.some(e => e.fp === fp && e[p] && e[p].status !== 'failed'))
        err(`${file} is already posted or queued for ${NAMES[p]}`);
    }
  }

  const post = {
    id: crypto.randomUUID().slice(0, 8),
    file: file && path.resolve(file),
    fp,
    createdAt: ctx.now.toISOString(),
    at,
    needsApproval: raw.needsApproval ?? false,
    approvedAt: null,
    title,
    description,
    tags: Array.isArray(tags) ? tags : [],
    youtube,
    tiktok,
  };
  return { post, errors };
}

function duePlatforms(post, now) {
  if (post.needsApproval && !post.approvedAt) return [];
  const at = post.at ? new Date(post.at).getTime() : 0;
  return PLATFORMS.filter(p => {
    if (!post[p] || post[p].status !== 'queued') return false;
    if (at <= now.getTime()) return true;
    return p === 'youtube' && at - now.getTime() > PUBLISH_AT_MIN_MS;
  });
}

function recoverInterrupted(post, isAlive) {
  let changed = false;
  for (const p of PLATFORMS) {
    const s = post[p];
    // Over 2 hours means the claim is stale even if Windows reused the pid.
    const stale = Date.now() - Date.parse(s?.startedAt) > 2 * 3600000;
    if (s && s.status === 'uploading' && (!isAlive(s.pid) || stale)) {
      s.status = 'failed';
      s.error = 'interrupted — check your channel before retrying';
      changed = true;
    }
  }
  return changed;
}

module.exports = { PLATFORMS, NAMES, parseBatch, buildCaption, tagsLength, fingerprint, validatePost, duePlatforms, recoverInterrupted };
