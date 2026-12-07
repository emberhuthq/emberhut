import type { IconName } from "@/ui";
import type { RootStackParamList, TabParamList } from "./types";

/** Where a drawer row goes: one of the tabs, or a screen of the root stack that takes no params. */
export type DrawerTarget =
  | { kind: "tab"; tab: keyof TabParamList }
  | {
      kind: "screen";
      screen: Extract<keyof RootStackParamList, "Rooms" | "AboutYou" | "Agents" | "Machines" | "Diary" | "Browser" | "Settings">;
    };

export interface DrawerItem {
  id: string;
  label: string;
  icon: IconName;
  target: DrawerTarget;
}

export interface DrawerGroup {
  id: string;
  /** No title: the flat primary group at the top. */
  title?: string;
  items: DrawerItem[];
}

/**
 * The navigation drawer's rows, grouped as the desktop sidebar is: a flat primary group (Chat, Needs you, Tasks,
 * Rooms), then the quieter Vault and Tools; Settings sits on its own at the foot (`footer`).
 */
export function navDrawerGroups(): { groups: DrawerGroup[]; footer: DrawerItem } {
  return {
    groups: [
      {
        id: "primary",
        items: [
          { id: "chat", label: "Chat", icon: "chatbubble-outline", target: { kind: "tab", tab: "Chat" } },
          { id: "needs", label: "Needs you", icon: "hand-left-outline", target: { kind: "tab", tab: "NeedsYou" } },
          { id: "tasks", label: "Tasks", icon: "checkbox-outline", target: { kind: "tab", tab: "Tasks" } },
          { id: "rooms", label: "Rooms", icon: "chatbubbles-outline", target: { kind: "screen", screen: "Rooms" } },
        ],
      },
      {
        id: "vault",
        title: "Vault",
        items: [
          { id: "memory", label: "About you & memory", icon: "person-circle-outline", target: { kind: "screen", screen: "AboutYou" } },
          { id: "agents", label: "Agents", icon: "people-outline", target: { kind: "screen", screen: "Agents" } },
          { id: "devices", label: "Devices", icon: "desktop-outline", target: { kind: "screen", screen: "Machines" } },
        ],
      },
      {
        id: "tools",
        title: "Tools",
        items: [
          { id: "diary", label: "Diary", icon: "book-outline", target: { kind: "screen", screen: "Diary" } },
          { id: "browser", label: "Browser", icon: "browsers-outline", target: { kind: "screen", screen: "Browser" } },
        ],
      },
    ],
    footer: { id: "settings", label: "Settings", icon: "settings-outline", target: { kind: "screen", screen: "Settings" } },
  };
}
