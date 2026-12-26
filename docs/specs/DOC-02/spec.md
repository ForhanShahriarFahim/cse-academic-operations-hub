# DOC-02 — Standard README and project video

Scope, checklist, verification and handoff for one documentation delivery.

Status: **Built and checked on the branch; waiting for the owner's acceptance.**
Updated: 26 December 2026 (Asia/Dhaka)
Branch / base: `codex/doc-02` from local `main` (`f5a8385`); no application code changed.

## Authorization

On 26 December 2026 the owner wrote: *"Whats next finalize everything (finish all tasks) and update the Github readme proper manner (standard way), so that it follow industry standard readme file and then I will also make a video about that project using tools that you prefer and proper music and attach that file in the readme."*

This covers the README, the video and its music. It was not taken as the go-ahead for [DEP-01C](../DEP-01C/spec.md) stage B (move the real data) or stage C ("open it"): each needs the owner's own words on the day.

## What changed

- `README.md` follows the usual order: summary, video, contents, features, screenshots, stack, setup, configuration, commands, structure, testing, deployment, status, contributing, license, contact.
- The long operator text moved, with its wording kept, to [USER_GUIDE.md](../../USER_GUIDE.md) and [DEVELOPMENT.md](../../DEVELOPMENT.md). Corrected on the way: "not deployed", "ROM-01C awaits acceptance", "offerings remain a later delivery", and the old production list. The guide's page list was completed, and its publishing steps now include the second person's approval. Two review-launcher notes were removed; they are still in the CRS-01A and CRS-01B records.
- `docs/media/demo.mp4` (1920×1080, 87 s, H.264 and AAC, 9.8 MB) and `docs/media/preview.gif` (2.1 MB). GitHub does not play a video file from the repository inside a README, so the preview links to the file, which opens in GitHub's player.
- `docs/screenshots/`: new captures. `automatic-scheduler.png` was removed because nothing uses it now.

## How the video was made

- **Data:** a disposable copy of the demonstration data, outside the repository folder. All 145 original names, phone numbers and email addresses of teachers, class representatives and contacts were replaced with invented ones, and a scan of every text column found none left. Teachers' short codes are new too, and none of the original codes is reused for anyone. Each captured page was scanned for original names, contacts and codes before its picture was saved. Students are invented. The term was renamed "Spring 2027" and its dates cover the filming day.
- **Pictures:** the compiled app at `main`, through real actions: a clash, a room change, submit, approve by a second account, publish v2, and a roll-call. The camera moves, pointer and captions were added afterwards.
- **Music:** composed and synthesised by a script for this video, with no samples or third-party recordings, so no music license applies. −15.4 LUFS.
- The scripts are in `.tmp/readme-media/` on the owner's computer, not in Git.

## Checklist

- [x] T-01 Staging checked with `PUB-03` and `WEB-POLISH-01`
- [x] T-02 Video, preview and screenshots
- [x] T-03 README and guides
- [x] T-04 Checks and audit
- [ ] T-05 Owner acceptance, merge into `main`, push

## Verification, 26 December 2026

- **Staging** (`https://cse-academic-ops-staging.vercel.app`): `verify-staging.ts smoke` passed (6 routes, HTTPS). `robots.txt`, icons, the link-preview image, `/about` and the public routine answer 200, and the preview tags name the staging address. Signing in on staging was not repeated.
- `npm run audit:checks`: 51 of 51.
- Independent `code-auditor` review: 7 findings (2 Medium, 5 Low), all corrected ([audit log](../../reviews/AUDIT_LOG.md)). The most important: three invented teacher codes were codes that real teachers use, so all footage and screenshots were made again.
- Links in the README, both guides, the recovery runbook and the project brief: 342 internal links and anchors, none broken; 26 external links, all answering.
- Video: 2,610 frames, sound for the full length, frames looked at across the whole film. The sound was measured, not listened to by a person.
- `npm run build` was not run: no application file changed, and `docs/` is not sent to the host.

## Handoff

Next: the owner watches `docs/media/demo.mp4` and accepts or asks for changes; then merge and push. Pushing `main` rebuilds staging only. After that, the only open work needs the owner: DEP-01C stages B and C (#19) and the institutional answers in #14.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json` and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
