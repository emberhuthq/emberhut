# The Home Manager module: `programs.opensecond` (the `opensecond` command line) and
# `services.opensecond-runner`, the runner as a systemd user service of your own, so its sessions
# work in your folders with your tools and agent logins. docs/nixos.md shows it in use.
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:

let
  inherit (lib)
    mkEnableOption
    mkIf
    mkMerge
    mkOption
    mkPackageOption
    literalExpression
    types
    ;

  cli = config.programs.opensecond;
  runner = config.services.opensecond-runner;

  flakePackages = self.packages.${pkgs.stdenv.hostPlatform.system} or { };
  packageOption =
    name:
    mkPackageOption flakePackages name {
      pkgsText = "opensecond.packages.\${pkgs.stdenv.hostPlatform.system}";
    };

  environment = {
    OPENSECOND_RUNNER_HOME = runner.dataDir;
    OPENSECOND_RUNNER_PORT = toString runner.port;
  }
  // lib.optionalAttrs (runner.server != null) { OPENSECOND_SERVER = runner.server; }
  // lib.optionalAttrs (runner.name != null) { OPENSECOND_RUNNER_NAME = runner.name; }
  // runner.environment;
in
{
  options.programs.opensecond = {
    enable = mkEnableOption "the OpenSecond command line";
    package = packageOption "opensecond";
  };

  options.services.opensecond-runner = {
    enable = mkEnableOption "the OpenSecond runner as a systemd user service";

    package = packageOption "opensecond-runner";

    dataDir = mkOption {
      type = types.str;
      default = "${config.xdg.dataHome}/opensecond-runner";
      defaultText = literalExpression ''"''${config.xdg.dataHome}/opensecond-runner"'';
      description = "The runner's home (`OPENSECOND_RUNNER_HOME`), the same place it uses by default.";
    };

    server = mkOption {
      type = types.nullOr types.str;
      default = null;
      example = "https://hut.example.com";
      description = "The server's address (`OPENSECOND_SERVER`). Pairing records it too.";
    };

    name = mkOption {
      type = types.nullOr types.str;
      default = null;
      description = "The runner's name on the server (`OPENSECOND_RUNNER_NAME`); the machine's when null.";
    };

    bind = mkOption {
      type = types.coercedTo types.str lib.singleton (types.listOf types.str);
      default = [ "127.0.0.1" ];
      description = "The addresses the runner's API listens on (`listen` in its `config.json`).";
    };

    port = mkOption {
      type = types.port;
      default = 8806;
      description = "The port the runner's API listens on (`OPENSECOND_RUNNER_PORT`).";
    };

    settings = mkOption {
      type = (pkgs.formats.json { }).type;
      default = { };
      example = {
        worktreesDir = "~/worktrees";
      };
      description = ''
        Keys merged into the runner's `config.json` at every start. The file stays the
        runner's own, since pairing writes to it.
      '';
    };

    environment = mkOption {
      type = types.attrsOf types.str;
      default = { };
      description = "More `OPENSECOND_RUNNER_*` variables for the runner.";
    };

    environmentFile = mkOption {
      type = types.nullOr types.str;
      default = null;
      description = ''
        A file of `NAME=value` lines read when the service starts. With `OPENSECOND_PAIR_CODE` in
        it (and the server's address), an unpaired runner pairs before it starts.
      '';
    };

    extraPackages = mkOption {
      type = types.listOf types.package;
      default = [ pkgs.git ];
      defaultText = literalExpression "[ pkgs.git ]";
      example = literalExpression "[ pkgs.git pkgs.claude-code ]";
      description = ''
        Programs put first on the runner's `PATH`, before your profile's and the system's: the
        agent CLI (`claude`) and the tools its sessions use.
      '';
    };
  };

  config = mkMerge [
    (mkIf cli.enable { home.packages = [ cli.package ]; })

    (mkIf runner.enable {
      assertions = [
        {
          assertion = pkgs.stdenv.hostPlatform.isLinux;
          message = "services.opensecond-runner is a systemd user service; on macOS, run `opensecond-runner install`, which sets up a launchd agent.";
        }
      ];

      home.packages = [ runner.package ];

      systemd.user.services.opensecond-runner = {
        Unit = {
          Description = "OpenSecond runner";
          Documentation = [ "https://opensecond.ai/docs/nixos/" ];
          After = [ "network-online.target" ];
        };
        Service = {
          Type = "exec";
          Environment = lib.mapAttrsToList (n: v: "${n}=${v}") (
            environment
            // {
              PATH = lib.concatStringsSep ":" [
                (lib.makeBinPath runner.extraPackages)
                "${config.home.profileDirectory}/bin"
                "${config.home.homeDirectory}/.local/bin"
                "/run/current-system/sw/bin"
                "/usr/local/bin"
                "/usr/bin"
                "/bin"
              ];
            }
          );
          EnvironmentFile = lib.optional (runner.environmentFile != null) runner.environmentFile;
          ExecStartPre = toString (
            import ./runner-prestart.nix {
              inherit lib pkgs;
              inherit (runner) package;
              settings = {
                listen = runner.bind;
              }
              // runner.settings;
            }
          );
          ExecStart = "${lib.getExe runner.package} run";
          # "-": the first start makes the folder (ExecStartPre).
          WorkingDirectory = "-${runner.dataDir}";
          Restart = "on-failure";
          RestartSec = 5;
          TimeoutStopSec = 15;
        };
        Install.WantedBy = [ "default.target" ];
      };
    })
  ];
}
