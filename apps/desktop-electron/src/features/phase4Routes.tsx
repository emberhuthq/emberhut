import type { ReactNode } from "react";
import type { DesktopRoute } from "@/app/routes.ts";
import type { ThemePage } from "@/design-system/theme/types.ts";
import type { HutStatusSnapshot, SessionTokens } from "@/shared/ipc.ts";
import { BrowserPage } from "./browser/BrowserPage.tsx";
import { CalendarPage } from "./calendar/CalendarPage.tsx";
import { DarkRoomPage } from "./darkRoom/DarkRoomPage.tsx";
import { DiaryPage } from "./diary/DiaryPage.tsx";
import { GoalDetailPage } from "./goals/GoalDetailPage.tsx";
import { GoalsPage } from "./goals/GoalsPage.tsx";
import { HutsPage } from "./huts/HutsPage.tsx";
import { OnboardingFlow } from "./onboarding/OnboardingFlow.tsx";
import { PartyPage } from "./party/PartyPage.tsx";
import { PeoplePage } from "./people/PeoplePage.tsx";
import { NodeDetailsView } from "./projects/NodeDetailsView.tsx";
import { ProjectDetailPage } from "./projects/ProjectDetailPage.tsx";
import { ProjectsPage } from "./projects/ProjectsPage.tsx";
import { QuickNoteView } from "./quickNote/QuickNoteModal.tsx";
import { ScheduledPage } from "./scheduled/ScheduledPage.tsx";
import { SettingsPage } from "./settings/SettingsPage.tsx";
import { WeeklyReportPage } from "./weekly/WeeklyReportPage.tsx";
import { EnvironmentDetailPage } from "./working/EnvironmentDetailPage.tsx";
import { JobDetailPage } from "./working/JobDetailPage.tsx";
import { WorkingPage } from "./working/WorkingPage.tsx";

export interface Phase4RouteContext {
  isMac: boolean;
  onStartHut: () => Promise<HutStatusSnapshot>;
  onStopHut: () => Promise<HutStatusSnapshot>;
  onMintLocalPairCode: () => Promise<string>;
  onSaveSession: (tokens: SessionTokens) => Promise<void>;
  onOpenExternal: (url: string) => void;
  onSyncServerTheme: (page: ThemePage) => void;
}

/** Renders any Phase 4 desktop route, keeping RouteOutlet minimal for clean parallel merges with Phase 3. */
export function renderPhase4Route(route: DesktopRoute, ctx: Phase4RouteContext): ReactNode | null {
  switch (route.kind) {
    case "projects":
      return <ProjectsPage />;
    case "project":
      return <ProjectDetailPage projectId={route.projectId} />;
    case "goals":
      return <GoalsPage />;
    case "goal":
      return <GoalDetailPage goalId={route.goalId} />;
    case "people":
      return <PeoplePage />;
    case "person":
      return <PeoplePage initialPersonId={route.personId} />;
    case "report":
      return <WeeklyReportPage />;
    case "machines":
      return <HutsPage />;
    case "environment":
      return <EnvironmentDetailPage environmentId={route.environmentId} />;
    case "jobs":
      return <WorkingPage />;
    case "job":
      return <JobDetailPage jobId={route.jobId} />;
    case "scheduled":
      return <ScheduledPage />;
    case "nodeDetails":
      return <NodeDetailsView roomId={route.roomId} />;
    case "settings":
      return (
        <SettingsPage
          initialPane={route.pane}
          isMac={ctx.isMac}
          onStartHut={ctx.onStartHut}
          onStopHut={ctx.onStopHut}
          onMintLocalPairCode={ctx.onMintLocalPairCode}
          onSyncServerTheme={ctx.onSyncServerTheme}
        />
      );
    case "calendar":
      return <CalendarPage />;
    case "diary":
      return <DiaryPage />;
    case "note":
      return <QuickNoteView />;
    case "party":
      return <PartyPage partyId={route.partyId} />;
    case "dark":
      return <DarkRoomPage />;
    case "browser":
      return <BrowserPage />;
    case "onboarding":
      return (
        <OnboardingFlow
          onStartHut={ctx.onStartHut}
          onMintLocalPairCode={ctx.onMintLocalPairCode}
          onSaveSession={ctx.onSaveSession}
          onSyncServerTheme={ctx.onSyncServerTheme}
        />
      );
    default:
      return null;
  }
}
