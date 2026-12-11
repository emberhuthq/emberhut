import { requireOptionalNativeModule, type NativeModule } from "expo";

// The app's Apple Health reader (ios/HealthModule.swift): on an iPhone only, null elsewhere (Android, a build without it).

type HealthEvents = {
  /** Health has new sleep, steps or workouts (in the background too); call `handled()` once they're sent. */
  onChange: () => void;
};

declare class OpenSecondHealth extends NativeModule<HealthEvents> {
  /** Whether this device has Health's data (not an iPad without Health). */
  isAvailable(): boolean;
  /** Health's permission sheet, for the types never asked about; resolves once it's answered. */
  requestAccess(): Promise<boolean>;
  /** The last `count` local days as JSON: `{"days":[...]}`, `{"days":null}` when nothing could be read, `{"locked":true}`. */
  readDays(count: number): Promise<string>;
  /** Starts listening for Health's changes and its hourly background wakes. */
  watch(): void;
  /** Stops them. */
  unwatch(): void;
  /** The last change was sent: Health may let the app sleep. */
  handled(): void;
}

export const healthModule = requireOptionalNativeModule<OpenSecondHealth>("OpenSecondHealth");
