# The Home Manager module: `programs.emberhut` (the `emberhut` command line) and
# `services.emberhut-runner`, the runner as a systemd user service of your own, so its sessions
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

  cli = config.programs.emberhut;
  runner = config.services.emberhut-runner;

  flakePackages = self.packages.${pkgs.stdenv.hostPlatform.system} or { };
  packageOption =
    name:
    mkPackageOption flakePackages name {
      pkgsText = "emberhut.packages.\${pkgs.stdenv.hostPlatform.system}";
    };

  environment = {
    EMBERHUT_RUNNER_HOME = runner.dataDir;
    EMBERHUT_RUNNER_PORT = toString runner.port;
  }
  // lib.optionalAttrs (runner.server != null) { EMBERHUT_SERVER = runner.server; }
  // lib.optionalAttrs (runner.name != null) { EMBERHUT_RUNNER_NAME = runner.name; }
  // runner.environment;
in
{
  options.programs.emberhut = {
    enable = mkEnableOption "the emberhut command line";
    package = packageOption "emberhut";
  };

  options.services.emberhut-runner = {
    enable = mkEnableOption "the Emberhut runner as a systemd user service";

    package = packageOption "emberhut-runner";

    dataDir = mkOption {
      type = types.str;
      default = "${config.xdg.dataHome}/emberhut-runner";
      defaultText = literalExpression ''"''${config.xdg.dataHome}/emberhut-runner"'';
      description = "The runner's home (`EMBERHUT_RUNNER_HOME`), the same place it uses by default.";
    };

    server = mkOption {
      type = types.nullOr types.str;
      default = null;
      example = "https://hut.example.com";
      description = "The server's address (`EMBERHUT_SERVER`). Pairing records it too.";
    };

    name = mkOption {
      type = types.nullOr types.str;
      default = null;
      description = "The runner's name on the server (`EMBERHUT_RUNNER_NAME`); the machine's when null.";
    };

    bind = mkOption {
      type = types.coercedTo types.str lib.singleton (types.listOf types.str);
      default = [ "127.0.0.1" ];
      description = "The addresses the runner's API listens on (`listen` in its `config.json`).";
    };

    port = mkOption {
      type = types.port;
      default = 8806;
      description = "The port the runner's API listens on (`EMBERHUT_RUNNER_PORT`).";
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
      description = "More `EMBERHUT_RUNNER_*` variables for the runner.";
    };

    environmentFile = mkOption {
      type = types.nullOr types.str;
      default = null;
      description = ''
        A file of `NAME=value` lines read when the service starts. With `EMBERHUT_PAIR_CODE` in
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
          message = "services.emberhut-runner is a systemd user service; on macOS, run `emberhut-runner install`, which sets up a launchd agent.";
        }
      ];

      home.packages = [ runner.package ];

      systemd.user.services.emberhut-runner = {
        Unit = {
          Description = "Emberhut runner";
          Documentation = [ "https://emberhut.com/docs/nixos/" ];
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
