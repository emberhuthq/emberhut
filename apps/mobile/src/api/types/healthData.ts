/**
 * `POST /api/health`: the phone's daily Health summaries, one per day (a day sent again replaces it on the server), never
 * raw samples. `why`: the phone sent no days and says why. `tz`: the phone's time zone, whose calendar days these are.
 */
export interface HealthUpload {
  days: { date: string; [field: string]: unknown }[];
  why?: string;
  tz?: string;
}

/** The server's answer: how many days it kept. */
export interface HealthSaved {
  ok: boolean;
  saved: number;
}
