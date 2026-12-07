import { useEffect, useState } from "react";
import type { Branches, Effort, FolderEntry } from "@/api/types.ts";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  Input,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
  useToast,
  Icon,
} from "@/design-system/index.ts";
import { PREVIEW_BRANCHES, PREVIEW_FOLDERS, PREVIEW_FOLDER_LISTING, fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";
import { useWorkspace } from "@/state/WorkspaceContext.tsx";

const EMPTY_BRANCHES: Branches = { repo: "", current: "", branches: [] };

export interface NewSessionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machines: readonly { id: string; label: string }[];
  models: readonly { value: string; label: string }[];
  onStarted: (
    sessionId: string,
    meta: { title: string; machine: string; cwd: string; branch: string | null; model: string; effort: Effort },
  ) => void;
}

/** Modal launching a new coding session on a chosen runner machine, directory, and git branch/worktree. */
export function NewSessionDialog({ open, onOpenChange, machines, models, onStarted }: NewSessionDialogProps) {
  const client = usePhase3Client();
  const isPreview = useWorkspace((s) => s.connectionMode) === "preview";
  const { pushToast } = useToast();

  const [machine, setMachine] = useState<string>(machines[0]?.id ?? "workstation-1");
  const [cwd, setCwd] = useState<string>(isPreview ? "~/workspace/emberhut" : "");
  const [folders, setFolders] = useState<FolderEntry[]>(() => (isPreview ? PREVIEW_FOLDER_LISTING.folders : []));
  const [isGitRepo, setIsGitRepo] = useState<boolean>(isPreview);
  const [branches, setBranches] = useState<Branches>(() => (isPreview ? PREVIEW_BRANCHES : EMPTY_BRANCHES));
  const [selectedBranch, setSelectedBranch] = useState<string>(() => (isPreview ? PREVIEW_BRANCHES.current : ""));
  const [useWorktree, setUseWorktree] = useState<boolean>(false);
  const [model, setModel] = useState<string>(models[0]?.value ?? "claude-sonnet-4-5");
  const [effort, setEffort] = useState<Effort>("high");
  const [title, setTitle] = useState<string>("");
  const [prompt, setPrompt] = useState<string>("");
  const [starting, setStarting] = useState(false);

  // Sync machine fallback if options change
  useEffect(() => {
    if (machines.length > 0 && !machines.some((m) => m.id === machine)) {
      setMachine(machines[0]!.id);
    }
  }, [machine, machines]);

  // Load folder roots / listing when opened or machine changes
  useEffect(() => {
    if (!open) return;
    if (!client) {
      if (isPreview) {
        setFolders(PREVIEW_FOLDER_LISTING.folders);
        setIsGitRepo(true);
        setBranches(PREVIEW_BRANCHES);
      } else {
        setFolders([]);
        setIsGitRepo(false);
        setBranches(EMPTY_BRANCHES);
      }
      return;
    }
    let cancelled = false;
    client
      .listFolders(machine)
      .then((roots) => {
        if (cancelled) return;
        if ("recent" in roots) {
          const firstPath = roots.recent[0]?.path ?? roots.projects[0]?.path ?? roots.home;
          setCwd(firstPath);
          setFolders(roots.recent.map((r) => ({ path: r.path, name: r.name, git: r.git })));
        } else {
          setCwd(roots.path);
          setFolders(roots.folders);
          setIsGitRepo(roots.git);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, isPreview, machine, open]);

  // Inspect folder & git branches when cwd changes
  const browseFolder = (targetPath: string) => {
    setCwd(targetPath);
    if (!client) {
      if (isPreview) {
        const match =
          PREVIEW_FOLDERS.recent.find((r) => r.path === targetPath) ?? PREVIEW_FOLDER_LISTING.folders.find((f) => f.path === targetPath);
        setIsGitRepo(Boolean(match?.git ?? true));
      }
      return;
    }
    client
      .listFolders<string>(machine, targetPath)
      .then((listing) => {
        setCwd(listing.path);
        setFolders(listing.folders);
        setIsGitRepo(listing.git);
        if (listing.git) {
          client
            .listBranches(machine, listing.path)
            .then((b) => {
              setBranches(b);
              setSelectedBranch(b.current);
            })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  };

  const handleStart = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || !cwd.trim()) return;
    setStarting(true);
    try {
      let nextId: string;
      if (client) {
        const res = await client.startSession({
          machine,
          cwd: cwd.trim(),
          text: cleanPrompt,
          model,
          effort,
          files: [],
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(useWorktree && selectedBranch ? { worktree: { branch: selectedBranch } } : {}),
        });
        nextId = res.id;
      } else {
        nextId = `r-preview-${Date.now()}`;
      }
      pushToast({ tone: "success", title: "Session started", description: title.trim() || cleanPrompt.slice(0, 60) });
      onOpenChange(false);
      onStarted(nextId, {
        title: title.trim() || cleanPrompt.slice(0, 60),
        machine,
        cwd: cwd.trim(),
        branch: isGitRepo ? selectedBranch : null,
        model,
        effort,
      });
      setPrompt("");
      setTitle("");
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Could not start session",
        description: err instanceof Error ? err.message : "Runner rejected request.",
      });
    } finally {
      setStarting(false);
    }
  };

  const parentPath = cwd.includes("/") ? cwd.slice(0, cwd.lastIndexOf("/")) || "/" : cwd;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Runner Session"
      description="Launch a supervised coding session on any online hut or workstation."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={starting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={starting}
            disabled={!prompt.trim() || !cwd.trim() || starting}
            iconLeft={<Icon name="play" className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => fireAndForget(handleStart())}
          >
            Start session
          </Button>
        </>
      }
    >
      <DialogBody>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Machine"
            value={machine}
            onChange={setMachine}
            options={
              machines.length > 0
                ? machines.map((m) => ({ value: m.id, label: m.label }))
                : [{ value: "workstation-1", label: "Workstation" }]
            }
          />
          <Select
            label="Model"
            value={model}
            onChange={setModel}
            options={
              models.length > 0
                ? models
                : [
                    { value: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
                    { value: "claude-opus-4-5", label: "Claude Opus 4.5" },
                  ]
            }
          />
        </div>

        {/* Folder Picker */}
        <div className="flex flex-col gap-1.5 rounded-[10px] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-[var(--eh-text)]">Working directory</span>
            <div className="flex items-center gap-1.5">
              {isGitRepo && (
                <Badge tone="info" icon={<Icon name="folder-git" className="h-3 w-3" aria-hidden="true" />}>
                  Git repo
                </Badge>
              )}
              <Button
                size="sm"
                variant="ghost"
                iconLeft={<Icon name="chevron-up" className="h-3 w-3" aria-hidden="true" />}
                onClick={() => browseFolder(parentPath)}
              >
                Up
              </Button>
            </div>
          </div>

          <Input value={cwd} onChange={(e) => setCwd(e.target.value)} monospace inputSize="sm" aria-label="Working directory path" />

          {folders.length > 0 && (
            <div className="mt-1 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {folders.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => browseFolder(entry.path)}
                  className="inline-flex items-center gap-1.5 rounded-[var(--eh-radius-sm)] border border-[var(--eh-border-subtle)] bg-[var(--eh-surface-raised)] px-2.5 py-1 text-caption text-[var(--eh-text)] transition-colors hover:border-[var(--eh-accent)]/40 hover:bg-[var(--eh-hover)]"
                >
                  {entry.git ? (
                    <Icon name="folder-git" className="h-3.5 w-3.5 text-[var(--eh-accent)]" aria-hidden="true" />
                  ) : (
                    <Icon name="folder" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />
                  )}
                  <span>{entry.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Branch + Worktree */}
        {isGitRepo && (
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            <Select
              label="Git branch"
              value={selectedBranch}
              onChange={setSelectedBranch}
              options={branches.branches.map((b) => ({
                value: b,
                label: b === branches.current ? `${b} (current)` : b,
                icon: <Icon name="git-branch" className="h-3.5 w-3.5 text-[var(--eh-text-muted)]" aria-hidden="true" />,
              }))}
            />
            <div className="pb-1">
              <Switch
                checked={useWorktree}
                onCheckedChange={setUseWorktree}
                label="Isolated worktree"
                description="Run in a clean temporary worktree off this branch."
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-caption font-medium text-[var(--eh-text)]">Reasoning effort</span>
          <SegmentedControl
            size="sm"
            fullWidth
            aria-label="Session reasoning effort"
            value={effort}
            onChange={setEffort}
            options={[
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "xhigh", label: "Extra high" },
              { value: "max", label: "Max" },
            ]}
          />
        </div>

        <Input label="Title (optional)" placeholder="Short session summary…" value={title} onChange={(e) => setTitle(e.target.value)} />

        <Textarea
          label="Initial instruction"
          placeholder="Describe what you want this runner session to investigate or build…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          maxRows={8}
        />
      </DialogBody>
    </Dialog>
  );
}
