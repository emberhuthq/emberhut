import { Calendar } from "lucide-react";
import { useState } from "react";
import { Input, Popover, Switch, cn } from "@/design-system/index.ts";

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatShortDay(isoDay: string | null | undefined): string {
  if (!isoDay) return "No deadline";
  const [y, m, day] = isoDay.split("-").map((p) => Number.parseInt(p, 10));
  if (y === undefined || m === undefined || day === undefined || !Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(day)) {
    return isoDay;
  }
  const d = new Date(y, m - 1, day);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export interface DeadlinePopoverProps {
  deadline: string | null | undefined;
  hard: boolean;
  late: boolean;
  onUpdate: (deadline: string | null, hard: boolean) => Promise<void>;
}

/** Popover editor matching GPUI `ui/places/project/deadline.rs` for soft and hard project deadlines. */
export function DeadlinePopover({ deadline, hard, late, onUpdate }: DeadlinePopoverProps) {
  const [busy, setBusy] = useState(false);
  const hasDeadline = Boolean(deadline);

  const commit = async (nextDeadline: string | null, nextHard: boolean) => {
    setBusy(true);
    try {
      await onUpdate(nextDeadline, nextHard);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      align="start"
      trigger={({ toggle, "aria-expanded": expanded }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          title="Tasks without their own date inherit this project deadline"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border border-[var(--eh-border)] bg-[var(--eh-surface-raised)] px-2.5 py-1 text-[12px] font-medium transition-colors hover:bg-[var(--eh-hover)]",
            late ? "text-[var(--eh-danger)]" : "text-[var(--eh-text)]",
          )}
        >
          <Calendar className={cn("h-3.5 w-3.5", late ? "text-[var(--eh-danger)]" : "text-[var(--eh-text-muted)]")} />
          <span>{hasDeadline ? `${formatShortDay(deadline)}${hard ? " · hard" : ""}` : "No deadline"}</span>
        </button>
      )}
    >
      {() => (
        <div className="flex w-[272px] flex-col gap-3 p-1">
          <Switch
            label="Deadline"
            checked={hasDeadline}
            disabled={busy}
            onCheckedChange={(checked) => {
              if (checked) {
                commit(deadline ?? addDaysIso(7), hard).catch(() => undefined);
              } else {
                commit(null, false).catch(() => undefined);
              }
            }}
          />

          {hasDeadline && (
            <>
              <Input
                type="date"
                label="Target date"
                value={deadline ?? ""}
                disabled={busy}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) commit(val, hard).catch(() => undefined);
                }}
              />
              <Switch
                label="Hard deadline"
                description="Someone else holds you to it: a release freeze, a client, or an exam."
                checked={hard}
                disabled={busy}
                onCheckedChange={(nextHard) => {
                  commit(deadline ?? addDaysIso(7), nextHard).catch(() => undefined);
                }}
              />
            </>
          )}
        </div>
      )}
    </Popover>
  );
}
