/**
 * The tasks' model: what the runners' coding sessions run on when neither the session nor its task names a model
 * (`GET`/`POST /api/tasks-model`). None: each runner's own default. A Gemini model runs on the runner's ACP agent
 * (`agy acp`), with no Claude account.
 */

import type { ModelChoice, ModelOption } from "./emberModel";

/** `GET /api/tasks-model` (and `POST`'s answer). */
export interface TasksModel {
  /** The model of every session that names none; none: each runner's own default. */
  default?: ModelChoice | null;
  /** The default's name for people ("Each runner's default" when there is none). */
  label: string;
  options: ModelOption[];
}

/** `POST /api/tasks-model`: a new default; `choice: null` goes back to each runner's own. */
export interface TasksModelChange {
  choice: ModelChoice | null;
}
