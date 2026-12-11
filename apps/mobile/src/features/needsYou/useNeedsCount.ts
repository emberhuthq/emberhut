import { selectActionGone } from "@/state/actions";
import { useActions } from "@/state/hooks";
import { useOpenSecondState } from "@/state/queries";
import { needsSummary, type NeedsSummary } from "./model";

/** What waits on you, as every count of it says it (needsSummary): the server's one count when it sends one. */
export function useNeedsSummary(): NeedsSummary {
  const state = useOpenSecondState();
  const gone = useActions(selectActionGone);
  return needsSummary(state.data, gone);
}

/** The Needs you tab's badge: the same number as the Tasks list's row and the rooms' counts. */
export function useNeedsCount(): number {
  return useNeedsSummary().total;
}
