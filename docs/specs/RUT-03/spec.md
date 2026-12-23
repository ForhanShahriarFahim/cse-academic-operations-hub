# RUT-03 — the Summer 2026 routine's 13 blockers

Combined specification, sole checklist, verification record and handoff.

Issue: [#3 RUT-03](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/3), closed on GitHub as not planned on 23 December 2026.
Status: **Closed without corrections; accepted on 23 December 2026 and merged into `main`.** Synchronized to GitHub the same day. The term is over (D-1), so the routine stays an unpublished draft. The findings are kept for the next term.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/rut-03` from local `main` (`d665e8f`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026, asked "Shall I start RUT-03 with the inspection, specification and question sheet only?", the owner said **"Start RUT-03"**. That covers this document and the [question sheet](question-sheet.html). It does not cover code, any change to the real database, or publication.

The same day, asked "Is Summer 2026 still running, or do you still need its routine published?", the owner answered **"No, it's over"**. That settles D-1: no correction and no publication. D-2 to D-7 were not decided and are no longer needed for this term.

## Outcome

- **Nothing is corrected.** The Summer 2026 routine keeps its 13 blockers and is never published. Its records stay as they are.
- **The question sheet is now for the next term.** It keeps only the points that will matter again: Saturday times, the use of four rooms, two courses' room needs, the four unknown teachers, joint classes and one contact number. The first version is in `9bc9150`.
- **Issue #3 can close as not needed** at the next GitHub synchronization, if the owner agrees. D-05 stays open only for the points on the sheet.

### What the next term needs

| Step | In the portal today |
|---|---|
| Create the term, move the batches up, set days and periods | Yes ([SET-01A](../SET-01A/spec.md), [BAT-01B](../BAT-01B/spec.md)) |
| Start its courses and class groups from an earlier term | Yes, after review ([CRS-01B](../CRS-01B/spec.md), [CRS-01D](../CRS-01D/spec.md)). Groups with students from other departments are left for manual review: 48 of the 152 in the Summer source |
| Bring in the weekly class times | **No.** They are not carried over from an earlier term, and the only importer reads the Summer 2026 file. Otherwise each class is placed in the Routine builder |
| Approve and publish | Yes, with two different people (F-9) |

The rooms, courses and teachers are shared by all terms, so F-5 to F-8 will affect the next routine too.

## Problem

The imported Summer 2026 routine has 13 blockers, so it cannot be submitted, approved or published. The portal cannot settle them: each one needs a fact from the department ([D-05](../../decisions/INSTITUTIONAL_DECISIONS.md#d-05--routine-source-corrections)).

## Inspected facts (23 December 2026)

The checks used the [checked-in source](../../source/CSE_SUMMER_2026_ROUTINE_V1_6.md), the importer and the portal's own conflict checker, without a database. The official import command, run in memory, gave the same total: 183 classes and 13 blockers. **The real database was not opened.** This document assumes that its routine still equals the import; T-05 checks that.

### The 13 blockers

| # | When | Clash or fault | Cause |
|---|---|---|---|
| 1 | Sat 1:00–1:15 | NB-407: HSC-24B CSE-3200 (SR) and the CE department's reservation | A |
| 2 | Sat 1:00–1:15 | NB-502: HSC-25B CSE-3103 (MRK) and Diploma-22B PHY-1201 (MRA) | A |
| 3 | Sat 1:00–1:15 | NB-503: HSC-22B CSE-4237 (NR) and Diploma-21B BUS-2201 (MAR) | A |
| 4 | Sat 1:00–1:15 | NB-703: HSC-27B BUS-2201 (BNR) and Diploma-19B BUS-3101 (JR/UT) | A |
| 5 | Sat 3:00–3:15 | NB-502: HSC-24B CSE-3203 (MM) and Diploma-18B CSE-3105 (MZI) | A |
| 6 | Sat 2:00–3:00 | NB-408: Diploma-22B CSE-1204 (NH) and Diploma-17B CSE-4206 (RRP) | B |
| 7 | Sat 3:00–4:00 | NB-504: Diploma-22B CSE-1103 (AKS) and Diploma-16B CSE-4251 (HEH) | B |
| 8 | Sat 3:00–4:00 | NB-505: Diploma-21B CSE-1201 (NH) and Diploma-17B CSE-3110 (SR) | B |
| 9 | Sat 4:00–5:00 | NB-406: Diploma-20B CSE-3100 (FSF) and Diploma-17B CSE-4106 (MM) | B |
| 10 | Sat 4:00–5:00 | NB-407: Diploma-19B CSE-2205 (AKS) and Diploma-16B CSE-4252 (HEH) | B |
| 11 | Tue 9:00–10:00 | HSC-27B CSE-2106 (SR) needs a computer lab; NB-608 is not recorded as one | C |
| 12 | Tue 10:00–11:00 | HSC-28B ENG-1202 (APR) is a sessional in NB-508, an ordinary classroom | C |
| 13 | Fri 2:00–3:00 | Diploma-22B ENG-1202 (AAM), the same in NB-508 | C |

- **Cause A, five blockers:** a 15-minute overlap. HSC classes are printed to 1:15 (one to 3:15), while Diploma and CE start on the hour. If those HSC classes end at 1:00 and 3:00, all five go. If only the 1:00 Diploma classes start at 1:15 instead, three go.
- **Cause B, five blockers:** two Diploma classes printed in one room for the whole hour. One of each pair needs another room. For #6 the only free computer lab is NB-505.
- **Cause C, three blockers:** a room rule, not a clash. The room or the rule may be wrong.

### What the import assumed

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Summer 2026 may already be over.** The import sets the term to 1 May–31 October 2026. The source gives only the start of the routine, 14 August, so the end date has no recorded origin. | `seed-summer-2026.ts`; source heading |
| **F-2** | **The four HSC-25B Tuesday classes were placed by the importer.** The source prints them on Friday. The code and the stored note call the new times "approved", but I found no such approval in the repository, and D-05 lists them as unconfirmed. An earlier plan recorded only the rule that HSC runs Saturday–Tuesday, and asked for replacement times. | `source-routine.ts`; retired import plan in `e6c8fae` |
| **F-3** | **Two of those four are marked "HSC + Diploma"** (LAW-3201 and CSE-2206). They may be one joint class with Diploma-19B. The import keeps them as two classes on different days, so the teacher is counted twice. | Source, Friday tables |
| **F-4** | **Returning them to the printed Friday times is not a fix.** That raises the total from 13 to 22, with clashes for JH, MRK and MZI. | Conflict checker |
| **F-5** | **CSE-2106's need for a computer lab is an import rule** given to every CSE sessional. The course is Digital Electronics, and NB-608 already hosts electronics sessionals. | `seed-summer-2026.ts`; source |
| **F-6** | **NB-506 as a computer lab is also an import assumption.** The recorded computer labs are NB-406, 407, 408 and 505. The source uses NB-506 once, for a theory class. | `seed-summer-2026.ts`; brief |
| **F-7** | **The portal cannot allow a sessional in an ordinary classroom.** If ENG-1202 may stay in NB-508, a small code change is needed. | `conflicts.ts`; `course-records.ts` |
| **F-8** | **The four unknown teacher codes do not block publication.** SI has 4 classes, AS 2, MNI 1 and HUH 1. If published now, the code shows without a name and is left out of the teacher list. | `conflicts.ts`; `public-contacts.ts` |
| **F-9** | **Publishing needs two people.** The submitter and the approver must differ, with no exception. The real portal had one account at the last count. | [GOV-01A](../GOV-01A/spec.md) D-2; [DEP-01B2](../DEP-01B2/spec.md) F-1 |
| **F-10** | **The original PDF is not in the repository.** The importer also moved four Diploma Friday 9:00 classes to other batches because of the PDF. The course semesters agree with that correction. | `source-routine.ts`; source, section 3 |

**Smaller gaps in the source:** HSC-23B Sunday 9:00 has a room (NB-501) but no course. HSC-25B CSE-3206 lists two rooms (NB-408/505), and the portal holds both. BUS-3101 has no named teacher for HSC-25B and "JR/UT" for Diploma-19B. The Head's number differs between sections 4 and 6. The Diploma-23B representative is not listed.

**A full solution exists.** With cause A settled by ending times, one class of each cause B pair moved, CSE-2106 needing any lab, and ENG-1202 either in a lab or allowed in a classroom, the checker reports 0 blockers. This only shows that it can be done; it is not a proposal for particular rooms.

## Decisions proposed before D-1 was answered

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **First tell me whether Summer 2026 is still running.** If it is, or if you need it published for the record, continue. If it is over, do not correct it: use the answers on teachers and rooms for the next term's routine, and decide then what happens to #3. | — |
| **D-2** | **Use only written answers from a named person in the department**, recorded with the date. An unanswered question stays open; I do not fill it in. | You answer as coordinator, recorded the same way |
| **D-3** | **Enter the corrections on the portal's own screens**, which check each change and keep its history. Before that: a trial on a disposable copy, a fresh cold backup and your separate go-ahead. | A one-time script; faster for many changes, but new code that writes to the real data |
| **D-4** | **Leave the source file and the importer as they are.** The corrections are listed here. A new development database will still show 13 blockers, which the tests and review data rely on. | Change the importer too |
| **D-5** | **If ENG-1202 may use a classroom, I specify that code change separately** and ask you before building it. | Move both classes to a lab |
| **D-6** | **Treat the HSC-25B Tuesday classes as unconfirmed** until the department answers (F-2, F-3). If the two classes are joint, they become one class for both batches. | Accept the current Tuesday times |
| **D-7** | **Publication is a separate step with its own go-ahead**, after a second person has an account and approves it (F-9). | — |

**Out of scope:** the next term's routine; student counts and room capacity (the source has none); hosting; a push; Google sign-in.

## Acceptance criteria (dropped)

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Each of the 13 blockers has a recorded answer with a name and date. | Answers table in this document |
| AC-02 | On a disposable copy, the answers give 0 blockers. | Conflict checker output |
| AC-03 | Before any real change, the backup equals the source and its hash list, and the real routine is compared with the import. | Script output |
| AC-04 | On the real data, Validation shows 0 blockers. | Validation page |
| AC-05 | A before/after list covers every changed class, and all other classes are the same as before. | Comparison with the backup |
| AC-06 | Each unknown code has the name that the department gave, or is still shown as unknown. | Teacher records |
| AC-07 | The HSC-25B classes match the department's answer, and joint classes exist once. | Routine builder |
| AC-08 | After a separate go-ahead, a second person approves version 1, and the public screen, CSV and print agree with it. | Publication history; comparison |

## Checklist

- [x] **T-01** Inspect and specify; write the question sheet.
- [x] **T-02** Owner decided D-1: the term is over.
- [x] **T-03** Record the outcome and shorten the question sheet.
- [x] **T-04** Owner acceptance, then merge into local `main`.

The earlier T-03–T-07 (corrections, backup and publication) and AC-01–AC-08 were dropped with D-1.

## Recovery

Nothing to recover: no code or data was changed.

## Handoff

On 23 December 2026, asked "Do you accept this RUT-03 record, so I can merge `codex/rut-03` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. No code or real data change. Later that day the owner asked: **"push main and update github also also, sync with GitHub issues as well."** That covers DEP-01B1, DEP-01B2 and RUT-03: `main` is pushed, #3 closed, and #16 and #19 updated. **Next:** the suggested item is preparing the next term's routine, inspection and specification only. It needs the term's name and dates, and the new routine document if there is one: that decides whether an importer or a copy of class times is worth building. Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
