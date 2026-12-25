"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { FieldError, TextField, ResultNotice, buttonClass, inputClass } from "@/components/account/form-bits";
import { useConfirm } from "@/components/confirm-dialog";
import { saveBatchAction, type BatchResult } from "@/lib/batch-actions";
import type { BatchRecord, BatchEvidence } from "@/lib/batch-store";
import type { TermWriteContext } from "@/lib/term-context-value";
import { countLabel, type CountStatus } from "@/lib/batch-records";

type Current={semester:number;studentCount:number|null;countSource?:string|null;countStatus:CountStatus;revision:number};
type Props={mode:"identity"|"placement"|"count"|"lifecycle";record?:BatchRecord;current?:Current|null;context?:TermWriteContext|null;generation?:number;termName?:string;evidence?:BatchEvidence|null;fingerprints?:Record<string,string>};
const labels:Record<string,string>={deactivate:"Deactivate",reactivate:"Reactivate",graduate:"Graduate",restore:"Restore cohort",delete:"Delete unused mistake",estimate:"Save estimate",verify:"Confirm count",unverify:"Return to unverified",unknown:"Set unknown"};
const referenceNames:Record<string,string>={placements:"placements",offerings:"course offerings",groupLinks:"teaching group links",meetings:"classes",homeStudents:"home-cohort student records",enrollments:"enrollments",representatives:"class representatives",windows:"teaching windows",dayPlans:"day plans"};
export function BatchForm({mode,record,current,context,generation,termName,evidence,fingerprints}:Props){
  const router=useRouter(),summary=useRef<HTMLDivElement>(null),streamId=useId(),[ask,dialog]=useConfirm();
  const initialCommand=mode==="identity"?"identity":mode==="placement"?"placement":mode==="count"?"estimate":record?.status==="inactive"?"reactivate":record?.status==="graduated"?"restore":"deactivate";
  const [draft,setDraft]=useState({stream:record?.stream??"HSC",label:record?.label??"",intake:record?.intake??"",sortOrder:String(record?.sortOrder??0),reason:"",semester:String(current?.semester??1),studentCount:current?.studentCount==null?"":String(current.studentCount),countSource:current?.countSource??"",confirmation:"",command:initialCommand});
  const [ack,setAck]=useState(false),[submission,setSubmission]=useState(0),[reviewSignature,setReviewSignature]=useState(""),[answeredCommand,setAnsweredCommand]=useState("");
  const [result,action,pending]=useActionState<BatchResult|null,FormData>(async(prev,form)=>{
    setSubmission(v=>v+1);const next=await saveBatchAction(prev,form);setReviewSignature(JSON.stringify(draft));setAnsweredCommand(draft.command);
    if(next.ok){const id=next.outcome?.kind==="success"?next.outcome.entityId:record?.id;router.push(draft.command==="delete"?`/batches?done=${encodeURIComponent(next.message)}`:`/batches/${id}?done=${encodeURIComponent(next.message)}`);router.refresh();}else setAck(false);
    return next;
  },null);
  useEffect(()=>{if(result&&!result.ok)summary.current?.focus();},[result]);
  const change=(key:keyof typeof draft,value:string)=>{setDraft(d=>({...d,[key]:value}));setAck(false);};
  const errors=(key:string)=>result?.outcome?.kind==="validation"?result.outcome.fieldErrors[key]??[]:[];
  const field=(key:keyof typeof draft,label:string,hint?:string,type="text")=><TextField name={key} label={label} hint={hint} type={type} value={draft[key]} onChange={e=>change(key,e.target.value)} errors={errors(key)} autoComplete="off"/>;
  const isReview=mode==="count"||mode==="lifecycle";
  const reviewed=mode==="lifecycle"||reviewSignature===JSON.stringify(draft)&&!!result?.fingerprint;
  const available=record?.status==="active"?["deactivate","graduate",...(record.isDraft?["delete"]:[])]:record?.status==="inactive"?["reactivate","graduate",...(record.isDraft?["delete"]:[])]:["restore"];
  const reviewEvidence=result?.evidence??evidence;
  const streamErrors=errors("stream");
  const streamDescribed=[streamErrors.length?`${streamId}-error`:null,`${streamId}-hint`].filter(Boolean).join(" ");
  // The answer to one action must not be sent with another.
  const answered=(mode==="lifecycle"?answeredCommand===draft.command:reviewed)?result?.fingerprint:undefined;
  // The dialog stays outside the form: a refused save replaces the form, and must not close an open question.
  return <><form key={submission} action={action} noValidate className="ruled grid min-w-0 gap-5 rounded-lg bg-sheet p-4 sm:p-5">
    <input type="hidden" name="batchId" value={record?.id??""}/><input type="hidden" name="revision" value={record?.revision??""}/><input type="hidden" name="placementRevision" value={current?.revision??""}/>
    <input type="hidden" name="generation" value={generation??""}/><input type="hidden" name="fingerprint" value={answered??(mode==="lifecycle"?fingerprints?.[draft.command]:"")??""}/>
    {context&&<><input type="hidden" name="_activeTermId" value={context.activeTermId}/><input type="hidden" name="_termGeneration" value={context.generation}/></>}
    <div ref={summary} tabIndex={-1} className="min-w-0 outline-none" aria-live="polite"><ResultNotice result={result}/>{result?.issues&&<ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{result.issues.map((i,n)=><li key={n}>{i.detail}</li>)}</ul>}{result?.outcome?.kind==="stale"&&<p className="mt-3"><button type="button" className={buttonClass.secondary} onClick={async()=>{if(await ask({title:"Reload the latest record?",body:"The values you entered here are discarded.",confirmLabel:"Discard and reload"}))location.reload();}}>Reload latest</button></p>}</div>
    <fieldset disabled={pending} className="grid min-w-0 gap-5"><legend className="mb-4 font-display text-lg font-semibold">{mode==="identity"?"Cohort identity":mode==="placement"?`Placement in ${termName}`:mode==="count"?`Count for ${termName}`:"Cohort lifecycle"}</legend>
      {mode==="identity"?<><input type="hidden" name="command" value="identity"/><div className="grid min-w-0 items-start gap-4 sm:grid-cols-2"><div className="grid content-start gap-1.5 text-[13.5px]"><label htmlFor={streamId} className="font-semibold">Stream</label><select id={streamId} name="stream" aria-invalid={streamErrors.length?true:undefined} aria-describedby={streamDescribed} className={inputClass} value={draft.stream} onChange={e=>change("stream",e.target.value)}><option value="HSC">HSC</option><option value="DIPLOMA">Diploma</option></select><FieldError id={`${streamId}-error`} messages={streamErrors}/><p id={`${streamId}-hint`} className="text-[12.5px] text-muted">A used cohort’s stream is protected.</p></div>{field("label","Batch label","1–40 characters, including the suffix.")}{field("intake","Intake (optional)")}{field("sortOrder","Sort order","Signed whole number.","number")}</div></>:mode==="placement"?<><input type="hidden" name="command" value="placement"/>{field("semester","Curriculum semester","A whole number from 1 to 8.","number")}<p className="rounded bg-gold-tint p-3 text-sm">This records one semester in {termName}. It does not create offerings, enrollments or classes. The count is maintained separately.</p></>:<>
        <label className="grid gap-1.5 text-sm">Action<select aria-label="Action" name="command" className={inputClass} value={draft.command} onChange={e=>change("command",e.target.value)}>{(mode==="count"?["estimate","verify","unverify","unknown"]:available).map(command=><option key={command} value={command}>{labels[command]}</option>)}</select></label>
        {mode==="count"?<><p className="text-sm">Stored now: <strong>{current?.studentCount!=null?`${current.studentCount} · `:""}{countLabel(current?.countStatus)}</strong></p>{field("studentCount","Number of students","Blank means unknown. Zero is an explicit count.","number")}{field("countSource","Source or reference","Up to 300 characters; do not include names or private details.")}<p className="text-sm text-muted">Only {termName} changes. Earlier terms and published versions retain their values. Confirmation records the signed-in administrator and server time.</p></>:<><p className="rounded bg-gold-tint p-3 text-sm">Graduation is a cohort planning disposition. It does not certify degrees or change student records. Deactivation suspends new placement; it is not a term-specific hold.</p>{reviewEvidence&&<div><h2 className="font-semibold">Current reference review</h2><p className="mt-1 text-sm">{Object.entries(reviewEvidence.totals).map(([key,n])=>`${n} ${referenceNames[key]??key}`).join(" · ")}. {reviewEvidence.snapshots} saved snapshot reference(s).</p>{["deactivate","graduate"].includes(draft.command)&&<ul className="mt-3 space-y-2 text-sm">{reviewEvidence.references.filter(r=>r.blocksLifecycle).map(r=><li key={r.key}><Link className="underline" href={r.href}>{r.term}</Link> · {r.detail}</li>)}</ul>}</div>}{field("confirmation","Type the cohort identity",`${record?.stream}-${record?.label}`)}</>}
      </>}
      {field("reason","Reason","1–300 characters; do not include private student data.")}
      {mode==="count"&&reviewed&&result?.impact&&<div className="rounded border border-[var(--color-line)] bg-wash p-3"><h2 className="font-semibold">Draft room-fit impact</h2>{!result.impact.length?<p className="text-sm">No linked teaching groups in this term.</p>:<ul className="mt-2 space-y-3 text-sm">{result.impact.map(g=><li key={g.groupId}>Group #{g.groupId}: {g.total==null?`unknown total; known subtotal ${g.knownSubtotal}`:g.total} · {g.verified?"Count evidence verified":"Fit remains unverified"}{g.rooms.map((r,i)=><p key={`${r.roomId}-${r.meetingId}-${i}`}>{r.code} · {r.capacity??"unknown"} seats · {r.overCapacity?"Capacity exceeded — publication blocked":"Bookings retained; validation rechecked"}</p>)}</li>)}</ul>}<p className="mt-2 text-xs">No meeting is moved and no publication is changed.</p></div>}
      {isReview&&reviewed&&<label className="flex items-start gap-3 text-sm"><input className="mt-1 h-4 w-4 shrink-0" type="checkbox" name="acknowledge" checked={ack} onChange={e=>setAck(e.target.checked)}/><span>I reviewed this impact and confirm the selected {mode==="count"?"term-specific count":"cohort status"} change.</span></label>}
      <div className="flex flex-wrap items-center justify-end gap-3"><Link className={buttonClass.secondary} href={record?`/batches/${record.id}`:"/batches"}>Cancel</Link><button className={buttonClass.primary} type="submit" disabled={pending||(isReview&&reviewed&&!ack)}>{pending?"Saving…":mode==="count"&&!reviewed?"Review count impact":mode==="identity"?(record?"Save identity":"Add batch"):mode==="placement"?"Save placement":mode==="count"?labels[draft.command]:`Confirm ${labels[draft.command]?.toLowerCase()??"change"}`}</button></div>
    </fieldset><span className="sr-only" role="status">{pending?"Saving cohort change…":""}</span>
  </form>{dialog}</>;
}
