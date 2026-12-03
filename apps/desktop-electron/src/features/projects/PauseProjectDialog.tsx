import { useEffect, useState } from "react";
import { Button, Dialog, Input } from "@/design-system/index.ts";

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface PauseProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectName: string;
  initialDate?: string | null;
  onConfirm: (untilDay: string) => Promise<void>;
}

/** Modal date-picker sheet matching GPUI `ui/pause.rs` for pausing a project until a future date. */
export function PauseProjectDialog({ open, onOpenChange, projectName, initialDate, onConfirm }: PauseProjectDialogProps) {
  const tomorrow = addDaysIso(1);
  const [date, setDate] = useState(() => (initialDate && initialDate >= tomorrow ? initialDate : addDaysIso(7)));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDate(initialDate && initialDate >= tomorrow ? initialDate : addDaysIso(7));
    }
  }, [open, initialDate, tomorrow]);

  const valid = date >= tomorrow;

  const submit = async () => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      await onConfirm(date);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={`Pause ${projectName}`}
      description={`${projectName} folds under Paused with no badges and automatically returns on the chosen day.`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!valid}
            onClick={() => {
              submit().catch(() => undefined);
            }}
          >
            Pause
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Input
          type="date"
          label="Back on"
          min={tomorrow}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          error={!valid ? "Choose tomorrow or a later date." : undefined}
        />
        <div className="flex flex-wrap gap-1.5">
          {[
            { label: "+3 days", value: addDaysIso(3) },
            { label: "+1 week", value: addDaysIso(7) },
            { label: "+2 weeks", value: addDaysIso(14) },
          ].map((preset) => (
            <Button key={preset.label} size="sm" variant="secondary" onClick={() => setDate(preset.value)}>
              {preset.label}
            </Button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
