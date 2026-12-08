import { useEffect, useState } from "react";
import type { Goal, Issue, Project } from "@/api/types.ts";
import type { Author } from "@/api/wire.ts";
import { Button, Dialog, DialogBody, Input, SegmentedControl, Select, Switch, Textarea, useToast, Icon } from "@/design-system/index.ts";
import { fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";

export interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly Project[];
  goals: readonly Goal[];
  defaultOwner?: "owner" | "assistant";
  onCreated: (created?: Issue) => void;
}

type TaskSizeChoice = "none" | "S" | "M" | "L";

/** Quick-create modal creating a new task (and optional assignment/size/deadline/ultra/brief metadata). */
export function CreateTaskDialog({ open, onOpenChange, projects, goals, defaultOwner, onCreated }: CreateTaskDialogProps) {
  const store = useWorkspaceStoreApi();
  const client = usePhase3Client();
  const { pushToast } = useToast();
  const emberName = useWorkspace((s) => s.state?.emberName?.name?.trim() || "Ember");

  const resolvedDefaultOwner: Author = defaultOwner ?? "assistant";
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState<Author>(resolvedDefaultOwner);
  const [projectId, setProjectId] = useState<string>("none");
  const [goalId, setGoalId] = useState<string>("none");
  const [size, setSize] = useState<TaskSizeChoice>("none");
  const [deadline, setDeadline] = useState("");
  const [ultra, setUltra] = useState(false);
  const [runOnDevice, setRunOnDevice] = useState(false);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setOwner(defaultOwner ?? "assistant");
    }
  }, [defaultOwner, open]);

  const resetForm = () => {
    setTitle("");
    setOwner(defaultOwner ?? "assistant");
    setProjectId("none");
    setGoalId("none");
    setSize("none");
    setDeadline("");
    setUltra(false);
    setRunOnDevice(false);
    setBody("");
  };

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    setSubmitting(true);

    const parsedProject = projectId !== "none" ? Number.parseInt(projectId, 10) : undefined;
    const parsedGoal = goalId !== "none" ? Number.parseInt(goalId, 10) : undefined;
    const projectObj = parsedProject ? projects.find((p) => p.id === parsedProject) : undefined;
    const cleanBody = body.trim();

    try {
      let createdIssue: Issue | undefined;
      if (client) {
        const res = await client.applySettings({
          taskCreate: cleanTitle,
          owner,
          ...(parsedProject ? { project: parsedProject } : {}),
          ...(parsedGoal ? { goal: parsedGoal } : {}),
          ...(size !== "none" ? { size } : {}),
          ...(deadline ? { deadline } : {}),
          ...(ultra ? { ultra: true } : {}),
          ...(cleanBody ? { body: cleanBody } : {}),
        });
        const matching = (res.issues ?? []).filter((iss) => iss.title === cleanTitle);
        const newest = matching.sort((a, b) => b.id - a.id)[0] ?? res.issues?.[res.issues.length - 1];
        await store.getState().refreshRoomState();
        createdIssue = newest;
      } else {
        const startsNow = owner === "assistant" && cleanBody.length > 0;
        const nextId = Math.floor(220 + Math.random() * 700);
        createdIssue = {
          id: nextId,
          key: `E-${nextId}`,
          title: cleanTitle,
          body: cleanBody || undefined,
          owner,
          status: startsNow ? "working" : "todo",
          section: startsNow ? "running" : "not_started",
          live:
            owner === "assistant"
              ? startsNow
                ? { state: "running", alarm: false, doing: "Starting worker…" }
                : {
                    state: "todo",
                    alarm: false,
                    idle: {
                      code: "no_brief",
                      message: "Add a short brief so the assistant knows what to do.",
                    },
                  }
              : undefined,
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

      if (createdIssue?.live?.state === "running") {
        pushToast({ tone: "success", title: "Task created & started", description: cleanTitle });
      } else if (createdIssue?.live?.idle?.message) {
        pushToast({ tone: "info", title: "Task created", description: createdIssue.live.idle.message });
      } else {
        pushToast({ tone: "success", title: "Task created", description: cleanTitle });
      }
      const thenRun = runOnDevice;
      resetForm();
      onOpenChange(false);
      onCreated(createdIssue);
      if (thenRun && createdIssue) store.getState().openTaskLauncher({ mode: "run", taskId: createdIssue.id, title: cleanTitle });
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

  const willAutoStart = owner === "assistant" && body.trim().length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Task"
      description="Create a task for yourself or delegate it with a brief so work starts automatically."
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
            iconLeft={<Icon name={willAutoStart ? "play" : "plus"} className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => fireAndForget(handleCreate())}
          >
            {willAutoStart ? "Create & start" : "Create task"}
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

        <div className="flex flex-col gap-1.5">
          <span className="text-caption font-medium text-[var(--eh-text)]">Assign to</span>
          <div role="radiogroup" aria-label="Assign to" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                {
                  value: "assistant" as const,
                  title: emberName,
                  desc: "Starts working automatically",
                  icon: "bot" as const,
                },
                {
                  value: "owner" as const,
                  title: "Me",
                  desc: "My to-do",
                  icon: "user" as const,
                },
              ] as const
            ).map((opt) => {
              const selected = owner === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`create-task-owner-${opt.value}`}
                  onClick={() => setOwner(opt.value)}
                  className={`flex items-start gap-2.5 rounded-[10px] border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[var(--eh-accent)] ${
                    selected
                      ? "border-[var(--eh-selected-border)] bg-[var(--eh-selected-bg)]"
                      : "border-[var(--eh-border)] bg-[var(--eh-surface)] hover:bg-[var(--eh-hover)]"
                  }`}
                >
                  <Icon
                    name={opt.icon}
                    className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-[var(--eh-accent)]" : "text-[var(--eh-text-faint)]"}`}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-list font-semibold text-[var(--eh-text)]">{opt.title}</span>
                    <span className="text-caption text-[var(--eh-text-muted)]">{opt.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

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
            <span className="text-caption font-medium text-[var(--eh-text)]">Estimated size</span>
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
            <label htmlFor="create-task-deadline" className="text-caption font-medium text-[var(--eh-text)]">
              Target deadline
            </label>
            <input
              id="create-task-deadline"
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="h-9 rounded-[var(--eh-radius-md)] border border-[var(--eh-border)] bg-[var(--eh-surface)] px-2.5 text-list text-[var(--eh-text)] focus:border-[var(--eh-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--eh-focus-ring)]"
            />
          </div>
        </div>

        <Switch
          checked={ultra}
          onCheckedChange={setUltra}
          label="Ultra execution"
          description="Allow lead orchestration with parallel verification subagents."
        />

        <Switch
          checked={runOnDevice}
          onCheckedChange={setRunOnDevice}
          label="Run on a device"
          description="Next, pick a device, a folder and a worktree; the run stays inside this task."
        />

        <div className="flex flex-col gap-1.5">
          <Textarea
            label={owner === "assistant" ? "Brief" : "Notes (optional)"}
            placeholder={
              owner === "assistant" ? "What should happen, repo/files, acceptance criteria…" : "Scope, acceptance criteria, or context…"
            }
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
          />
          {owner === "assistant" && !body.trim() && (
            <p data-testid="create-task-brief-hint" className="flex items-center gap-1.5 text-caption text-[var(--eh-text-muted)]">
              <Icon name="info" className="h-3.5 w-3.5 shrink-0 text-[var(--eh-accent)]" aria-hidden="true" />
              <span>Add a short brief so {emberName} starts right away — or create now and add a brief later.</span>
            </p>
          )}
        </div>
      </DialogBody>
    </Dialog>
  );
}
