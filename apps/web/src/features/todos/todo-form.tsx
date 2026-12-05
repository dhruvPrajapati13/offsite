"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { PRIORITIES, PRIORITY_LABELS, todoSchema, type TodoInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useProjectAssignees } from "@/features/projects/api";
import { todosBase, useInvalidateTodos, type TodoDetail } from "./api";

interface Props {
  open: boolean;
  onClose: () => void;
  projectId: string;
  todo?: TodoDetail;
  onSaved?: (t: TodoDetail) => void;
}

/** Create or edit a to-do. Mounts fresh on each open. */
export function TodoFormDrawer(props: Props) {
  return props.open ? <TodoForm {...props} /> : null;
}

function TodoForm({ open, onClose, projectId, todo, onSaved }: Props) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTodos(projectId);
  const assignees = useProjectAssignees(projectId);
  const [files, setFiles] = useState<FileDto[]>([]);
  const form = useForm({
    resolver: zodResolver(todoSchema),
    defaultValues: {
      title: todo?.title ?? "",
      description: todo?.description ?? "",
      assigneeId: todo?.assignee?.id ?? "",
      dueDate: todo?.dueDate ?? "",
      priority: todo?.priority ?? "medium",
    } satisfies TodoInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const team = assignees.data ?? [];
  // Keep a removed/unlisted current assignee selectable so editing doesn't silently drop them.
  const assigneeMissing = todo?.assignee && !team.some((m) => m.memberId === todo.assignee!.id);

  const onSubmit = form.handleSubmit(async () => {
    // Send the raw form values (date as YYYY-MM-DD); the API validates with the same schema.
    const values = { ...form.getValues(), attachmentIds: files.map((f) => f.id) };
    try {
      const saved = await api<TodoDetail>(todo ? `${todosBase(companyId, projectId)}/${todo.id}` : todosBase(companyId, projectId), {
        method: todo ? "PATCH" : "POST",
        body: values,
      });
      await invalidate();
      toast.success(todo ? "To-do updated" : "To-do added");
      onSaved?.(saved);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={todo ? "Edit to-do" : "New to-do"}
      description={todo ? todo.title : "An action item for someone on this project."}
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            {todo ? "Save changes" : "Add to-do"}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="What needs doing" required error={errors.title?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Fix crack in column C4" {...r("title")} />}
        </Field>
        <Field label="Details" error={errors.description?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={3} {...r("description")} />}
        </Field>
        <Field label="Assign to" error={errors.assigneeId?.message} className="col-span-2">
          {(p) => (
            <Select {...p} {...r("assigneeId")}>
              <option value="">Unassigned</option>
              {assigneeMissing && <option value={todo!.assignee!.id}>{todo!.assignee!.name}</option>}
              {team.map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.name} · {m.roleName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Due date" error={errors.dueDate?.message}>
          {(p) => <Input {...p} type="date" {...r("dueDate")} />}
        </Field>
        <Field label="Priority" error={errors.priority?.message}>
          {(p) => (
            <Select {...p} {...r("priority")}>
              {PRIORITIES.map((x) => (
                <option key={x} value={x}>
                  {PRIORITY_LABELS[x]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="col-span-2 space-y-2">
          <p className="text-[13px] font-medium">Photos and files</p>
          {todo && todo.attachments.length > 0 && <AttachmentList files={todo.attachments} size="sm" />}
          <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label={todo ? "Add more" : "Attach photos or files"} />
        </div>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
