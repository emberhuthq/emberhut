import { useEffect, useState } from "react";
import { CircularProgressRing, Icon, Popover, Tooltip, cn } from "@/design-system/index.ts";
import { RoomIconBadge } from "@/features/notifications/RoomIconBadge.tsx";
import { useWorkspace, useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { livePillLabel, useLiveAgentWork, type LiveAgentWorkItem } from "./liveAgentWork.ts";

/** How long a piece of work has been running, short: "now", "12m", "1h 4m". */
export function formatRunningFor(since: string | null, nowMs = Date.now()): string {
  if (!since) return "";
  const ts = Date.parse(since);
  if (!Number.isFinite(ts)) return "";
  const min = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return min % 60 ? `${hr}h ${min % 60}m` : `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

/** The calm breathing dot that says the assistant is working (still when motion is reduced). */
function BreathingDot({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("relative inline-flex h-2 w-2 shrink-0", className)}>
      <span className="eh-ember-glow-working absolute inset-0 rounded-full bg-[var(--eh-focal)] opacity-40" />
      <span className="relative m-auto h-1.5 w-1.5 rounded-full bg-[var(--eh-focal)]" />
    </span>
  );
}

/** One ring for several pieces of work: their steps added up (a sliver while none has a plan yet). */
function LiveRing({ items, size = 16 }: { items: readonly LiveAgentWorkItem[]; size?: number }) {
  const done = items.reduce((n, i) => n + (i.planTotal ? (i.planDone ?? 0) : 0), 0);
  const total = items.reduce((n, i) => n + (i.planTotal ?? 0), 0);
  return <CircularProgressRing done={done} total={total} state="running" size={size} />;
}

function LiveWorkRow({ item, nowMs, onOpen }: { item: LiveAgentWorkItem; nowMs: number; onOpen: () => void }) {
  const icon = useWorkspace(
    (s) => (s.roomNotificationsByRoom[item.roomId] ?? s.state?.rooms?.find((r) => r.id === item.roomId)?.notifications)?.icon,
  );
  const plan = item.planTotal ? `${item.planDone ?? 0}/${item.planTotal}` : null;
  const elapsed = formatRunningFor(item.since, nowMs);
  return (
    <button
      type="button"
      data-testid={`live-work-${item.id}`}
      onClick={onOpen}
      className="group flex w-full flex-col gap-1 rounded-[var(--eh-radius-row)] px-2.5 py-2 text-left transition-colors hover:bg-[var(--eh-nav-hover)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
    >
      <span className="flex items-center gap-1.5 text-caption text-[var(--eh-text-tertiary)]">
        <RoomIconBadge icon={icon} roomName={item.roomName} roomKey={String(item.roomId)} size="xs" />
        <span className="truncate">{item.roomName}</span>
        {elapsed && <span className="ml-auto shrink-0 tabular-nums">{elapsed}</span>}
      </span>
      <span className="truncate text-list font-medium text-[var(--eh-text)]">{item.title}</span>
      {(plan || item.step) && (
        <span className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--eh-text-muted)]">
          <LiveRing items={[item]} />
          {plan && <span className="shrink-0 font-medium tabular-nums text-[var(--eh-text-secondary)]">{plan}</span>}
          {item.step && <span className="truncate">{item.step}</span>}
          <Icon
            name="arrow-right"
            aria-hidden="true"
            className="ml-auto h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        </span>
      )}
    </button>
  );
}

/** The floating list of agent work running right now, across every room. */
function LiveWorkPopoverBody({ items, close }: { items: readonly LiveAgentWorkItem[]; close: () => void }) {
  const store = useWorkspaceStoreApi();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const open = (item: LiveAgentWorkItem) => {
    close();
    if (item.taskId != null) store.getState().navigate({ kind: "task", taskId: item.taskId });
    else if (item.sessionId) store.getState().navigate({ kind: "session", sessionId: item.sessionId });
    else store.getState().selectRoom(item.roomId);
  };

  return (
    <div data-testid="live-work-popover" className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--eh-border-subtle)] px-3 py-2.5">
        <BreathingDot />
        <span className="text-caption font-semibold text-[var(--eh-text)]">Working now</span>
        <span className="text-caption tabular-nums text-[var(--eh-text-tertiary)]">{items.length}</span>
      </div>
      <div className="flex max-h-[360px] flex-col gap-px overflow-y-auto p-1.5">
        {items.map((item) => (
          <LiveWorkRow key={item.id} item={item} nowMs={nowMs} onOpen={() => open(item)} />
        ))}
      </div>
      <div className="flex justify-end border-t border-[var(--eh-border-subtle)] px-3 py-2">
        <button
          type="button"
          data-testid="live-work-all-activity"
          onClick={() => {
            close();
            store.getState().navigate({ kind: "settings", pane: "activity" });
          }}
          className="rounded-[var(--eh-radius-sm)] text-caption font-medium text-[var(--eh-text-secondary)] hover:text-[var(--eh-text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
        >
          All activity →
        </button>
      </div>
    </div>
  );
}

/**
 * The sidebar's ambient pill, right above Settings: nothing at all while the assistant is idle; a breathing dot and
 * "2 working" while it runs, opening the list of what runs where.
 */
export function LiveAgentPill() {
  const items = useLiveAgentWork();
  if (items.length === 0) return null;
  const label = livePillLabel(items);
  return (
    <Popover
      side="top"
      align="start"
      className="w-[320px] p-0"
      trigger={({ toggle, ...aria }) => (
        <button
          type="button"
          data-testid="live-agent-pill"
          aria-label={`Agent work: ${label}`}
          onClick={toggle}
          className="mb-1 flex h-[30px] w-full min-w-0 items-center gap-2 rounded-full border border-[var(--eh-border-subtle)] bg-[var(--eh-control-fill)] px-3 text-left text-caption text-[var(--eh-text-secondary)] transition-colors hover:bg-[var(--eh-control-fill-hover)] hover:text-[var(--eh-text)] focus-visible:outline-2 focus-visible:outline-[var(--eh-focus-ring)]"
          {...aria}
        >
          <LiveRing items={items} />
          <span className="truncate font-medium">{label}</span>
          <Icon name="chevron-up" aria-hidden="true" className="ml-auto h-3 w-3 shrink-0 text-[var(--eh-text-faint)]" />
        </button>
      )}
    >
      {(close) => <LiveWorkPopoverBody items={items} close={close} />}
    </Popover>
  );
}

/** The 52px rail's quiet version: a breathing dot with the count in its tooltip, hidden while nothing runs. */
export function LiveAgentRailDot() {
  const items = useLiveAgentWork();
  if (items.length === 0) return null;
  const label = livePillLabel(items);
  return (
    <Popover
      side="top"
      align="start"
      className="w-[320px] p-0"
      trigger={({ toggle, ...aria }) => (
        <Tooltip content={label} side="right" delayMs={300}>
          <button
            type="button"
            data-testid="rail-live-agent"
            aria-label={`Agent work: ${label}`}
            onClick={toggle}
            className="relative flex h-[36px] w-[36px] items-center justify-center rounded-[var(--eh-radius-row)] text-[var(--eh-text-muted)] transition-colors duration-100 hover:bg-[var(--eh-nav-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--eh-focus-ring)]"
            {...aria}
          >
            <BreathingDot className="h-2.5 w-2.5" />
            <span className="absolute right-1 bottom-1 text-micro font-semibold tabular-nums text-[var(--eh-text-tertiary)]">
              {items.length}
            </span>
          </button>
        </Tooltip>
      )}
    >
      {(close) => <LiveWorkPopoverBody items={items} close={close} />}
    </Popover>
  );
}
