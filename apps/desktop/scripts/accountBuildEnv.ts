// The hosted account's settings an official build carries (ADR 0007, section 5). `build-electron.ts` reads them from its
// environment and bakes them into the main bundle, so a packaged app offers sign-in with no Provider settings typed in.
// Builds from source leave them unset and have no default account provider. All five are public values (an issuer, a
// public OAuth client's id and three host names), never secrets.

/** The variables, as `resolveAccountConfigFromEnv` reads them. */
export const ACCOUNT_ENV_NAMES = [
  "OPENSECOND_ACCOUNT_ISSUER",
  "OPENSECOND_ACCOUNT_CLIENT_ID",
  "OPENSECOND_DIRECTORY_URL",
  "OPENSECOND_RELAY_DOMAIN",
  "OPENSECOND_ASSOCIATED_DOMAIN",
] as const;

/** The ones an account provider can't do without. */
export const REQUIRED_ACCOUNT_ENV_NAMES = ACCOUNT_ENV_NAMES.slice(0, 4);

/** The variables that are set (trimmed, empty ones left out), and the required ones missing when only some are. */
export function accountBuildEnv(env: Record<string, string | undefined>): { values: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = {};
  for (const name of ACCOUNT_ENV_NAMES) {
    const value = env[name]?.trim();
    if (value) values[name] = value;
  }
  const missing = REQUIRED_ACCOUNT_ENV_NAMES.filter((name) => !values[name]);
  return { values, missing: missing.length === REQUIRED_ACCOUNT_ENV_NAMES.length ? [] : missing };
}
