import { useEffect, useState } from "react";
import type { ModelKey, PickerChange, PickerInstance, PickerModel, PickerPage, UnavailableModel } from "@/api/types.ts";
import { Icon, Input, Switch, useToast } from "@/design-system/index.ts";
import { useWorkspaceStoreApi } from "@/state/WorkspaceContext.tsx";
import { changePicker } from "./pickerStore.ts";
import { ProviderBadge } from "./ProviderBadge.tsx";
import { optionValue } from "./providerModel.ts";
import type { ProvidersSource } from "./providersStore.ts";
import "./modelPicker.css";

export interface ModelPickerProps {
  page: PickerPage | null | undefined;
  room: number;
  src: ProvidersSource;
  isMac: boolean;
  /** Models the room's device can't run yet, and whether a guided setup can fix that. */
  unavailable?: UnavailableModel[];
  onSetup: (item: UnavailableModel) => void;
}

type Row = [PickerInstance, PickerModel];
const same = (a: ModelKey | null | undefined, i: PickerInstance, m: PickerModel) => a?.instanceId === i.id && a.model === m.id;

function orderedModels(i: PickerInstance, orderMap: Record<string, string[]> | undefined): PickerModel[] {
  const order = orderMap?.[i.id];
  if (!order?.length) return i.models;
  const rank = new Map(order.map((id, idx) => [id, idx]));
  return [...i.models].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
}

function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/**
 * The composer's model picker: a rail of instances (Favorites first), the chosen one's models with
 * star toggles, synced ordering, hidden models, Cmd/Ctrl+1–8, options, access mode, and Start afresh.
 */
export default function ModelPicker({ page, room, src, isMac, unavailable, onSetup }: ModelPickerProps) {
  const store = useWorkspaceStoreApi();
  const { pushToast } = useToast();
  const sel = page?.selection;
  // The rail starts on the selected instance (once the page is in), Favorites without one.
  const [picked, setRail] = useState<string | null>(null);
  const rail = picked ?? sel?.instanceId ?? "";
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState("");
  const [reordering, setReordering] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const instances = page?.instances ?? [];
  const favs = page?.favorites ?? [];
  const hidden = page?.hiddenModels ?? [];
  const pools = page?.pools ?? [];
  const byId = (id: string) => instances.find((i) => i.id === id);
  const isHidden = (i: PickerInstance, m: PickerModel) => hidden.some((h) => same(h, i, m));
  const tab = byId(rail);
  const poolFor = (id: string | null | undefined) =>
    id ? pools.find((p) => p.activeInstanceId === id || p.memberIds.includes(id)) : undefined;
  const activePool = poolFor(sel?.instanceId);

  const tabModels = tab ? orderedModels(tab, page?.modelOrder) : [];
  const baseRows: Row[] = tab
    ? tabModels.map((m): Row => [tab, m])
    : favs.flatMap((f): Row[] => {
        const i = byId(f.instanceId);
        const m = i?.models.find((x) => x.id === f.model);
        return i && m ? [[i, m]] : [];
      });
  const hiddenInView = baseRows.filter(([i, m]) => isHidden(i, m)).length;
  const rows = baseRows
    .filter(([i, m]) => (reordering && showHidden) || !isHidden(i, m))
    .filter(([, m]) => `${m.name} ${m.id}`.toLowerCase().includes(query.trim().toLowerCase()));

  const [hi, hiModel] = rows.find(([i, m]) => `${i.id}/${m.id}` === hover) ?? rows.find(([i, m]) => same(sel, i, m)) ?? rows[0] ?? [];
  const modes = byId(sel?.instanceId ?? "")?.modes ?? [];
  const refused = modes.filter((m) => !m.allowed && m.reason);

  const change = (c: PickerChange, what: string, doneToast?: string) => {
    changePicker(src, room, c)
      .then(() => {
        if (c.selection || c.startAfresh) return store.getState().refreshRoomState(room);
        return undefined;
      })
      .then(() => {
        if (doneToast) pushToast({ title: doneToast, tone: "info" });
      })
      .catch((err: unknown) =>
        pushToast({ title: `Could not ${what}`, description: err instanceof Error ? err.message : "", tone: "danger" }),
      );
  };
  const missingFor = (i: PickerInstance, m: PickerModel) => (i.available ? undefined : unavailable?.find((u) => u.model === m.id));
  const pick = ([i, m]: Row, set?: { id: string; value: string }) => {
    const missing = missingFor(i, m);
    if (missing) return onSetup(missing);
    const options = (m.options ?? []).map((o) => ({ id: o.id, value: set?.id === o.id ? set.value : optionValue(o, sel, i.id, m.id) }));
    change({ selection: { instanceId: i.id, model: m.id, options, ...(sel?.mode ? { mode: sel.mode } : {}) } }, "switch model");
  };

  const moveRow = (fromIdx: number, toIdx: number) => {
    if (query.trim() || fromIdx === toIdx || toIdx < 0 || toIdx >= rows.length) return;
    const fromRow = rows[fromIdx];
    const toRow = rows[toIdx];
    if (!fromRow || !toRow) return;
    if (!tab) {
      const a = favs.findIndex((f) => same(f, fromRow[0], fromRow[1]));
      const b = favs.findIndex((f) => same(f, toRow[0], toRow[1]));
      if (a >= 0 && b >= 0) change({ favorites: moveItem(favs, a, b) }, "reorder favorites");
      return;
    }
    const ids = tabModels.map((m) => m.id);
    const a = ids.indexOf(fromRow[1].id);
    const b = ids.indexOf(toRow[1].id);
    if (a >= 0 && b >= 0) {
      change({ modelOrder: { ...(page?.modelOrder ?? {}), [tab.id]: moveItem(ids, a, b) } }, "reorder models");
    }
  };

  const toggleHide = ([i, m]: Row) => {
    const nowHidden = isHidden(i, m);
    const next = nowHidden ? hidden.filter((h) => !same(h, i, m)) : [...hidden, { instanceId: i.id, model: m.id }].slice(-128);
    change({ hiddenModels: next }, nowHidden ? "unhide model" : "hide model");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const row = rows[Number(e.key) - 1];
      if ((isMac ? e.metaKey : e.ctrlKey) && /^[1-8]$/.test(e.key) && row) {
        e.preventDefault();
        e.stopPropagation();
        pick(row);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (!page) return <p className="mp-empty">{page === null ? "Couldn't load this room's models." : "Loading models…"}</p>;
  const canDrag = reordering && !query.trim();
  return (
    <div className="mp" data-testid="model-picker">
      <div className="mp-cols">
        <div className="mp-rail" role="tablist" aria-label="Providers" aria-orientation="vertical">
          {[undefined, ...instances].map((i) => {
            const p = poolFor(i?.id);
            const tip = i ? `${i.label} · ${i.device === "server" ? "Server" : i.device}${i.why ? ` · ${i.why}` : ""}` : "Favorites";
            return (
              <button
                key={i?.id ?? ""}
                type="button"
                role="tab"
                className="mp-tab"
                title={p ? `${tip} · Pool: ${p.label}` : tip}
                aria-label={tip}
                aria-selected={rail === (i?.id ?? "")}
                data-off={i && !i.available ? "" : undefined}
                onClick={() => {
                  setRail(i?.id ?? "");
                  setHover("");
                }}
              >
                {i ? <ProviderBadge instance={{ ...i, label: tip }} size="md" /> : "★"}
              </button>
            );
          })}
        </div>

        <div className="mp-mid">
          <div className="mp-bar">
            <Input
              inputSize="sm"
              aria-label="Search models"
              placeholder={`Search ${tab?.label ?? "favorites"}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leading={<Icon name="search" className="h-3.5 w-3.5" />}
            />
            <button
              type="button"
              data-testid="picker-reorder-toggle"
              className="mp-btn"
              aria-pressed={reordering}
              onClick={() => setReordering((v) => !v)}
            >
              {reordering ? "Done" : "Reorder"}
            </button>
          </div>
          {reordering && (hiddenInView > 0 || showHidden) && (
            <div className="mp-bar">
              <span className="mp-empty">Drag or use ↑/↓</span>
              <button
                type="button"
                data-testid="picker-show-hidden"
                className="mp-btn"
                aria-pressed={showHidden}
                onClick={() => setShowHidden((v) => !v)}
              >
                {showHidden ? "Hide hidden" : `Show hidden (${hiddenInView})`}
              </button>
            </div>
          )}
          {tab?.why && <p className="mp-empty">{tab.why}</p>}
          <div className="mp-list" role="listbox" aria-label="Models">
            {rows.map((row, n) => {
              const [i, m] = row;
              const key = `${i.id}/${m.id}`;
              const fav = favs.some((f) => same(f, i, m));
              const rowHidden = isHidden(i, m);
              const missing = missingFor(i, m);
              return (
                <div
                  key={key}
                  className="mp-row"
                  data-hi={i === hi && m === hiModel ? "" : undefined}
                  data-hidden={rowHidden ? "" : undefined}
                  draggable={canDrag}
                  onDragStart={() => canDrag && setDragIdx(n)}
                  onDragEnd={() => setDragIdx(null)}
                  onDragOver={(e) => canDrag && e.preventDefault()}
                  onDrop={() => {
                    if (canDrag && dragIdx !== null) moveRow(dragIdx, n);
                    setDragIdx(null);
                  }}
                  onMouseEnter={() => setHover(key)}
                >
                  {reordering && (
                    <span className="mp-handle" aria-hidden="true">
                      ⋮⋮
                    </span>
                  )}
                  <button
                    type="button"
                    role="option"
                    className="mp-pick"
                    aria-selected={same(sel, i, m)}
                    disabled={!i.available && !missing}
                    onFocus={() => setHover(key)}
                    onClick={() => pick(row)}
                  >
                    {!tab && <ProviderBadge instance={i} />}
                    <span className="truncate">{m.name}</span>
                    {rowHidden && <span className="mp-tag">Hidden</span>}
                    {missing && <span className="mp-tag">Set up</span>}
                    {same(sel, i, m) && <Icon name="check" className="h-3.5 w-3.5" />}
                    {!reordering && n < 8 && <kbd className="mp-kbd">{`${isMac ? "⌘" : "Ctrl+"}${n + 1}`}</kbd>}
                  </button>
                  {reordering && (
                    <>
                      {(
                        [
                          [-1, "up", n === 0, "↑"],
                          [1, "down", n === rows.length - 1, "↓"],
                        ] as const
                      ).map(([d, dir, dis, glyph]) => (
                        <button
                          key={dir}
                          type="button"
                          className="mp-move"
                          aria-label={`Move ${m.name} ${dir}`}
                          disabled={dis || Boolean(query.trim())}
                          onClick={() => moveRow(n, n + d)}
                        >
                          {glyph}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="mp-move"
                        aria-label={`${rowHidden ? "Unhide" : "Hide"} ${m.name}`}
                        title={rowHidden ? "Show in picker" : "Hide from picker"}
                        onClick={() => toggleHide(row)}
                      >
                        <Icon name={rowHidden ? "eye" : "eye-off"} className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="mp-star"
                    aria-pressed={fav}
                    aria-label={`${fav ? "Unstar" : "Star"} ${m.name}`}
                    onClick={() =>
                      change(
                        { favorites: fav ? favs.filter((f) => !same(f, i, m)) : [...favs, { instanceId: i.id, model: m.id }].slice(-32) },
                        "change favorites",
                      )
                    }
                  >
                    {fav ? "★" : "☆"}
                  </button>
                </div>
              );
            })}
            {!rows.length && <p className="mp-empty">{tab || query ? "No models match." : "Star a model to keep it here."}</p>}
          </div>
        </div>

        <div className="mp-opts" data-testid="model-options">
          {hi && hiModel?.options?.length ? (
            hiModel.options.map((o) => {
              const v = optionValue(o, sel, hi.id, hiModel.id);
              const set = (value: string) => pick([hi, hiModel], { id: o.id, value });
              return o.kind === "boolean" ? (
                <Switch key={o.id} className="p-2" label={o.label} checked={v === "true"} onCheckedChange={(on) => set(String(on))} />
              ) : (
                <div key={o.id} role="radiogroup" aria-label={o.label} className="flex flex-col">
                  <span className="mp-head">{o.label}</span>
                  {o.choices?.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      role="radio"
                      className="mp-choice"
                      aria-checked={v === c.value}
                      onClick={() => set(c.value)}
                    >
                      {c.label}
                      {v === c.value && <Icon name="check" className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </div>
              );
            })
          ) : (
            <p className="mp-empty">{hiModel ? `${hiModel.name} takes no options.` : ""}</p>
          )}
        </div>
      </div>

      <div className="mp-foot">
        {sel && modes.length > 0 && (
          <div className="mp-modes" role="radiogroup" aria-label="Access mode">
            <span className="mp-label">Access</span>
            {modes.map((c) => (
              <button
                key={c.mode}
                type="button"
                role="radio"
                className="mp-mode"
                aria-checked={sel.mode === c.mode}
                disabled={!c.allowed}
                title={c.reason}
                onClick={() => change({ selection: { ...sel, mode: c.mode } }, "change the access mode")}
              >
                {c.label}
              </button>
            ))}
            <span className="mp-note">{refused.map((c) => `${c.label}: ${c.reason} `)}Proof approvals still apply.</span>
          </div>
        )}
        <div className="mp-bar">
          {activePool && <span data-testid="picker-active-pool" className="mp-tag">{`Pool: ${activePool.label}`}</span>}
          <button
            type="button"
            data-testid="picker-start-afresh"
            className="mp-btn"
            onClick={() => change({ startAfresh: true }, "start afresh", "Next turn will start afresh")}
          >
            Start afresh
          </button>
        </div>
      </div>
    </div>
  );
}
