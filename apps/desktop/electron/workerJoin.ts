import path from "node:path";

import type { AccountJoinHomeResult, AccountLinkedMachine } from "../src/shared/ipc.ts";
import { findRunnerBinary, joinHomeAsDevice } from "./joinHome.ts";
import { installRunner } from "./runnerInstall.ts";

/**
 * Joins `home` as this computer: finds the worker program (or fetches this release's copy) and runs its `join`. Built as
 * its own chunk (`dist/main/worker-join.cjs`), which the main process loads only when someone joins a Home.
 */
export function joinThisComputer(options: {
  home: AccountLinkedMachine;
  token: string;
  machineKeyPath: string;
  version: string;
  userDataDir: string;
  homeDir: string;
  exePath: string;
  resourcesPath?: string;
  isExecutableFile: (target: string) => boolean;
}): Promise<AccountJoinHomeResult> {
  return joinHomeAsDevice({
    home: options.home,
    token: options.token,
    machineKeyPath: options.machineKeyPath,
    resolveRunner: async () =>
      findRunnerBinary({
        platform: process.platform,
        exePath: options.exePath,
        ...(options.resourcesPath ? { resourcesPath: options.resourcesPath } : {}),
        homeDir: options.homeDir,
        env: process.env,
        isExecutableFile: options.isExecutableFile,
      }) ??
      installRunner({
        version: options.version,
        platform: process.platform,
        arch: process.arch,
        dir: path.join(options.userDataDir, "worker"),
      }),
  });
}
