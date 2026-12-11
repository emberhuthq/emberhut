# What the runner's service does before it starts, for the NixOS and the Home Manager modules
# alike: merge the declared settings into config.json in the runner's home (`pair` and `join`
# write their own keys there, so the file stays the runner's and is never replaced), then pair
# with the server once, when the environment holds a one-time code and the runner isn't paired.
{
  lib,
  pkgs,
  package,
  settings,
}:

let
  settingsFile = (pkgs.formats.json { }).generate "opensecond-runner-settings.json" settings;
in
pkgs.writeShellScript "opensecond-runner-prestart" ''
  set -eu
  umask 077
  home="''${OPENSECOND_RUNNER_HOME:?}"
  mkdir -p "$home"
  file="$home/config.json"
  [ -s "$file" ] || echo '{}' > "$file"
  next="$(mktemp "$file.XXXXXX")"
  ${lib.getExe pkgs.jq} -s '.[0] * .[1]' "$file" ${settingsFile} > "$next"
  mv "$next" "$file"

  if [ -n "''${OPENSECOND_PAIR_CODE:-}" ] && ! ${lib.getExe package} paired >/dev/null 2>&1; then
    ${lib.getExe package} pair --no-service
  fi
''
