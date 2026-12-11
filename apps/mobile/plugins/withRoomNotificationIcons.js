// @ts-check
// iOS Communication Notifications support (`INSendMessageIntent` + optional `NotificationService` NSE target).
//
// Signing safety: adding an extra `app_extension` target and `com.apple.developer.usernotifications.communication`
// requires a second provisioning profile (`<appBundleId>.NotificationService`) and Apple Communication Notifications
// capability in Apple Developer Portal. Both stay disabled unless OPENSECOND_IOS_NOTIFICATION_EXTENSION=1 is set
// (or `{ enableExtension: true }` is passed), keeping single-profile TestFlight / App Store builds signing-clean.
const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("expo/config-plugins");

const EXTENSION_ENV_VAR = "OPENSECOND_IOS_NOTIFICATION_EXTENSION";
const EXTENSION_TARGET_NAME = "NotificationService";
const COMMUNICATION_ENTITLEMENT = "com.apple.developer.usernotifications.communication";
const SEND_MESSAGE_INTENT = "INSendMessageIntent";
const SWIFT_SOURCE_NAME = "NotificationService.swift";
const EXTENSION_PLIST_NAME = "Info.plist";
const EXTENSION_ENTITLEMENTS_NAME = "NotificationService.entitlements";

/**
 * @typedef {{ enableExtension?: boolean }} RoomNotificationPluginOptions
 */

/**
 * Whether adding the NotificationService Xcode extension target and communication entitlement is explicitly enabled.
 * @param {RoomNotificationPluginOptions | undefined} props
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
function isExtensionEnabled(props, env = process.env) {
  if (props && typeof props.enableExtension === "boolean") return props.enableExtension;
  return env[EXTENSION_ENV_VAR] === "1";
}

/**
 * @param {string} appBundleId
 * @returns {string}
 */
function extensionBundleId(appBundleId) {
  return `${appBundleId}.${EXTENSION_TARGET_NAME}`;
}

/**
 * Ensures `NSUserActivityTypes` contains `"INSendMessageIntent"`, preserving existing entries without duplicates.
 * @param {import("expo/config-plugins").InfoPlist} infoPlist
 * @returns {import("expo/config-plugins").InfoPlist}
 */
function applyInfoPlist(infoPlist) {
  const existing = Array.isArray(infoPlist.NSUserActivityTypes)
    ? infoPlist.NSUserActivityTypes.filter((item) => typeof item === "string")
    : [];
  if (!existing.includes(SEND_MESSAGE_INTENT)) {
    infoPlist.NSUserActivityTypes = [...existing, SEND_MESSAGE_INTENT];
  } else {
    infoPlist.NSUserActivityTypes = existing;
  }
  return infoPlist;
}

/**
 * Adds Apple's Communication Notifications entitlement to the main app entitlements dictionary.
 * @param {Record<string, unknown>} entitlements
 * @returns {Record<string, unknown>}
 */
function applyEntitlements(entitlements) {
  entitlements[COMMUNICATION_ENTITLEMENT] = true;
  return entitlements;
}

/**
 * XML contents for `ios/NotificationService/Info.plist`.
 * @returns {string}
 */
function buildExtensionInfoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>${EXTENSION_TARGET_NAME}</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>XPC!</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key>
    <string>$(PRODUCT_MODULE_NAME).NotificationService</string>
  </dict>
</dict>
</plist>
`;
}

/**
 * XML contents for `ios/NotificationService/NotificationService.entitlements`.
 * @returns {string}
 */
function buildExtensionEntitlementsPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>${COMMUNICATION_ENTITLEMENT}</key>
  <true/>
</dict>
</plist>
`;
}

/**
 * @param {string} value
 * @returns {string}
 */
function stripQuotes(value) {
  return value.replace(/^"+|"+$/g, "");
}

/**
 * @param {import("expo/config-plugins").XcodeProject} project
 * @param {string} targetName
 * @returns {string | null}
 */
function findTargetUuid(project, targetName) {
  const targets = project.pbxNativeTargetSection();
  for (const [key, entry] of Object.entries(targets)) {
    if (key.endsWith("_comment") || typeof entry !== "object" || entry === null) continue;
    if (typeof entry.name === "string" && stripQuotes(entry.name) === targetName) {
      return key;
    }
  }
  return null;
}

/**
 * Copies `plugins/ios/NotificationService.swift` and writes the extension Info.plist and entitlements into `ios/NotificationService/`.
 * @param {string} platformProjectRoot
 */
function writeExtensionFiles(platformProjectRoot) {
  const targetDir = path.join(platformProjectRoot, EXTENSION_TARGET_NAME);
  fs.mkdirSync(targetDir, { recursive: true });
  const swiftSrc = require.resolve("./ios/NotificationService.swift");
  fs.copyFileSync(swiftSrc, path.join(targetDir, SWIFT_SOURCE_NAME));
  fs.writeFileSync(path.join(targetDir, EXTENSION_PLIST_NAME), buildExtensionInfoPlist(), "utf8");
  fs.writeFileSync(path.join(targetDir, EXTENSION_ENTITLEMENTS_NAME), buildExtensionEntitlementsPlist(), "utf8");
}

/**
 * Adds the `NotificationService` app extension target to an iOS XcodeProject, idempotently.
 * @param {import("expo/config-plugins").XcodeProject} project
 * @param {{
 *   appBundleId: string;
 *   marketingVersion?: string;
 *   buildNumber?: string;
 *   appleTeamId?: string;
 * }} options
 * @returns {import("expo/config-plugins").XcodeProject}
 */
function applyXcodeProject(project, options) {
  if (findTargetUuid(project, EXTENSION_TARGET_NAME) !== null) {
    return project;
  }

  const target = project.addTarget(EXTENSION_TARGET_NAME, "app_extension", EXTENSION_TARGET_NAME);
  const group = project.addPbxGroup(
    [SWIFT_SOURCE_NAME, EXTENSION_PLIST_NAME, EXTENSION_ENTITLEMENTS_NAME],
    EXTENSION_TARGET_NAME,
    EXTENSION_TARGET_NAME,
  );

  const firstProject = project.getFirstProject();
  const mainGroupKey = firstProject.firstProject.mainGroup;
  const mainGroup = project.getPBXGroupByKey(mainGroupKey);
  if (mainGroup && Array.isArray(mainGroup.children)) {
    const children = /** @type {{ value?: string; comment?: string }[]} */ (mainGroup.children);
    if (!children.some((child) => child.value === group.uuid)) {
      children.push({ value: group.uuid, comment: EXTENSION_TARGET_NAME });
    }
  }

  project.addBuildPhase([SWIFT_SOURCE_NAME], "PBXSourcesBuildPhase", "Sources", target.uuid, undefined, undefined);
  project.addBuildPhase(
    ["System/Library/Frameworks/Intents.framework", "System/Library/Frameworks/UserNotifications.framework"],
    "PBXFrameworksBuildPhase",
    "Frameworks",
    target.uuid,
    "frameworks",
    undefined,
  );

  const extBundle = extensionBundleId(options.appBundleId);
  const configLists = project.pbxXCConfigurationList();
  const buildConfigs = project.pbxXCBuildConfigurationSection();
  const targetConfigList = configLists[String(target.pbxNativeTarget.buildConfigurationList)];
  if (targetConfigList && Array.isArray(targetConfigList.buildConfigurations)) {
    for (const ref of targetConfigList.buildConfigurations) {
      const cfg = buildConfigs[String(ref.value)];
      if (!cfg || typeof cfg !== "object" || !cfg.buildSettings) continue;
      cfg.buildSettings.PRODUCT_BUNDLE_IDENTIFIER = `"${extBundle}"`;
      cfg.buildSettings.PRODUCT_NAME = `"${EXTENSION_TARGET_NAME}"`;
      cfg.buildSettings.INFOPLIST_FILE = `"${EXTENSION_TARGET_NAME}/${EXTENSION_PLIST_NAME}"`;
      cfg.buildSettings.CODE_SIGN_ENTITLEMENTS = `"${EXTENSION_TARGET_NAME}/${EXTENSION_ENTITLEMENTS_NAME}"`;
      cfg.buildSettings.IPHONEOS_DEPLOYMENT_TARGET = "15.1";
      cfg.buildSettings.SWIFT_VERSION = "5.0";
      cfg.buildSettings.TARGETED_DEVICE_FAMILY = `"1"`;
      cfg.buildSettings.SKIP_INSTALL = "YES";
      cfg.buildSettings.CODE_SIGN_STYLE = "Automatic";
      if (options.marketingVersion) cfg.buildSettings.MARKETING_VERSION = options.marketingVersion;
      if (options.buildNumber) cfg.buildSettings.CURRENT_PROJECT_VERSION = options.buildNumber;
      if (options.appleTeamId) cfg.buildSettings.DEVELOPMENT_TEAM = options.appleTeamId;
    }
  }

  const attributes = firstProject.firstProject.attributes;
  if (attributes && typeof attributes === "object") {
    attributes.TargetAttributes = attributes.TargetAttributes ?? {};
    attributes.TargetAttributes[String(target.uuid)] = {
      ProvisioningStyle: "Automatic",
      ...(options.appleTeamId ? { DevelopmentTeam: options.appleTeamId } : {}),
    };
  }

  return project;
}

/** @type {import("expo/config-plugins").ConfigPlugin<RoomNotificationPluginOptions | undefined>} */
const withRoomNotificationIcons = (config, props) => {
  config = withInfoPlist(config, (mod) => {
    mod.modResults = applyInfoPlist(mod.modResults);
    return mod;
  });

  if (!isExtensionEnabled(props)) {
    return config;
  }

  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults = /** @type {import("expo/config-plugins").ExportedConfigWithProps["modResults"]} */ (applyEntitlements(mod.modResults));
    return mod;
  });

  config = withDangerousMod(config, [
    "ios",
    (mod) => {
      writeExtensionFiles(mod.modRequest.platformProjectRoot);
      return mod;
    },
  ]);

  config = withXcodeProject(config, (mod) => {
    const appBundleId = mod.ios?.bundleIdentifier ?? "ai.opensecond.mobile";
    mod.modResults = applyXcodeProject(mod.modResults, {
      appBundleId,
      marketingVersion: mod.version,
      buildNumber: mod.ios?.buildNumber,
      appleTeamId: mod.ios?.appleTeamId,
    });
    return mod;
  });

  return config;
};

module.exports = withRoomNotificationIcons;
module.exports.EXTENSION_ENV_VAR = EXTENSION_ENV_VAR;
module.exports.EXTENSION_TARGET_NAME = EXTENSION_TARGET_NAME;
module.exports.COMMUNICATION_ENTITLEMENT = COMMUNICATION_ENTITLEMENT;
module.exports.SEND_MESSAGE_INTENT = SEND_MESSAGE_INTENT;
module.exports.isExtensionEnabled = isExtensionEnabled;
module.exports.extensionBundleId = extensionBundleId;
module.exports.applyInfoPlist = applyInfoPlist;
module.exports.applyEntitlements = applyEntitlements;
module.exports.buildExtensionInfoPlist = buildExtensionInfoPlist;
module.exports.buildExtensionEntitlementsPlist = buildExtensionEntitlementsPlist;
module.exports.writeExtensionFiles = writeExtensionFiles;
module.exports.applyXcodeProject = applyXcodeProject;
module.exports.findTargetUuid = findTargetUuid;
