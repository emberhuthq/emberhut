import { Plus } from "lucide-react";
import { useState } from "react";
import type { Goal, Issue, Project } from "@/api/types.ts";
import { Button, Dialog, DialogBody, Input, SegmentedControl, Select, Switch, Textarea, useToast } from "@/design-system/index.ts";
import { fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly Project[];
  goals: readonly Goal[];
  onCreated: (created?: Issue) => void;
}

type TaskSizeChoice = "none" | "S" | "M" | "L";

/** Quick-create modal creating a new task (and optional size/deadline/ultra/brief metadata). */
export function CreateTaskDialog({ open, onOpenChange, projects, goals, onCreated }: CreateTaskDialogProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<string>("none");
  const [goalId, setGoalId] = useState<string>("none");
  const [size, setSize] = useState<TaskSizeChoice>("none");
  const [deadline, setDeadline] = useState("");
  const [ultra, setUltra] = useState(false);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const resetForm = () => {
    setTitle("");
    setProjectId("none");
    setGoalId("none");
    setSize("none");
    setDeadline("");
    setUltra(false);
    setBody("");
  };

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    setSubmitting(true);

    const parsedProject = projectId !== "none" ? Number.parseInt(projectId, 10) : undefined;
    const parsedGoal = goalId !== "none" ? Number.parseInt(goalId, 10) : undefined;
    const projectObj = parsedProject ? projects.find((p) => p.id === parsedProject) : undefined;

    try {
      let createdIssue: Issue | undefined;
      if (client) {
        const res = await client.applySettings({
          taskCreate: cleanTitle,
          ...(parsedProject ? { project: parsedProject } : {}),
          ...(parsedGoal ? { goal: parsedGoal } : {}),
        });
        const newest = res.issues?.find((iss) => iss.title === cleanTitle) ?? res.issues?.[res.issues.length - 1];
        if (newest && (size !== "none" || deadline || ultra || body.trim())) {
          await client.applySettings({
            taskSet: {
              id: newest.id,
              ...(size !== "none" ? { size } : {}),
              ...(deadline ? { deadline } : {}),
              ...(ultra ? { ultra: true } : {}),
              ...(body.trim() ? { body: body.trim() } : {}),
            },
          });
        }
        await store.getState().refreshRoomState();
        createdIssue = newest;
      } else {
        const nextId = Math.floor(220 + Math.random() * 700);
        createdIssue = {
          id: nextId,
          key: `E-${nextId}`,
          title: cleanTitle,
          body: body.trim() || undefined,
          owner: "owner",
          status: "todo",
          section: "not_started",
          pid: parsedProject ?? null,
          project: projectObj?.name ?? null,
          goal: parsedGoal ?? null,
          priority: 2,
          size: size === "none" ? null : size,
          deadline: deadline || null,
          ultra,
          today: false,
          updated: new Date().toISOString(),
        };
      }

      pushToast({ tone: "success", title: "Task created", description: cleanTitle });
      resetForm();
      onOpenChange(false);
      onCreated(createdIssue);
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Could not create task",
        description: err instanceof Error ? err.message : "Failed to save new task.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Task"
      description="Create a tracked task with optional project alignment, size estimate, and Ultra swarm toggle."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={!title.trim() || submitting}
            iconLeft={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => fireAndForget(handleCreate())}
          >
            Create task
          </Button>
        </>
      }
    >
      <DialogBody>
        <Input
          label="Title"
          placeholder="Short, imperative task title…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Project"
            value={projectId}
            onChange={setProjectId}
            options={[{ value: "none", label: "No project" }, ...projects.map((p) => ({ value: String(p.id), label: p.name }))]}
          />
          <Select
            label="Goal"
            value={goalId}
            onChange={setGoalId}
            options={[{ value: "none", label: "No goal" }, ...goals.map((g) => ({ value: String(g.id), label: g.short ?? g.title }))]}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-medium text-[var(--eh-text)]">Estimated size</span>
            <SegmentedControl
              size="sm"
              fullWidth
              aria-label="Task size"
              value={size}
              onChange={setSize}
              options={[
                { value: "none", label: "Unset" },
                { value: "S", label: "S" },
                { value: "M", label: "M" },
                { value: "L", label: "L" },
              ]}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="create-task-deadline" className="text-[12.5px] font-medium text-[var(--eh-text)]">
              Target deadline
            </label>
            <input
              id="create-task-deadline"
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="h-9 rounded-[9px] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-2.5 text-[13px] text-[var(--eh-text)] focus:border-[var(--eh-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--eh-focus-ring)]"
            />
          </div>
        </div>

        <Switch
          checked={ultra}
          onCheckedChange={setUltra}
          label="Ultra execution"
          description="Allow lead orchestration with parallel verification subagents."
        />

        <Textarea
          label="Brief (optional)"
          placeholder="Scope, acceptance criteria, or context…"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
        />
      </DialogBody>
    </Dialog>
  );
}
