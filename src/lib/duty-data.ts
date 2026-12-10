/** TASK-01B: what the Duties pages need for an assigner (D-6): departments, the picker and link choices. */
import type { Actor } from "./auth/policy";
import { assignDepartments, departmentTeachers, type Departments } from "./duty-store";
import { taskContext, type TaskContext } from "./task-store";

export interface AssignerContext {
  depts: Departments; tc: TaskContext;
  departments: { id: number; label: string }[];
  teachers: Awaited<ReturnType<typeof departmentTeachers>>;
  leave: { teacherId: number; firstDate: string; lastDate: string }[];
}

export async function assignerContext(actor: Actor): Promise<AssignerContext> {
  const depts = assignDepartments(actor);
  const tc = await taskContext({ ...actor, teacherId: null });
  const departments = tc.data.departments.filter(d => depts === "all" || depts.includes(d.id)).map(d => ({ id: d.id, label: `${d.code} · ${d.name}` }));
  const teachers = await departmentTeachers(depts);
  const leave = (tc.ctx.leave ?? []).map(l => ({ teacherId: l.teacherId, firstDate: l.firstDate, lastDate: l.lastDate }));
  return { depts, tc, departments, teachers, leave };
}
