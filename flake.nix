{
  description = "Emberhut: the open-source personal assistant you run yourself (server, runner and CLI)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    # The exact toolchain rust-toolchain.toml pins, which nixpkgs' own rustc may not have yet.
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      rust-overlay,
    }:
    let
      inherit (nixpkgs) lib;

      # nixpkgs-unstable no longer builds for x86_64-darwin.
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: lib.genAttrs systems (system: f (pkgsFor system));
      pkgsFor =
        system:
        import nixpkgs {
          inherit system;
          overlays = [ rust-overlay.overlays.default ];
        };

      toolchainFor = pkgs: pkgs.rust-bin.fromRustupToolchainFile ./rust-toolchain.toml;

      # Only what the Rust build reads, so a change to the apps, the site or the docs doesn't
      # rebuild anything. apps/hands and xtask are workspace members; apps/hands reads the
      # extension's manifest.
      src = lib.fileset.toSource {
        root = ./.;
        fileset = lib.fileset.unions [
          ./Cargo.toml
          ./Cargo.lock
          ./.cargo
          ./crates
          ./xtask
          ./apps/hands
          ./apps/extension/manifest.json
        ];
      };

      version =
        let
          workspace = (lib.importTOML ./Cargo.toml).workspace.package.version;
          date = lib.substring 0 8 (self.lastModifiedDate or "19700101");
        in
        "${workspace}-unstable-${date}";

      packagesFor =
        pkgs:
        let
          toolchain = toolchainFor pkgs;
          rustPlatform = pkgs.makeRustPlatform {
            cargo = toolchain;
            rustc = toolchain;
          };
          build =
            args:
            pkgs.callPackage ./nix/package.nix (
              {
                inherit rustPlatform src version;
              }
              // args
            );
        in
        rec {
          emberhut = build {
            cargoPackage = "emberhut-cli";
            bin = "emberhut";
            description = "The emberhut command line: sign in to a hut, ask your ember and follow tasks from a terminal";
          };
          emberhut-server = build {
            cargoPackage = "emberhut-server";
            bin = "emberhut-server";
            description = "The Emberhut server (your hut): the HTTP/SSE API the Emberhut apps talk to";
          };
          emberhut-runner = build {
            cargoPackage = "emberhut-runner";
            bin = "emberhut-runner";
            description = "The Emberhut runner: runs coding-agent sessions on a machine for an Emberhut server";
          };
          default = emberhut-server;
        };
    in
    {
      packages = forAllSystems packagesFor;

      overlays.default = final: _prev: {
        inherit (packagesFor final) emberhut emberhut-server emberhut-runner;
      };

      nixosModules = {
        emberhut = import ./nix/nixos-module.nix { inherit self; };
        default = self.nixosModules.emberhut;
      };

      homeManagerModules = {
        emberhut = import ./nix/home-manager-module.nix { inherit self; };
        default = self.homeManagerModules.emberhut;
      };

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            (toolchainFor pkgs)
            pkgs.nodejs_22
            pkgs.pnpm
          ];
        };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt);

      checks = lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (
        system:
        let
          pkgs = pkgsFor system;
          # Both services, evaluated as a NixOS system: a wrong option or unit fails here.
          eval = lib.nixosSystem {
            inherit system;
            modules = [
              self.nixosModules.default
              {
                boot.loader.grub.enable = false;
                fileSystems."/" = {
                  device = "none";
                  fsType = "tmpfs";
                };
                system.stateVersion = "26.05";
                services.emberhut = {
                  enable = true;
                  bind = "0.0.0.0";
                  openFirewall = true;
                };
                services.emberhut-runner = {
                  enable = true;
                  server = "http://127.0.0.1:18990";
                };
              }
            ];
          };
        in
        {
          # The units' text, without building the packages they name.
          nixos-module = pkgs.writeText "emberhut-units" (
            builtins.unsafeDiscardStringContext ''
              ${eval.config.systemd.units."emberhut.service".text}
              ${eval.config.systemd.units."emberhut-runner.service".text}
            ''
          );
        }
      );
    };
}
