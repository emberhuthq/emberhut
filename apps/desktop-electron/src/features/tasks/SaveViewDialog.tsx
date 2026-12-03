import { BookmarkPlus } from "lucide-react";
import { useState } from "react";
import type { TaskFilter, TaskSort, TaskView } from "@/api/types.ts";
import { Button, Dialog, DialogBody, Input, Switch, useToast } from "@/design-system/index.ts";
import { fireAndForget, usePhase3Client } from "@/features/phase3Data.ts";

export interface SaveViewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filter: TaskFilter;
  sort?: TaskSort | null;
  onSaved: (view: TaskView) => void;
}

/** Saves the current task filter and sort parameters as a reusable view pill. */
export function SaveViewDialog({ open, onOpenChange, filter, sort, onSaved }: SaveViewDialogProps) {
  const client = usePhase3Client();
  const { pushToast } = useToast();

  const [name, setName] = useState("");
  const [pinned, setPinned] = useState(true);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const clean = name.trim();
    if (!clean) return;
    setSaving(true);
    try {
      let saved: TaskView;
      if (client) {
        saved = await client.saveTaskView({ name: clean, filter, sort: sort ?? "board", pinned });
      } else {
        saved = {
          id: `custom-${Date.now()}`,
          name: clean,
          builtin: false,
          pinned,
          position: 99,
          filter,
          sort: sort ?? "board",
          count: 0,
        };
      }
      pushToast({ tone: "success", title: "Saved task view", description: clean });
      setName("");
      onOpenChange(false);
      onSaved(saved);
    } catch (err: unknown) {
      pushToast({
        tone: "danger",
        title: "Could not save view",
        description: err instanceof Error ? err.message : "Failed to save view.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Save View"
      description="Keep your current filter query and facets as a quick-access view pill."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!name.trim() || saving}
            iconLeft={<BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => fireAndForget(handleSave())}
          >
            Save view
          </Button>
        </>
      }
    >
      <DialogBody>
        <Input
          label="View name"
          placeholder="e.g. Blocked Release Blockers"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <Switch checked={pinned} onCheckedChange={setPinned} label="Pin to views bar" />
      </DialogBody>
    </Dialog>
  );
}
