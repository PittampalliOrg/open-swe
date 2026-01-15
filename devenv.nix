{ pkgs, lib, config, ... }:

{
  packages = [
    # Node & JS toolchain
    pkgs.nodejs_20
    pkgs.yarn
    pkgs.nodePackages.typescript

    # Kubernetes + DevSpace utilities
    pkgs.devspace
    pkgs.kubectl
    pkgs.kubernetes-helm
    pkgs.k9s

    # Container + registry tooling
    pkgs.docker
    pkgs.skopeo
    pkgs.crane

    # CLI helpers
    pkgs.git
    pkgs.curl
    pkgs.jq
    pkgs.yq-go
    pkgs.gettext
    pkgs.gnumake
    pkgs.gcc
    pkgs.pkg-config
    pkgs.python3
    pkgs.gnutar
    pkgs.gzip
    pkgs.gnused
    pkgs.gnugrep
    pkgs.patch
    pkgs.findutils
    pkgs.coreutils
    pkgs.bashInteractive
    pkgs.cacert
    pkgs.util-linux
  ];

  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_20;
    corepack.enable = true;
    yarn = {
      enable = true;
      install.enable = true;
    };
  };

  env = {
    TAILNET_NAME = lib.mkDefault "your-tailnet.ts.net";
    GITEA_HOST = lib.mkDefault "gitea.cnoe.localtest.me:8443";
    GITEA_USER = lib.mkDefault "giteaadmin";
    KARGO_PROJECT = "open-swe";
    DEVCONTAINER_IMAGE = "gitea.cnoe.localtest.me:8443/giteaadmin/open-swe-devspace:latest";
    OPEN_SWE_AGENT_IMAGE = "gitea.cnoe.localtest.me:8443/giteaadmin/open-swe-agent:v1.0.4";
    OPEN_SWE_WEB_IMAGE = "gitea.cnoe.localtest.me:8443/giteaadmin/open-swe-web:v1.0.7";
  };

  scripts = {
    publish-local-dev.exec = ''
      ./scripts/publish-local-dev.sh "$@"
    '';
    publish-prod.exec = ''
      ./scripts/publish-prod.sh "$@"
    '';
    build-push.exec = ''
      ./scripts/build-push.sh "$@"
    '';
    devcontainer-build.exec = ''
      devenv container build shell
    '';
    devcontainer-push.exec = ''
      set -euo pipefail
      echo ">>> Building devcontainer..."
      devenv container build shell

      echo ""
      echo ">>> Pushing devcontainer to ${config.env.DEVCONTAINER_IMAGE}..."
      if command -v idpbuilder >/dev/null 2>&1; then
        GITEA_PASS=$(idpbuilder get secrets -p gitea -o json | jq -r '.[0].password')
        devenv container --copy-args="--dest-creds=${config.env.GITEA_USER}:''${GITEA_PASS} --dest-tls-verify=false" copy shell
      else
        echo "idpbuilder not found, attempting push with existing docker credentials"
        devenv container --copy-args="--dest-tls-verify=false" copy shell
      fi

      echo "Devcontainer pushed: ${config.env.DEVCONTAINER_IMAGE}"
    '';
    setup-kargo-pipeline.exec = ''
      ./scripts/setup-kargo-pipeline.sh "$@"
    '';
    setup-manifests-repo.exec = ''
      ./scripts/setup-manifests-repo.sh "$@"
    '';
  };

  containers.shell = {
    name = "giteaadmin/open-swe-devspace";
    registry = "docker://gitea.cnoe.localtest.me:8443/";
    defaultCopyArgs = [ "--dest-tls-verify=false" ];
    layers = [
      {
        copyToRoot = [
          (pkgs.buildEnv {
            name = "open-swe-devspace-base";
            ignoreCollisions = true;
            paths = [
              pkgs.nodejs_20
              pkgs.yarn-berry
              pkgs.python3
              pkgs.gnumake
              pkgs.gcc
              pkgs.pkg-config
              pkgs.coreutils
              pkgs.gnutar
              pkgs.gzip
              pkgs.patch
              pkgs.git
              pkgs.cacert
              pkgs.devspace
              pkgs.kubectl
              pkgs.kubernetes-helm
              pkgs.jq
              pkgs.yq-go
              pkgs.findutils
              pkgs.gnugrep
              pkgs.gnused
            ];
            pathsToLink = [ "/lib" "/share" "/include" ];
          })
        ];
      }
      {
        copyToRoot = [
          (pkgs.runCommand "open-swe-devspace-bin" {} ''
            mkdir -p $out/bin

            ln -s ${pkgs.bashInteractive}/bin/bash $out/bin/bash
            ln -s ${pkgs.bashInteractive}/bin/sh $out/bin/sh

            ln -s ${pkgs.nodejs_20}/bin/node $out/bin/node
            ln -s ${pkgs.nodejs_20}/bin/npm $out/bin/npm
            ln -s ${pkgs.nodejs_20}/bin/npx $out/bin/npx
            ln -s ${pkgs.nodejs_20}/bin/corepack $out/bin/corepack
            ln -s ${pkgs.yarn-berry}/bin/yarn $out/bin/yarn

            ln -s ${pkgs.devspace}/bin/devspace $out/bin/devspace
            ln -s ${pkgs.kubectl}/bin/kubectl $out/bin/kubectl
            ln -s ${pkgs.kubernetes-helm}/bin/helm $out/bin/helm
            ln -s ${pkgs.git}/bin/git $out/bin/git
            ln -s ${pkgs.jq}/bin/jq $out/bin/jq
            ln -s ${pkgs.yq-go}/bin/yq $out/bin/yq
            ln -s ${pkgs.gettext}/bin/envsubst $out/bin/envsubst
            ln -s ${pkgs.skopeo}/bin/skopeo $out/bin/skopeo
            ln -s ${pkgs.crane}/bin/crane $out/bin/crane
            ln -s ${pkgs.gnutar}/bin/tar $out/bin/tar
            ln -s ${pkgs.gzip}/bin/gzip $out/bin/gzip
            ln -s ${pkgs.gzip}/bin/gunzip $out/bin/gunzip
            ln -s ${pkgs.util-linux}/bin/setsid $out/bin/setsid

            for cmd in ls cp mv rm mkdir cat chmod chown ln env sleep touch head tail wc; do
              ln -s ${pkgs.coreutils}/bin/$cmd $out/bin/$cmd
            done

            ln -s ${pkgs.gnused}/bin/sed $out/bin/sed
            ln -s ${pkgs.gnugrep}/bin/grep $out/bin/grep
            ln -s ${pkgs.findutils}/bin/find $out/bin/find
            ln -s ${pkgs.findutils}/bin/xargs $out/bin/xargs

            ln -s ${pkgs.python3}/bin/python3 $out/bin/python3
            ln -s ${pkgs.python3}/bin/python $out/bin/python
            ln -s ${pkgs.python3Packages.pip}/bin/pip $out/bin/pip

            mkdir -p $out/etc/ssl/certs
            ln -s ${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt $out/etc/ssl/certs/ca-bundle.crt

            mkdir -p $out/tmp
            chmod 1777 $out/tmp
            mkdir -p $out/.devspace
            chmod 1777 $out/.devspace
            mkdir -p $out/workspace
            chmod 0777 $out/workspace

            # Create passwd/group for proper user handling
            mkdir -p $out/etc
            echo "root:x:0:0:root:/root:/bin/bash" > $out/etc/passwd
            echo "user:x:1000:1000:user:/workspace:/bin/bash" >> $out/etc/passwd
            echo "nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin" >> $out/etc/passwd
            echo "root:x:0:" > $out/etc/group
            echo "user:x:1000:" >> $out/etc/group

            # Create home directories
            mkdir -p $out/root
            chmod 0700 $out/root
          '')
        ];
      }
    ];
  };

  processes = {
    devspace.exec = "devspace dev";
  };

  git-hooks.hooks = {
    eslint.enable = true;
    prettier.enable = true;
  };

  enterShell = ''
    echo "Open-SWE Development Environment"
    echo "================================="
    echo ""
    echo "Key commands:"
    echo "  devenv up                 # Start DevSpace with synced devcontainers"
    echo "  devcontainer-build        # Build the open-swe devcontainer image"
    echo "  devcontainer-push         # Push devcontainer to ${config.env.DEVCONTAINER_IMAGE}"
    echo "  build-push <tag>          # Build & push API + web images"
    echo "  publish-local-dev         # Build/push and wait for Kargo promotion"
    echo "  publish-prod              # Build/push without waiting"
    echo ""
    echo "Kargo helpers:"
    echo "  setup-kargo-pipeline      # Apply Kargo pipeline manifests"
    echo "  setup-manifests-repo      # Bootstrap Gitea manifests repo"
    echo ""
  '';
}
