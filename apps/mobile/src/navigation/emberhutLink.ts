import { linkSchemes } from "@/config/constants";

/**
 * An app link (emberhut://) as the screen it opens: a task, a project, a session, the browser,
 * the parties or one party, the pending approvals or one request, the diary or a quick note.
 */
export type EmberhutLink =
  | { screen: "Task" | "Project" | "Party" | "Approval"; id: number }
  | { screen: "Session"; id: string }
  | { screen: "Browser" }
  | { screen: "Parties" }
  | { screen: "Approvals" }
  | { screen: "Diary" }
  | { screen: "QuickNote" };

const numbered = { task: "Task", project: "Project", party: "Party", approval: "Approval" } as const;

/** Path under the app scheme used as Clerk's OAuth callback redirect (`emberhut://sso-callback`). */
export const SSO_CALLBACK_PATH = "sso-callback";

/** Redirect URL passed to Clerk's `useSSO().startSSOFlow`. */
export const SSO_REDIRECT_URL = `${linkSchemes[0]}${SSO_CALLBACK_PATH}`;

/** True when `url` is an OAuth callback intended for `expo-web-browser` / `expo-auth-session`, not screen navigation. */
export function isSsoCallbackUrl(url: string): boolean {
  const scheme = linkSchemes.find((s) => url.startsWith(s));
  if (scheme === undefined) return false;
  return /^sso-callback(?=$|[/?#])/i.test(url.slice(scheme.length));
}

export function emberhutLink(url: string): EmberhutLink | null {
  const scheme = linkSchemes.find((s) => url.startsWith(s));
  if (scheme === undefined) return null;
  // The kind ends at the path's end, a slash, a query or a fragment: `approvalsfoo` is no kind.
  const match = /^(task|project|session|browser|party|approvals|approval|diary|note)(?=$|[/?#])(?:\/([^?#]+))?/.exec(
    url.slice(scheme.length),
  );
  if (!match) return null;
  const [, kind, rest] = match;
  if (kind === "browser") return { screen: "Browser" };
  if (kind === "party" && !rest) return { screen: "Parties" };
  if (kind === "approvals") return rest ? null : { screen: "Approvals" };
  if (kind === "diary") return rest ? null : { screen: "Diary" };
  if (kind === "note") return rest ? null : { screen: "QuickNote" };
  if (!rest) return null;
  if (kind === "session") return { screen: "Session", id: decodeURIComponent(rest) };
  const id = Number(rest);
  return Number.isInteger(id) && id > 0 ? { screen: numbered[kind as keyof typeof numbered], id } : null;
}
