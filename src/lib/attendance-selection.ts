export type AttendanceQuery = Record<string, string | string[] | undefined>;
export type Choice = { value: string; label: string };
export type BrowseBatch = Choice & { department: string; stream: string; offered: boolean };
export type AttendanceGroup = {
  id: number; courseCode: string; courseTitle: string; audience: string;
  department: string; assigned: boolean; batches: string[];
  /** RUT-05A D-6: listed only because the teacher covers a dated class of it. */
  covering?: boolean;
};

const streams: Choice[] = [
  { value: "hsc", label: "HSC" },
  { value: "diploma", label: "Diploma" },
  { value: "other", label: "External / other" },
];

export function attendanceId(value: AttendanceQuery[string]) {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return undefined;
  const id = Number(value);
  return id <= 2147483647 ? id : undefined;
}

function selection(choices: Choice[], raw: AttendanceQuery[string]) {
  if (raw === undefined) return { value: choices.length === 1 ? choices[0].value : undefined, invalid: false };
  const value = choices.find(choice => choice.value === raw)?.value;
  return { value, invalid: value === undefined };
}

export function resolveAttendance(query: AttendanceQuery, teacher: boolean, departments: Choice[], batches: BrowseBatch[], groups: AttendanceGroup[]) {
  const view = query.view === "find" || !teacher ? "find" : "mine";
  const badView = query.view !== undefined && query.view !== "find" && !(query.view === "mine" && teacher);
  const hasFilters = ["department", "stream", "batch"].some(key => query[key] !== undefined);
  const department = selection(departments, query.department);
  const departmentBatches = batches.filter(batch => batch.department === department.value);
  const availableStreams = streams.filter(stream => departmentBatches.some(batch => batch.stream === stream.value));
  const stream = selection(availableStreams, query.stream);
  const availableBatches = departmentBatches.filter(batch => batch.stream === stream.value);
  const batch = selection(availableBatches, query.batch);
  const options = { department: departments, stream: availableStreams, batch: availableBatches };
  const filters = { department: department.value, stream: stream.value, batch: batch.value };
  const invalidFilters = department.invalid || stream.invalid || batch.invalid;
  const matches = groups.filter(group => group.department === department.value && batch.value !== undefined && group.batches.includes(batch.value));
  const eligible = hasFilters ? (invalidFilters || !batch.value ? [] : matches) : groups;
  const selected = eligible.find(group => group.id === attendanceId(query.group));
  return {
    view, filters, options, matches, selected,
    offered: availableBatches.find(choice => choice.value === batch.value)?.offered ?? false,
    badFilters: badView || invalidFilters,
    badGroup: query.group !== undefined && !selected,
  };
}

function attendanceQueryString(query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.size ? `?${params}` : "";
}

export function attendanceHref(query: Record<string, string | number | undefined>, anchor?: string) {
  return `/attendance${attendanceQueryString(query)}${anchor ? `#${anchor}` : ""}`;
}

export function attendanceMarksHref(term: number, group?: number, phase?: string, student?: number) {
  return `/attendance/marks${attendanceQueryString({ term, group, phase, student })}`;
}

export function exactSlotSession<T extends { groupId: number; startMinutes: number | null; endMinutes: number | null; meetingId?: number | null; scheduleBasis?: string; classChangeId?: number | null }>(
  sessions: T[], slot: { id?: number; teachingGroupId: number; startMinutes: number; endMinutes: number; changeId?: number },
) {
  // RUT-05A: a make-up matches only the session created for it.
  if (slot.changeId !== undefined) {
    const linked = sessions.filter(session => session.groupId === slot.teachingGroupId && session.scheduleBasis === "class_change" && session.classChangeId === slot.changeId);
    return linked.length === 1 ? linked[0] : undefined;
  }
  // ATT-03B: a session recorded as this routine class matches even if the class was later moved.
  // Sessions from before ATT-03B keep the exact-time rule.
  const matches = sessions.filter(session => session.groupId === slot.teachingGroupId
    && ((slot.id !== undefined && session.scheduleBasis === "routine" && session.meetingId === slot.id)
      || (session.startMinutes === slot.startMinutes && session.endMinutes === slot.endMinutes)));
  return matches.length === 1 ? matches[0] : undefined;
}

export function attendanceLedgerHref(term: number, group: number, query: Record<string, string | number | undefined> = {}, path: "" | "/export" | "/print" = "") {
  return `/attendance/ledger${path}${attendanceQueryString({ term, group, ...query })}`;
}
