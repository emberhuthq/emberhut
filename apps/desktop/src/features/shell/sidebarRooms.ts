import type { AgentRow, RoomRow } from "@/api/types.ts";

export const MAIN_AGENT_ID = "main";

/** An external agent paired with its sidebar room row (constructed from agent state when omitted from `rooms`). */
export interface AgentRoom {
  room: RoomRow;
  agent: AgentRow;
}

export interface SidebarRoomsPartition {
  mainRoom: RoomRow | undefined;
  openRegularRooms: RoomRow[];
  foldedRegularRooms: RoomRow[];
  regularRooms: RoomRow[];
  agentRooms: AgentRoom[];
}

export const isMain = (r: RoomRow): boolean => r.project === null || r.project === undefined;
export const isTaskThread = (r: RoomRow): boolean => r.task != null;
export const isArchived = (r: RoomRow): boolean => r.status === "archived";
export const isPaused = (r: RoomRow): boolean => r.status === "paused";

/** Open non-thread rooms (Main plus active project rooms in server order). */
export const openRooms = (rooms: readonly RoomRow[]): RoomRow[] => rooms.filter((r) => !isTaskThread(r) && (r.active || isMain(r)));

/** Folded non-thread project rooms (paused/inactive, excluding archived rooms). */
export const foldedRooms = (rooms: readonly RoomRow[]): RoomRow[] =>
  rooms.filter((r) => !isTaskThread(r) && !r.active && !isMain(r) && !isArchived(r));

/**
 * Splits regular workspace rooms from configured external agents' rooms.
 * Every non-`main` agent owns its own room listed under External Agents rather than inside `Rooms`.
 */
export function splitAgentRooms(
  rooms: readonly RoomRow[],
  agents: readonly AgentRow[] | null | undefined,
): { rooms: RoomRow[]; agents: AgentRoom[] } {
  const byRoom = new Map<number, AgentRow>();
  for (const agent of agents ?? []) {
    if (agent.id !== MAIN_AGENT_ID) {
      byRoom.set(agent.room, agent);
    }
  }

  const own: AgentRoom[] = [...byRoom.values()].map((agent) => {
    const row = rooms.find((r) => r.id === agent.room);
    const room: RoomRow = row
      ? { ...row, name: agent.name }
      : { id: agent.room, name: agent.name, unread: 0, needs: 0, busy: false, active: agent.enabled };
    return { room, agent };
  });

  return {
    rooms: rooms.filter((r) => !byRoom.has(r.id) && !isTaskThread(r)),
    agents: own,
  };
}

/** Partitions workspace rooms into Main, regular Rooms (open then paused), and External Agents. */
export function listSidebarRooms(rooms: readonly RoomRow[], agents: readonly AgentRow[] | null | undefined): SidebarRoomsPartition {
  const split = splitAgentRooms(rooms, agents);
  const mainRoom = split.rooms.find((r) => r.id === 1) ?? split.rooms.find((r) => isMain(r));
  const mainId = mainRoom?.id ?? 1;
  const openRegularRooms = openRooms(split.rooms).filter((r) => r.id !== mainId);
  const foldedRegularRooms = foldedRooms(split.rooms).filter((r) => r.id !== mainId);
  return {
    mainRoom,
    openRegularRooms,
    foldedRegularRooms,
    regularRooms: [...openRegularRooms, ...foldedRegularRooms],
    agentRooms: split.agents,
  };
}

/** Secondary status line for an external agent row (`Working…`, `Works for …`, `Off`, or `Paused`). */
export function agentSubtitle(agent: AgentRow, room: RoomRow): string | undefined {
  if (room.busy) return room.doing ?? "Working…";
  const parts: string[] = [];
  const principal = agent.principal?.trim();
  if (principal) parts.push(`Works for ${principal}`);
  if (!agent.enabled) parts.push("Off");
  else if (isPaused(room)) parts.push("Paused");
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
