import assert from "node:assert/strict";
import { validTermDate, validateTermFields, validateStartingPolicy, termIdentityKey, POLICY_FIELDS } from "../src/lib/term-records";
import { parseTermWriteContext } from "../src/lib/term-context-value";
import { frozenPublication, frozenRoutineSource } from "../src/lib/term-publication";
import { buildSnapshot } from "../src/lib/serialize";
import { EMPTY_GRID } from "../src/lib/time-grid";

for(const date of ["0001-01-01","2000-02-29","2028-02-29","9999-12-31"])assert.ok(validTermDate(date),date);
for(const date of ["0000-01-01","1900-02-29","2026-02-29","2026-04-31","2026-13-01","26-01-01","2026-01-01T00:00:00Z"])assert.equal(validTermDate(date),false,date);
const fields={name:"  Summer   Term ",academicYear:2027,startDate:"2026-12-01",endDate:"2027-04-30",effectiveFrom:"2027-01-01"};
assert.deepEqual(validateTermFields(fields),{ok:true,fields:{...fields,name:"Summer Term"}});
assert.equal(termIdentityKey(" SUMMER  term",2027),termIdentityKey("summer term",2027));
for(const change of [{name:""},{name:"x".repeat(121)},{academicYear:0},{academicYear:1.5},{endDate:"2026-01-01"},{effectiveFrom:"2027-05-01"}])assert.equal(validateTermFields({...fields,...change}).ok,false);
const policy=Object.fromEntries(POLICY_FIELDS.map(key=>[key,key==="extraClassRate"?"99999999.99":"999.9"]));
assert.ok(validateStartingPolicy(policy).ok);
assert.ok(validateStartingPolicy(Object.fromEntries(POLICY_FIELDS.map(key=>[key,"0"]))).ok);
for(const bad of [""," ","-1","NaN","Infinity","1e2","1.11","1000"])assert.equal(validateStartingPolicy({...policy,theoryCreditHours:bad}).ok,false,bad);
assert.equal(validateStartingPolicy({...policy,extraClassRate:"100000000"}).ok,false);
for(const value of [null,{},"1",{activeTermId:1,generation:0},{activeTermId:1,generation:Infinity},{activeTermId:"1",generation:1}])assert.equal(parseTermWriteContext(value),null);
assert.deepEqual(parseTermWriteContext({activeTermId:1,generation:2}),{activeTermId:1,generation:2});
const duplicateContext=new FormData();duplicateContext.set("_activeTermId","1");duplicateContext.set("_termGeneration","2");duplicateContext.append("_termGeneration","3");assert.equal(parseTermWriteContext(duplicateContext),null);
assert.equal(validateTermFields({...fields,name:new File(["x"],"term.txt")}).ok,false);
const meetingX = {
  id: 1, teachingGroupId: 1, dayOfWeek: 0, startMinutes: 540, endMinutes: 600,
  courseCode: "CSE-1101", courseTitle: "Intro", courseType: "theory", courseCredits: 3,
  requiredRoomCapability: null, owningDepartmentCode: "CSE", deliveryMode: "fixed",
  isException: false, exceptionNote: null, customTimeLabel: null, highlightColor: null, pendingReconciliation: false,
  teachers: [{ id: 1, shortCode: "X", fullName: "Frozen teacher", homeDepartmentCode: "CSE", designation: null, isExternalCse: false, role: "instructor" }],
  rooms: [], audiences: [], externalAudienceLabel: null, externalStudentCount: null,
};
const snapshot=buildSnapshot({term:{id:1,name:"Frozen Summer",academicYear:2026,effectiveFrom:null},versionNumber:2,meetings:[meetingX],batches:[],breaks:[],externals:[],issues:[],timeGrid:EMPTY_GRID,metadata:{teachers:[{shortCode:"X",fullName:"Frozen teacher",designation:null,departmentCode:"CSE",phone:"PRIVATE_PHONE",email:"PRIVATE_EMAIL",status:"active"},{shortCode:"UNSCHED",fullName:"Unscheduled teacher",designation:null,departmentCode:"CSE",phone:"PRIVATE_UNSCHED",email:"PRIVATE_UNSCHED_EMAIL",status:"active"}],courses:[],classRepresentatives:[],queryContacts:[],sourceReconciliations:[]}});
const parsed=frozenPublication({...snapshot,privateRoster:"PRIVATE_ROSTER"},1,2)!;
assert.ok(parsed);assert.equal(JSON.stringify(parsed).includes("PRIVATE_"),false);assert.equal(parsed.metadata.teachers.length,1);assert.equal(parsed.metadata.teachers[0].fullName,"Frozen teacher");
assert.equal(frozenRoutineSource(parsed,null).termName,"Frozen Summer");
const legacy3=frozenPublication({...snapshot,schemaVersion:3,timeGrid:undefined},1,2);assert.ok(legacy3);assert.equal(legacy3.schemaVersion,3);assert.ok(frozenRoutineSource(legacy3,null).timeGrid.patterns.length>0,"schema 3 uses only its frozen breaks and the known legacy layout");
for(const bad of [null,{...snapshot,schemaVersion:2},{...snapshot,term:{...snapshot.term,id:2}},{...snapshot,versionNumber:3},{...snapshot,timeGrid:null},{...snapshot,metadata:{...snapshot.metadata,teachers:[{}]}}])assert.equal(frozenPublication(bad,1,2),null);
const booking = { id: 1, kind: "room_reservation", completenessLevel: "C", counterpartDepartment: "Synthetic OD", teacherId: null,
  teacherShortCode: null, teacherName: null, roomId: 1, roomCode: "SYN-406", courseLabel: null, audienceLabel: null,
  dayOfWeek: 0, startMinutes: 600, endMinutes: 660, credits: null, verificationStatus: "verified", source: "PRIVATE_SOURCE",
  lastVerifiedAt: null, notes: "PRIVATE_NOTES", effectiveFrom: "2026-08-01", effectiveTo: "2026-08-15", carriedFromTermId: 4 };
const v5 = frozenPublication({ ...snapshot, externalCommitments: [booking] }, 1, 2)!;
assert.ok(v5);
assert.equal(frozenRoutineSource(v5, null).externals[0].effectiveTo, "2026-08-15");
assert.equal(JSON.stringify(v5).includes("PRIVATE_"), false);
assert.equal(Object.hasOwn(v5.externalCommitments[0], "carriedFromTermId"), false);
assert.equal(frozenPublication({ ...snapshot, externalCommitments: [{ ...booking, effectiveTo: null }] }, 1, 2), null);
const v4 = frozenPublication({ ...snapshot, schemaVersion: 4, externalCommitments: [booking] }, 1, 2)!;
assert.equal(frozenRoutineSource(v4, null).externals[0].effectiveFrom, undefined);
console.log("SET-01A domain: dates, identity, numeric/blank policy boundaries, strict contexts, frozen projection, redaction and malformed snapshot refusal passed.");
