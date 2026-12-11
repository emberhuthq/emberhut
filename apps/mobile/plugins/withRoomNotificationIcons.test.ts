import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExpoConfig } from "expo/config";

const req = createRequire(import.meta.url);

type PluginModule = ((config: ExpoConfig, props?: { enableExtension?: boolean }) => ExpoConfig) & {
  EXTENSION_ENV_VAR: string;
  EXTENSION_TARGET_NAME: string;
  COMMUNICATION_ENTITLEMENT: string;
  SEND_MESSAGE_INTENT: string;
  isExtensionEnabled: (props?: { enableExtension?: boolean }, env?: Record<string, string | undefined>) => boolean;
  extensionBundleId: (appBundleId: string) => string;
  applyInfoPlist: (infoPlist: Record<string, unknown>) => Record<string, unknown>;
  applyEntitlements: (entitlements: Record<string, unknown>) => Record<string, unknown>;
  buildExtensionInfoPlist: () => string;
  buildExtensionEntitlementsPlist: () => string;
  writeExtensionFiles: (platformProjectRoot: string) => void;
  applyXcodeProject: (
    project: unknown,
    options: { appBundleId: string; marketingVersion?: string; buildNumber?: string; appleTeamId?: string },
  ) => unknown;
  findTargetUuid: (project: unknown, targetName: string) => string | null;
};

const plugin = req("./withRoomNotificationIcons.js") as PluginModule;
const expoConfigPluginsPath = req.resolve("expo/config-plugins");
const atExpoConfigPluginsPath = req.resolve("@expo/config-plugins", { paths: [expoConfigPluginsPath] });
const xcode = req(req.resolve("xcode", { paths: [atExpoConfigPluginsPath] })) as {
  project: (path: string) => { parseSync: () => void; writeSync: () => string };
};

const MINIMAL_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 54;
	objects = {
/* Begin PBXBuildFile section */
/* End PBXBuildFile section */
/* Begin PBXContainerItemProxy section */
/* End PBXContainerItemProxy section */
/* Begin PBXCopyFilesBuildPhase section */
/* End PBXCopyFilesBuildPhase section */
/* Begin PBXFileReference section */
		13B07F961A680F5B00A75B9A /* OpenSecond.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = OpenSecond.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */
/* Begin PBXFrameworksBuildPhase section */
		13B07F8C1A680F5B00A75B9A /* Frameworks */ = {
			isa = PBXFrameworksBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXFrameworksBuildPhase section */
/* Begin PBXGroup section */
		832341AE1AAA6A7D00B99B32 /* Libraries */ = {
			isa = PBXGroup;
			children = (
			);
			name = Libraries;
			sourceTree = "<group>";
		};
		83CBB9F61A601CBA00E9B192 = {
			isa = PBXGroup;
			children = (
				832341AE1AAA6A7D00B99B32 /* Libraries */,
				83CBBA001A601CBA00E9B192 /* Products */,
			);
			indentWidth = 2;
			sourceTree = "<group>";
			tabWidth = 2;
		};
		83CBBA001A601CBA00E9B192 /* Products */ = {
			isa = PBXGroup;
			children = (
				13B07F961A680F5B00A75B9A /* OpenSecond.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
/* End PBXGroup section */
/* Begin PBXNativeTarget section */
		13B07F861A680F5B00A75B9A /* OpenSecond */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "OpenSecond" */;
			buildPhases = (
				13B07F8C1A680F5B00A75B9A /* Frameworks */,
			);
			buildRules = (
			);
			dependencies = (
			);
			name = OpenSecond;
			productName = OpenSecond;
			productReference = 13B07F961A680F5B00A75B9A /* OpenSecond.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */
/* Begin PBXProject section */
		83CBB9F71A601CBA00E9B192 /* Project object */ = {
			isa = PBXProject;
			attributes = {
				LastUpgradeCheck = 1130;
				TargetAttributes = {
					13B07F861A680F5B00A75B9A = {
						LastSwiftMigration = 1120;
					};
				};
			};
			buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "OpenSecond" */;
			compatibilityVersion = "Xcode 12.0";
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (
				en,
				Base,
			);
			mainGroup = 83CBB9F61A601CBA00E9B192;
			productRefGroup = 83CBBA001A601CBA00E9B192 /* Products */;
			projectDirPath = "";
			projectRoot = "";
			targets = (
				13B07F861A680F5B00A75B9A /* OpenSecond */,
			);
		};
/* End PBXProject section */
/* Begin PBXResourcesBuildPhase section */
/* End PBXResourcesBuildPhase section */
/* Begin PBXSourcesBuildPhase section */
/* End PBXSourcesBuildPhase section */
/* Begin PBXTargetDependency section */
/* End PBXTargetDependency section */
/* Begin XCBuildConfiguration section */
		13B07F941A680F5B00A75B9A /* Debug */ = {
			isa = PBXBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = ai.opensecond.mobile;
			};
			name = Debug;
		};
		13B07F951A680F5B00A75B9A /* Release */ = {
			isa = PBXBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = ai.opensecond.mobile;
			};
			name = Release;
		};
		83CBB9FB1A601CBA00E9B192 /* Debug */ = {
			isa = PBXBuildConfiguration;
			buildSettings = {
			};
			name = Debug;
		};
		83CBB9FC1A601CBA00E9B192 /* Release */ = {
			isa = PBXBuildConfiguration;
			buildSettings = {
			};
			name = Release;
		};
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
		13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "OpenSecond" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				13B07F941A680F5B00A75B9A /* Debug */,
				13B07F951A680F5B00A75B9A /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
		83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "OpenSecond" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				83CBB9FB1A601CBA00E9B192 /* Debug */,
				83CBB9FC1A601CBA00E9B192 /* Release */,
			);
			defaultConfigurationIsVisible = 0;
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`;

describe("withRoomNotificationIcons config plugin", () => {
  it("keeps communication entitlement and Xcode extension disabled by default for single-profile signing safety", () => {
    expect(plugin.isExtensionEnabled(undefined, {})).toBe(false);
    expect(plugin.isExtensionEnabled(undefined, { OPENSECOND_IOS_NOTIFICATION_EXTENSION: "0" })).toBe(false);
    expect(plugin.isExtensionEnabled({ enableExtension: false }, { OPENSECOND_IOS_NOTIFICATION_EXTENSION: "1" })).toBe(false);
    expect(plugin.isExtensionEnabled(undefined, { OPENSECOND_IOS_NOTIFICATION_EXTENSION: "1" })).toBe(true);
    expect(plugin.isExtensionEnabled({ enableExtension: true }, {})).toBe(true);

    const baseConfig: ExpoConfig = {
      name: "OpenSecond",
      slug: "opensecond",
      ios: { bundleIdentifier: "ai.opensecond.mobile", entitlements: { "com.apple.developer.healthkit": true } },
    };
    const out = plugin(baseConfig, { enableExtension: false }) as ExpoConfig & {
      mods?: { ios?: Record<string, unknown> };
    };
    expect(out.mods?.ios?.infoPlist).toBeDefined();
    expect(out.mods?.ios?.entitlements).toBeUndefined();
    expect(out.mods?.ios?.dangerous).toBeUndefined();
    expect(out.mods?.ios?.xcodeproj).toBeUndefined();
    expect(out.ios?.entitlements).not.toHaveProperty(plugin.COMMUNICATION_ENTITLEMENT);
  });

  it("attaches Info.plist, communication entitlement, dangerous file mod, and xcodeproj mod when enabled", () => {
    const baseConfig: ExpoConfig = {
      name: "OpenSecond",
      slug: "opensecond",
      ios: { bundleIdentifier: "ai.opensecond.mobile" },
    };
    const out = plugin(baseConfig, { enableExtension: true }) as ExpoConfig & {
      mods?: { ios?: Record<string, unknown> };
    };
    expect(out.mods?.ios?.infoPlist).toBeDefined();
    expect(out.mods?.ios?.entitlements).toBeDefined();
    expect(out.mods?.ios?.dangerous).toBeDefined();
    expect(out.mods?.ios?.xcodeproj).toBeDefined();
  });

  it("adds NSUserActivityTypes INSendMessageIntent and communication entitlement idempotently", () => {
    const plist = plugin.applyInfoPlist({ NSUserActivityTypes: ["NSUserActivityTypeBrowsingWeb"] });
    expect(plist.NSUserActivityTypes).toEqual(["NSUserActivityTypeBrowsingWeb", "INSendMessageIntent"]);
    expect(plugin.applyInfoPlist(plist).NSUserActivityTypes).toEqual(["NSUserActivityTypeBrowsingWeb", "INSendMessageIntent"]);

    const entitlements = plugin.applyEntitlements({ "com.apple.developer.healthkit": true });
    expect(entitlements).toEqual({
      "com.apple.developer.healthkit": true,
      "com.apple.developer.usernotifications.communication": true,
    });
  });

  it("writes NotificationService Swift source, Info.plist, and entitlements and wires the Xcode target idempotently", () => {
    const dir = mkdtempSync(join(tmpdir(), "opensecond-nse-"));
    try {
      plugin.writeExtensionFiles(dir);
      const swiftDst = join(dir, "NotificationService", "NotificationService.swift");
      const plistDst = join(dir, "NotificationService", "Info.plist");
      const entDst = join(dir, "NotificationService", "NotificationService.entitlements");

      expect(existsSync(swiftDst)).toBe(true);
      expect(existsSync(plistDst)).toBe(true);
      expect(existsSync(entDst)).toBe(true);

      const swift = readFileSync(swiftDst, "utf8");
      expect(swift).toContain("UNNotificationServiceExtension");
      expect(swift).toContain("INSendMessageIntent");
      expect(swift).toContain("INPerson");
      expect(swift).toContain("INImage");
      expect(swift).toContain("UIGraphicsImageRenderer");
      expect(swift).toContain("isSafeRelativeImagePath");

      const extPlist = readFileSync(plistDst, "utf8");
      expect(extPlist).toContain("com.apple.usernotifications.service");
      expect(extPlist).toContain("$(PRODUCT_MODULE_NAME).NotificationService");

      const extEnt = readFileSync(entDst, "utf8");
      expect(extEnt).toContain("com.apple.developer.usernotifications.communication");

      const pbxPath = join(dir, "project.pbxproj");
      writeFileSync(pbxPath, MINIMAL_PBXPROJ, "utf8");
      const proj = xcode.project(pbxPath);
      proj.parseSync();

      plugin.applyXcodeProject(proj, {
        appBundleId: "ai.opensecond.mobile",
        marketingVersion: "0.1.0",
        buildNumber: "10010",
        appleTeamId: "ABCDE12345",
      });
      const firstWrite = proj.writeSync();

      expect(plugin.findTargetUuid(proj, "NotificationService")).not.toBeNull();
      expect(firstWrite).toContain("ai.opensecond.mobile.NotificationService");
      expect(firstWrite).toContain("NotificationService/Info.plist");
      expect(firstWrite).toContain("NotificationService/NotificationService.entitlements");
      expect(firstWrite).toContain("NotificationService.swift");
      expect(firstWrite).toContain("Intents.framework");
      expect(firstWrite).toContain("UserNotifications.framework");
      expect(firstWrite).toContain("ABCDE12345");

      plugin.applyXcodeProject(proj, {
        appBundleId: "ai.opensecond.mobile",
        marketingVersion: "0.1.0",
        buildNumber: "10010",
        appleTeamId: "ABCDE12345",
      });
      expect(proj.writeSync()).toBe(firstWrite);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
