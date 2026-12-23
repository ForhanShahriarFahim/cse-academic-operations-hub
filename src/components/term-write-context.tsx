"use client";

import { createContext, useContext, useState } from "react";
import type { TermWriteContext } from "@/lib/term-context-value";
import { appendTermContext } from "@/lib/term-context-value";
import type { ActionResult } from "@/lib/action-result";
import * as a0 from "@/lib/actions";
import * as a1 from "@/lib/academic-actions";
import * as a2 from "@/lib/time-grid-actions";
import * as a3 from "@/lib/policy-actions";
import * as a4 from "@/lib/commitment-actions";
import * as a5 from "@/lib/publication-review-actions";
import * as a6 from "@/lib/class-change-actions";
import * as a7 from "@/lib/extra-load-claim-actions";
import * as a8 from "@/lib/routine-bulk-actions";
import * as a9 from "@/lib/routine-carry-actions";
import * as a10 from "@/lib/routine-suggestion-actions";
import * as a11 from "@/lib/routine-contacts-actions";
import { setTeacherStatusAction as teacherStatus } from "@/lib/teacher-actions";

const TermScope = createContext<{ value: TermWriteContext; report: (r: ActionResult) => ActionResult } | null>(null);
/** The value comes from the SAME page data as its forms, never the layout's independently loaded term. */
export function TermWriteProvider({value,children}:{value:TermWriteContext;children:React.ReactNode}) {
 const contextKey=`${value.activeTermId}:${value.generation}`;
 const [notice,setNotice]=useState<{contextKey:string;message:string}|null>(null);
 function report(result:ActionResult){if(result.outcome?.kind==='stale'&&/term|context/i.test(result.message))setNotice({contextKey,message:result.message});return result;}
 // A soft refresh can preserve client state. Remount forms when their context
 // changes so A's uncontrolled inputs/undo closures cannot adopt B's token.
 return <TermScope.Provider key={contextKey} value={{value,report}}>{notice?.contextKey===contextKey&&<div role="alert" className="no-print mb-4 rounded-md border border-[var(--color-clay)]/40 bg-[var(--color-clay)]/5 p-4 text-sm"><p>{notice.message}</p><button type="button" onClick={()=>location.reload()} className="mt-2 font-semibold underline">Refresh active workspace</button></div>}{children}</TermScope.Provider>;
}
export function useTermActions(){
 const scope=useContext(TermScope);const context=scope?.value;
 const report=<T extends ActionResult,>(result:T): T => { scope?.report(result); return result; };
 return {
  createMeetingAction: (formData: Parameters<typeof a0.createMeetingAction>[0]) => a0.createMeetingAction(formData, context).then(report),
  moveMeetingAction: (meetingId: Parameters<typeof a0.moveMeetingAction>[0], dayOfWeek: Parameters<typeof a0.moveMeetingAction>[1], startMinutes: Parameters<typeof a0.moveMeetingAction>[2], endMinutes: Parameters<typeof a0.moveMeetingAction>[3], expectedRevision: Parameters<typeof a0.moveMeetingAction>[4], intent?: Parameters<typeof a0.moveMeetingAction>[6]) => a0.moveMeetingAction(meetingId, dayOfWeek, startMinutes, endMinutes, expectedRevision, context, intent).then(report),
  updateMeetingAction: (meetingId: Parameters<typeof a0.updateMeetingAction>[0], update: Parameters<typeof a0.updateMeetingAction>[1], expectedRevision: Parameters<typeof a0.updateMeetingAction>[2], intent?: Parameters<typeof a0.updateMeetingAction>[4]) => a0.updateMeetingAction(meetingId, update, expectedRevision, context, intent).then(report),
  deleteMeetingAction: (meetingId: Parameters<typeof a0.deleteMeetingAction>[0], expectedRevision: Parameters<typeof a0.deleteMeetingAction>[1]) => a0.deleteMeetingAction(meetingId, expectedRevision, context).then(report),
  copyRoutinePatternAction: (input: Parameters<typeof a8.copyRoutinePatternAction>[0]) => a8.copyRoutinePatternAction(input, context).then(report),
  bulkMoveMeetingsAction: (input: Parameters<typeof a8.bulkMoveMeetingsAction>[0]) => a8.bulkMoveMeetingsAction(input, context).then(report),
  undoCopiedMeetingsAction: (input: Parameters<typeof a8.undoCopiedMeetingsAction>[0]) => a8.undoCopiedMeetingsAction(input, context).then(report),
  carryClassTimesAction: (input: Parameters<typeof a9.carryClassTimesAction>[0]) => a9.carryClassTimesAction(input, context).then(report),
  undoCarryAction: (copyId: number) => a9.undoCarryAction(copyId, context).then(report),
  createExternalAction: (formData: FormData) => a4.createExternalAction(formData, context).then(report),
  editExternalAction: (id: number, formData: FormData) => a4.editExternalAction(id, formData, context).then(report),
  verifyExternalAction: (id: number, formData: FormData) => a4.verifyExternalAction(id, formData, context).then(report),
  returnExternalAction: (id: number, formData: FormData) => a4.returnExternalAction(id, formData, context).then(report),
  archiveExternalAction: (id: number, formData: FormData) => a4.archiveExternalAction(id, formData, context).then(report),
  reactivateExternalAction: (id: number, formData: FormData) => a4.reactivateExternalAction(id, formData, context).then(report),
  deleteExternalAction: (id: Parameters<typeof a0.deleteExternalAction>[0]) => a0.deleteExternalAction(id, context).then(report),
  submitRoutineRequestAction: (changeSummary: string, options?: { includePublicContacts?: boolean }) => a5.submitRoutineRequestAction(changeSummary, context, options).then(report),
  decideRoutineRequestAction: (requestId: number, decision: a5.RoutineDecision) => a5.decideRoutineRequestAction(requestId, decision, context).then(report),
  publishRoutineRequestAction: (requestId: number, page: { fingerprint: string; expectedLatestVersionId: number | null }) => a5.publishRoutineRequestAction(requestId, page, context).then(report),
  saveRoutineContactsAction: (input: Parameters<typeof a11.saveRoutineContactsAction>[0]) => a11.saveRoutineContactsAction(input, context).then(report),
  updateAcademicPolicyAction: (formData: Parameters<typeof a1.updateAcademicPolicyAction>[0]) => a1.updateAcademicPolicyAction(formData, context).then(report),
  previewPolicyChangeAction: (formData: FormData) => a3.previewPolicyChangeAction(formData, context).then(report),
  proposePolicyChangeAction: (formData: FormData) => a3.proposePolicyChangeAction(formData, context).then(report),
  decidePolicyChangeAction: (versionId: number, decision: a3.PolicyDecision) => a3.decidePolicyChangeAction(versionId, decision, context).then(report),
  createExtraLoadClassAction: (formData: Parameters<typeof a1.createExtraLoadClassAction>[0]) => a1.createExtraLoadClassAction(formData, context).then(report),
  deleteExtraLoadClassAction: (id: Parameters<typeof a1.deleteExtraLoadClassAction>[0]) => a1.deleteExtraLoadClassAction(id, context).then(report),
  createManualTopSheetRowAction: (formData: Parameters<typeof a1.createManualTopSheetRowAction>[0]) => a1.createManualTopSheetRowAction(formData, context).then(report),
  deleteManualTopSheetRowAction: (id: Parameters<typeof a1.deleteManualTopSheetRowAction>[0]) => a1.deleteManualTopSheetRowAction(id, context).then(report),
  submitRecordedClaimAction: (input: Parameters<typeof a7.submitRecordedClaimAction>[0]) => a7.submitRecordedClaimAction(input, context).then(report),
  submitManualClaimAction: (input: Parameters<typeof a7.submitManualClaimAction>[0]) => a7.submitManualClaimAction(input, context).then(report),
  withdrawClaimAction: (claimId: number, note?: string | null) => a7.withdrawClaimAction(claimId, note, context).then(report),
  decideClaimAction: (claimId: number, decision: a7.ClaimDecisionInput) => a7.decideClaimAction(claimId, decision, context).then(report),
  upsertStudentAction: (formData: Parameters<typeof a1.upsertStudentAction>[0]) => a1.upsertStudentAction(formData, context).then(report),
  importStudentCsvAction: (formData: Parameters<typeof a1.importStudentCsvAction>[0]) => a1.importStudentCsvAction(formData, context).then(report),
  deactivateStudentAction: (studentId: Parameters<typeof a1.deactivateStudentAction>[0], teachingGroupId: Parameters<typeof a1.deactivateStudentAction>[1]) => a1.deactivateStudentAction(studentId, teachingGroupId, context).then(report),
  createAttendanceSessionAction: (formData: Parameters<typeof a1.createAttendanceSessionAction>[0]) => a1.createAttendanceSessionAction(formData, context).then(report),
  saveAttendanceAction: (sessionId: number, values: Parameters<typeof a1.saveAttendanceAction>[1], revision: number) => a1.saveAttendanceAction(sessionId, values, revision, context).then(report),
  deleteAttendanceSessionAction: (id: number, revision: number) => a1.deleteAttendanceSessionAction(id, revision, context).then(report),
  changeAttendanceSessionAction: (sessionId: number, input: Parameters<typeof a1.changeAttendanceSessionAction>[1]) => a1.changeAttendanceSessionAction(sessionId, input, context).then(report),
  changeAttendanceDetailsAction: (sessionId: number, input: Parameters<typeof a1.changeAttendanceDetailsAction>[1]) => a1.changeAttendanceDetailsAction(sessionId, input, context).then(report),
  lockSubmittedAttendanceAction: (teachingGroupId: number, sessionIds: number[], note: string | null) => a1.lockSubmittedAttendanceAction(teachingGroupId, sessionIds, note, context).then(report),
  placeSuggestionsAction: (input: Parameters<typeof a10.placeSuggestionsAction>[0]) => a10.placeSuggestionsAction(input, context).then(report),
  undoSuggestionsAction: (setId: number) => a10.undoSuggestionsAction(setId, context).then(report),
  savePatternAction: (input: Parameters<typeof a2.savePatternAction>[0]) => a2.savePatternAction(input, context).then(report),
  deletePatternAction: (patternId: Parameters<typeof a2.deletePatternAction>[0], expectedUpdatedAt: Parameters<typeof a2.deletePatternAction>[1]) => a2.deletePatternAction(patternId, expectedUpdatedAt, context).then(report),
  setDayPlanAction: (input: Parameters<typeof a2.setDayPlanAction>[0]) => a2.setDayPlanAction(input, context).then(report),
  removeExceptionAction: (planId: Parameters<typeof a2.removeExceptionAction>[0], expectedUpdatedAt: Parameters<typeof a2.removeExceptionAction>[1]) => a2.removeExceptionAction(planId, expectedUpdatedAt, context).then(report),
  copyGridFromTermAction: (sourceTermId: Parameters<typeof a2.copyGridFromTermAction>[0], expectedPatternCount: Parameters<typeof a2.copyGridFromTermAction>[1]) => a2.copyGridFromTermAction(sourceTermId, expectedPatternCount, context).then(report),
  recordClassChangeAction: (raw: Record<string, unknown>) => a6.recordClassChangeAction(raw, context).then(report),
  withdrawClassChangeAction: (changeId: number, reason: string) => a6.withdrawClassChangeAction(changeId, reason, context).then(report),
  setTeacherStatusAction: (previous:ActionResult|null,form:FormData)=>teacherStatus(previous,context?appendTermContext(form,context):form).then(report),
 };
}
