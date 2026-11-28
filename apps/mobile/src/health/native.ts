import { Platform } from "react-native";
import { healthModule } from "../../modules/health";
import { readOf } from "./read";
import type { HealthPlatform } from "./sharing";

// The app's Apple Health reader (modules/health) behind HealthPlatform: on an iPhone only.

/** The phone's time zone, when the system says. */
function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

function appleHealthOf(native: NonNullable<typeof healthModule>): HealthPlatform {
  return {
    async requestAccess() {
      await native.requestAccess();
    },
    async read(days) {
      return readOf(await native.readDays(days));
    },
    watch: () => native.watch(),
    unwatch: () => native.unwatch(),
    onChange(listener) {
      const subscription = native.addListener("onChange", listener);
      return () => subscription.remove();
    },
    handled: () => native.handled(),
    timeZone,
  };
}

/** Apple Health on this phone; null on Android and on an iPhone without Health's data. */
export const appleHealth: HealthPlatform | null =
  Platform.OS === "ios" && healthModule !== null && healthModule.isAvailable() ? appleHealthOf(healthModule) : null;
