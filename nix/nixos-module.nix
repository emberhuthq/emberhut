# The NixOS module: `services.opensecond` (the server, your hut) and `services.opensecond-runner`
# (the runner, which runs coding-agent sessions for a server). docs/nixos.md shows them in use.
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

  server = config.services.opensecond;
  runner = config.services.opensecond-runner;

  flakePackages = self.packages.${pkgs.stdenv.hostPlatform.system} or { };
  packageOption =
    name:
    mkPackageOption flakePackages name {
      pkgsText = "opensecond.packages.\${pkgs.stdenv.hostPlatform.system}";
    };

  # `host:port`, with an IPv6 address in brackets.
  socketAddress =
    host: port:
    if lib.hasInfix ":" host then "[${host}]:${toString port}" else "${host}:${toString port}";
  loopback = host: host == "127.0.0.1" || host == "::1" || host == "localhost";

  # The hardening both services share. Not MemoryDenyWriteExecute: the agent CLIs they start
  # (Claude Code, ACP agents) run on Node.js, whose JIT needs writable executable memory.
  hardening = {
    NoNewPrivileges = true;
    PrivateTmp = true;
    PrivateDevices = true;
    ProtectKernelTunables = true;
    ProtectKernelModules = true;
    ProtectKernelLogs = true;
    ProtectControlGroups = true;
    ProtectClock = true;
    ProtectHostname = true;
    RestrictRealtime = true;
    RestrictSUIDSGID = true;
    LockPersonality = true;
    RestrictAddressFamilies = [
      "AF_UNIX"
      "AF_INET"
      "AF_INET6"
      "AF_NETLINK"
    ];
    SystemCallArchitectures = "native";
  };

  serverEnvironment = {
    OPENSECOND_LISTEN = socketAddress server.bind server.port;
    OPENSECOND_DATABASE_URL = "sqlite://${server.dataDir}/opensecond.db";
    OPENSECOND_SECRETS_DIR = "${server.dataDir}/secrets";
  }
  // lib.optionalAttrs (server.publicUrl != null) { OPENSECOND_PUBLIC_URL = server.publicUrl; }
  // server.environment;

  # A program as its service runs it (the service's user, directory and environment), for the
  # commands that set it up: `sudo opensecond-server-ctl pair`, `sudo opensecond-runner-ctl status`.
  ctl =
    {
      name,
      cfg,
      environment,
    }:
    pkgs.writeShellScriptBin name ''
      exec ${lib.getExe' config.systemd.package "systemd-run"} --quiet --pipe --wait --collect \
        --service-type=exec \
        --uid=${lib.escapeShellArg cfg.user} --gid=${lib.escapeShellArg cfg.group} \
        --working-directory=${lib.escapeShellArg cfg.dataDir} \
        ${
          lib.optionalString (
            cfg.environmentFile != null
          ) "--property=EnvironmentFile=${lib.escapeShellArg cfg.environmentFile}"
        } \
        --setenv=PATH=${lib.escapeShellArg (lib.makeBinPath cfg.extraPackages)}:/run/current-system/sw/bin \
        ${
          lib.concatMapStringsSep " " (n: lib.escapeShellArg "--setenv=${n}=${environment.${n}}") (
            lib.attrNames environment
          )
        } \
        ${lib.getExe cfg.package} "$@"
    '';

  runnerEnvironment = {
    OPENSECOND_RUNNER_HOME = runner.dataDir;
    OPENSECOND_RUNNER_PORT = toString runner.port;
  }
  // lib.optionalAttrs (runner.server != null) { OPENSECOND_SERVER = runner.server; }
  // lib.optionalAttrs (runner.name != null) { OPENSECOND_RUNNER_NAME = runner.name; }
  // runner.environment;
in
{
  options.services.opensecond = {
    enable = mkEnableOption "the OpenSecond server (your hut)";

    package = packageOption "opensecond-server";

    user = mkOption {
      type = types.str;
      default = "opensecond";
      description = "The user the server runs as. The default one is made, with the data directory as its home.";
    };

    group = mkOption {
      type = types.str;
      default = "opensecond";
      description = "The server's group. The default one is made.";
    };

    dataDir = mkOption {
      type = types.path;
      default = "/var/lib/opensecond";
      description = ''
        Where the server keeps its database (`opensecond.db`), its machine key and its secrets
        directory. Made for the server's user only.
      '';
    };

    bind = mkOption {
      type = types.str;
      default = "127.0.0.1";
      example = "0.0.0.0";
      description = "The address to listen on (`--listen`). Only this machine reaches the default.";
    };

    port = mkOption {
      type = types.port;
      default = 18990;
      description = "The port to listen on (`--listen`).";
    };

    publicUrl = mkOption {
      type = types.nullOr types.str;
      default = null;
      example = "https://hut.example.com";
      description = "The address your devices reach the server at, for the links it makes (`--public-url`).";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Open the server's port in the firewall.";
    };

    environment = mkOption {
      type = types.attrsOf types.str;
      default = { };
      example = literalExpression ''
        {
          OPENSECOND_AGENT_COMMAND = lib.getExe pkgs.claude-code;
          OPENSECOND_TIME_ZONE = "Europe/Berlin";
        }
      '';
      description = ''
        More settings, as `OPENSECOND_*` variables; `opensecond-server --help` lists every one with
        its flag.
      '';
    };

    environmentFile = mkOption {
      type = types.nullOr types.path;
      default = null;
      example = "/run/secrets/opensecond.env";
      description = ''
        A file of `NAME=value` lines read when the service starts, for settings that shouldn't
        be in the Nix store.
      '';
    };

    extraArgs = mkOption {
      type = types.listOf types.str;
      default = [ ];
      example = [
        "--auth-mode"
        "enforce"
      ];
      description = "More flags for `opensecond-server serve`.";
    };

    extraPackages = mkOption {
      type = types.listOf types.package;
      default = [ pkgs.git ];
      defaultText = literalExpression "[ pkgs.git ]";
      example = literalExpression "[ pkgs.git pkgs.claude-code pkgs.ffmpeg ]";
      description = ''
        Programs on the server's `PATH`: the agent CLI its rooms run (`claude` unless
        `OPENSECOND_AGENT_COMMAND` says otherwise) and the tools its sessions use.
      '';
    };
  };

  options.services.opensecond-runner = {
    enable = mkEnableOption "the OpenSecond runner, which runs coding-agent sessions for an OpenSecond server";

    package = packageOption "opensecond-runner";

    user = mkOption {
      type = types.str;
      default = "opensecond-runner";
      example = "alice";
      description = ''
        The user the runner, and every session it starts, runs as: the folders, tools and agent
        logins are this user's. The default one is made, with the data directory as its home.
      '';
    };

    group = mkOption {
      type = types.str;
      default = "opensecond-runner";
      description = "The runner's group. The default one is made.";
    };

    dataDir = mkOption {
      type = types.path;
      default = "/var/lib/opensecond-runner";
      description = ''
        The runner's home (`OPENSECOND_RUNNER_HOME`): its `config.json`, token, accounts and
        session store.
      '';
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
      example = [
        "127.0.0.1"
        "192.0.2.10"
      ];
      description = "The addresses the runner's API listens on (`listen` in its `config.json`).";
    };

    port = mkOption {
      type = types.port;
      default = 8806;
      description = "The port the runner's API listens on (`OPENSECOND_RUNNER_PORT`).";
    };

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Open the runner's port in the firewall, for a server that calls the runner (a runner
        paired with `advertise` set). A runner dials out to its server otherwise, and needs no
        open port.
      '';
    };

    settings = mkOption {
      type = (pkgs.formats.json { }).type;
      default = { };
      example = {
        advertise = "http://192.0.2.10:8806";
        worktreesDir = "~/worktrees";
        branchPrefix = "ember/";
      };
      description = ''
        Keys merged into the runner's `config.json` at every start (crates/opensecond-runner's
        README lists them). The file stays the runner's own, since pairing writes to it: a key
        removed here stays in the file until it's removed there.
      '';
    };

    environment = mkOption {
      type = types.attrsOf types.str;
      default = { };
      example = {
        OPENSECOND_RUNNER_LOG = "debug";
      };
      description = "More `OPENSECOND_RUNNER_*` variables for the runner.";
    };

    environmentFile = mkOption {
      type = types.nullOr types.path;
      default = null;
      example = "/run/secrets/opensecond-runner.env";
      description = ''
        A file of `NAME=value` lines read when the service starts. With `OPENSECOND_PAIR_CODE` in
        it (and the server's address), an unpaired runner pairs before it starts.
      '';
    };

    extraPackages = mkOption {
      type = types.listOf types.package;
      default = [ pkgs.git ];
      defaultText = literalExpression "[ pkgs.git ]";
      example = literalExpression "[ pkgs.git pkgs.claude-code pkgs.nix ]";
      description = ''
        Programs on the runner's `PATH`: the agent CLI (`claude`) and whatever its sessions
        build and test with.
      '';
    };
  };

  config = mkMerge [
    (mkIf server.enable {
      warnings = lib.optional (server.openFirewall && loopback server.bind) ''
        services.opensecond.openFirewall is set, but the server listens on ${server.bind} only: set services.opensecond.bind too.
      '';

      users.users = mkIf (server.user == "opensecond") {
        opensecond = {
          isSystemUser = true;
          inherit (server) group;
          home = server.dataDir;
        };
      };
      users.groups = mkIf (server.group == "opensecond") { opensecond = { }; };

      systemd.tmpfiles.settings."10-opensecond".${server.dataDir}.d = {
        inherit (server) user group;
        mode = "0700";
      };

      environment.systemPackages = [
        (ctl {
          name = "opensecond-server-ctl";
          cfg = server;
          environment = serverEnvironment;
        })
      ];

      systemd.services.opensecond = {
        description = "OpenSecond server";
        documentation = [ "https://opensecond.ai/docs/nixos/" ];
        wantedBy = [ "multi-user.target" ];
        wants = [ "network-online.target" ];
        after = [ "network-online.target" ];
        path = server.extraPackages;
        environment = serverEnvironment;
        serviceConfig = hardening // {
          Type = "exec";
          User = server.user;
          Group = server.group;
          ExecStart = lib.escapeShellArgs (
            [
              (lib.getExe server.package)
              "serve"
            ]
            ++ server.extraArgs
          );
          EnvironmentFile = lib.optional (server.environmentFile != null) server.environmentFile;
          WorkingDirectory = server.dataDir;
          ReadWritePaths = [ server.dataDir ];
          ProtectSystem = "strict";
          SystemCallFilter = [ "@system-service" ];
          # A user of your own keeps their home (agent logins, projects) reachable.
          ProtectHome = server.user == "opensecond";
          UMask = "0077";
          Restart = "on-failure";
          RestartSec = 5;
          # Running turns get --drain-timeout (180 s) and requests --shutdown-grace (10 s).
          TimeoutStopSec = 210;
          AmbientCapabilities = lib.optional (server.port < 1024) "CAP_NET_BIND_SERVICE";
          CapabilityBoundingSet = if server.port < 1024 then "CAP_NET_BIND_SERVICE" else "";
        };
      };

      networking.firewall.allowedTCPPorts = lib.optional server.openFirewall server.port;
    })

    (mkIf runner.enable {
      warnings = lib.optional (runner.openFirewall && lib.all loopback runner.bind) ''
        services.opensecond-runner.openFirewall is set, but the runner listens on ${lib.concatStringsSep ", " runner.bind} only: set services.opensecond-runner.bind too.
      '';

      users.users = mkIf (runner.user == "opensecond-runner") {
        opensecond-runner = {
          isSystemUser = true;
          inherit (runner) group;
          home = runner.dataDir;
        };
      };
      users.groups = mkIf (runner.group == "opensecond-runner") { opensecond-runner = { }; };

      systemd.tmpfiles.settings."10-opensecond-runner".${runner.dataDir}.d = {
        inherit (runner) user group;
        mode = "0700";
      };

      environment.systemPackages = [
        (ctl {
          name = "opensecond-runner-ctl";
          cfg = runner;
          environment = runnerEnvironment;
        })
      ];

      systemd.services.opensecond-runner = {
        description = "OpenSecond runner";
        documentation = [ "https://opensecond.ai/docs/nixos/" ];
        wantedBy = [ "multi-user.target" ];
        wants = [ "network-online.target" ];
        after = [ "network-online.target" ] ++ lib.optional server.enable "opensecond.service";
        path = runner.extraPackages;
        environment = runnerEnvironment;
        # The sessions build, test and commit in the user's folders, so the file system stays
        # writable outside /usr, /boot and /etc.
        serviceConfig = hardening // {
          Type = "exec";
          User = runner.user;
          Group = runner.group;
          ExecStartPre = import ./runner-prestart.nix {
            inherit lib pkgs;
            inherit (runner) package;
            settings = {
              listen = runner.bind;
            }
            // runner.settings;
          };
          ExecStart = "${lib.getExe runner.package} run";
          EnvironmentFile = lib.optional (runner.environmentFile != null) runner.environmentFile;
          WorkingDirectory = runner.dataDir;
          ProtectSystem = "full";
          PrivateDevices = false;
          Restart = "on-failure";
          RestartSec = 5;
          # A running turn resumes at the next start, so a stop needn't wait for it.
          TimeoutStopSec = 15;
        };
      };

      networking.firewall.allowedTCPPorts = lib.optional runner.openFirewall runner.port;
    })
  ];
}
