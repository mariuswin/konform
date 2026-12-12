{
  description = "konform: machine project contract, EN 60204-1 electrical checks and CLI (TypeScript on Node 24)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in {
      devShells = forAll (pkgs:
        let
          # `konform` on PATH inside the dev shell. Runs the CLI from the
          # checkout in $KONFORM_ROOT (the repo root by default).
          cli = pkgs.writeShellScriptBin "konform" ''
            root="''${KONFORM_ROOT:-$PWD}"
            if [ ! -f "$root/packages/cli/src/cli.ts" ]; then
              echo "konform: set KONFORM_ROOT to the konform checkout" >&2
              exit 2
            fi
            exec ${pkgs.nodejs_24}/bin/node "$root/packages/cli/src/cli.ts" "$@"
          '';
        in {
        default = pkgs.mkShell {
          packages = [
            cli
            pkgs.nodejs_24 # TypeScript runs via Node's built-in type stripping (no build step)
          ];
          shellHook = ''
            if [ -z "''${KONFORM_ROOT:-}" ] && [ -f "$PWD/packages/cli/src/cli.ts" ]; then
              export KONFORM_ROOT="$PWD"
            fi
            # pinned JS deps (yaml; typescript + @types/node for type checking) from package-lock.json
            if [ -n "''${KONFORM_ROOT:-}" ] && [ ! -d "$KONFORM_ROOT/node_modules" ]; then
              (cd "$KONFORM_ROOT" && npm ci --no-audit --no-fund --loglevel=error >&2)
            fi
          '';
        };
      });
    };
}
