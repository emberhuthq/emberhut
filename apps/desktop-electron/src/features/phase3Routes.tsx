import type { ReactNode } from "react";
import type { DesktopRoute } from "@/app/routes.ts";
import { ApprovalDetailPage } from "@/features/approvals/ApprovalDetailPage.tsx";
import { ApprovalsPage } from "@/features/approvals/ApprovalsPage.tsx";
import { NeedsYouPage } from "@/features/needsYou/NeedsYouPage.tsx";
import { SessionDetailPage } from "@/features/sessions/SessionDetailPage.tsx";
import { SessionsPage } from "@/features/sessions/SessionsPage.tsx";
import { TaskDetailPage } from "@/features/tasks/TaskDetailPage.tsx";
import { TasksPage } from "@/features/tasks/TasksPage.tsx";

export type Phase3Route = Extract<DesktopRoute, { kind: "needs" | "tasks" | "task" | "sessions" | "session" | "approvals" | "approval" }>;

export interface Phase3RouteRenderProps {
  isMac: boolean;
  onOpenExternal: (url: string) => void;
}

/** Single disjoint route registry for all Phase 3 productivity views. */
export function renderPhase3Route(route: Phase3Route, { isMac, onOpenExternal }: Phase3RouteRenderProps): ReactNode {
  switch (route.kind) {
    case "needs":
      return <NeedsYouPage onOpenExternal={onOpenExternal} />;
    case "tasks":
      return <TasksPage initialViewId={route.viewId} />;
    case "task":
      return <TaskDetailPage taskId={route.taskId} isMac={isMac} onOpenExternal={onOpenExternal} />;
    case "sessions":
      return <SessionsPage isMac={isMac} />;
    case "session":
      return <SessionDetailPage sessionId={route.sessionId} agentId={route.agentId} isMac={isMac} onOpenExternal={onOpenExternal} />;
    case "approvals":
      return <ApprovalsPage />;
    case "approval":
      return <ApprovalDetailPage approvalId={route.approvalId} />;
  }
}
