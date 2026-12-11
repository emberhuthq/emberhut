import type { OpenSecondState } from "@/api";
import type { PopsTo } from "./openChat";
import type { RootStackParamList, TabParamList } from "./types";

/** Resolves the task thread room id for `taskId` from explicit param or cached state. */
export function resolveThreadRoom(state: OpenSecondState | undefined, taskId: number, explicit?: number | null): number | null {
  if (explicit != null) return explicit;
  const fromIssue = state?.issues?.find((t) => t.id === taskId)?.threadRoom;
  if (fromIssue != null) return fromIssue;
  const fromList = state?.taskThreads?.find((t) => t.task === taskId)?.room;
  return fromList ?? null;
}

/**
 * Navigation handle usable from both tab screens (`TabScreenProps`) and pushed stack screens (`RootScreenProps`
 * or `useNavigation()`): stack screens expose `popTo`, while tab screens fall back to `navigate("Tabs", ...)`.
 */
export interface RoomNavigator {
  navigate(screen: "Tabs", params: { screen: "Chat"; params: NonNullable<TabParamList["Chat"]> }): void;
  navigate(screen: "Task", params: RootStackParamList["Task"]): void;
  popTo?: PopsTo["popTo"];
}

/** Switches to `room` and opens its Chat tab, popping pushed stack screens cleanly when `popTo` exists. */
export function openRoom(navigation: RoomNavigator, setRoom: (room: number) => void, room: number): void {
  setRoom(room);
  if (typeof navigation.popTo === "function") {
    navigation.popTo("Tabs", { screen: "Chat", params: { room } });
    return;
  }
  navigation.navigate("Tabs", { screen: "Chat", params: { room } });
}

/**
 * Opens a task seamlessly: jumps straight to its Slack-style thread when `threadRoom` is known,
 * or opens the task details page otherwise.
 */
export function openTask(navigation: RoomNavigator, setRoom: (room: number) => void, id: number, threadRoom?: number | null): void {
  if (threadRoom != null) {
    openRoom(navigation, setRoom, threadRoom);
    return;
  }
  navigation.navigate("Task", { id });
}
