# DOC-02 — Standard README and project video

Scope, checklist, verification and handoff for one documentation delivery.

Status: **Accepted by the owner ("Accepted, merge and finish everything.", 26 December 2026).**
Updated: 26 December 2026 (Asia/Dhaka)
Branch / base: `codex/doc-02` from local `main` (`f5a8385`). The only application change is one word in the descriptions of three public pages.

## Authorization

On 26 December 2026 the owner wrote: *"Whats next finalize everything (finish all tasks) and update the Github readme proper manner (standard way), so that it follow industry standard readme file and then I will also make a video about that project using tools that you prefer and proper music and attach that file in the readme."*

This covers the README, the video and its music. It was not taken as the go-ahead for [DEP-01C](../DEP-01C/spec.md) stage B (move the real data) or stage C ("open it"): each needs the owner's own words on the day.

Later the same day the owner asked for an architecture section, project documentation, a fitting project name, the video on YouTube with a link in the README, an animated touch in the README if it looks good, and all GitHub issues finished. The owner gave the channel address, and the agent uploaded the video there from the owner's signed-in browser. "Finish all the GitHub issues" was again not taken as the go-ahead for DEP-01C stage B or C.

## What changed

- `README.md` follows the usual order: summary, video, contents, features, screenshots, stack, setup, configuration, commands, structure, testing, deployment, status, contributing, license, contact.
- The long operator text moved, with its wording kept, to [USER_GUIDE.md](../../USER_GUIDE.md) and [DEVELOPMENT.md](../../DEVELOPMENT.md). Corrected on the way: "not deployed", "ROM-01C awaits acceptance", "offerings remain a later delivery", and the old production list. The guide's page list was completed, and its publishing steps now include the second person's approval. Two review-launcher notes were removed; they are still in the CRS-01A and CRS-01B records.
- `docs/media/demo.mp4` (1920×1080, 87 s, H.264 and AAC, 9.8 MB) and `docs/media/preview.gif` (2.1 MB). GitHub does not play a video file from the repository inside a README, so the preview links to the file, which opens in GitHub's player.
- `docs/screenshots/`: new captures. `automatic-scheduler.png` was removed because nothing uses it now.
- **Name:** "Pundra Academic Operations Portal", the name the website and the video already used. The README said "CSE Academic Operations Hub" and three page descriptions said "CSE Academic Operations Portal"; both now match. The repository address stays `cse-academic-operations-hub`, because the video and existing links show it.
- **Architecture:** a section with a diagram in the README, and [OVERVIEW.md](../../architecture/OVERVIEW.md) with the layers, one saved change and one publication.
- **Animated header:** `docs/media/header.svg` (4.8 KB). It uses no script or outside file, and stands still for people who ask their device for less motion.
- **YouTube:** <https://youtu.be/Y6Wc3Ybfma8>, Unlisted. The text and settings are in [YOUTUBE.md](../../media/YOUTUBE.md). The README links there; GitHub does not allow an embedded player in a README.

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
- [x] T-04b Name, architecture, animated header, YouTube; checked and reviewed again
- [x] T-05 Owner acceptance; merge into `main` and push authorized by the same reply

## Verification, 26 December 2026

- **Staging** (`https://cse-academic-ops-staging.vercel.app`): `verify-staging.ts smoke` passed (6 routes, HTTPS). `robots.txt`, icons, the link-preview image, `/about` and the public routine answer 200, and the preview tags name the staging address. Signing in on staging was not repeated.
- `npm run audit:checks`: 51 of 51.
- Independent `code-auditor` review: 7 findings (2 Medium, 5 Low), all corrected ([audit log](../../reviews/AUDIT_LOG.md)). The most important: three invented teacher codes were codes that real teachers use, so all footage and screenshots were made again.
- Links in the README, both guides, the recovery runbook and the project brief: 342 internal links and anchors, none broken; 26 external links, all answering.
- Video: 2,610 frames, sound for the full length, frames looked at across the whole film. The sound was measured, not listened to by a person.
- `npm run build` was not run for the first commit: no application file had changed.

**Second part (name, architecture, header, YouTube), same day:**

- `npm run audit:checks`: 51 of 51. Production build: passed, 165 lists, 2,741 files, no private file. `review-web-polish-01.ts` on that build: passed, no accessibility violations.
- Independent `code-auditor` review: 6 findings (1 Medium, 5 Low), all sentences in the documents, all corrected ([audit log](../../reviews/AUDIT_LOG.md)). The documents changed after the build; the application did not.
- All four diagrams were drawn with Mermaid 11. One would have failed on GitHub because of a semicolon; it was corrected. 376 internal links, none broken.
- The header was looked at in Edge at five moments of the animation, and once as an image, the way GitHub shows it. It has not been seen on GitHub itself yet.
- The YouTube link answers without signing in, with the right title and thumbnail.

## Handoff

The owner replied "Accepted, merge and finish everything." to the question whether to merge into `main`, push and update the roadmap issue (#16). This is not the go-ahead for DEP-01C stage B or C, which was named separately in the same message. Pushing `main` rebuilds staging only. After that, the only open work needs the owner: DEP-01C stages B and C (#19) and the institutional answers in #14.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json` and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
