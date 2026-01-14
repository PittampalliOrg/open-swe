FROM ubuntu:22.04

# Install base dependencies
RUN apt-get update && apt-get install -y \
    curl \
    git \
    xz-utils \
    sudo \
    ca-certificates \
    locales \
    build-essential \
    python3 \
    && rm -rf /var/lib/apt/lists/*

# Set locale
RUN locale-gen en_US.UTF-8
ENV LANG=en_US.UTF-8

# Create dev user
RUN useradd -m -s /bin/bash -u 1000 code \
    && echo "code ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers

USER code
WORKDIR /home/code

# Install Nix (single-user mode)
RUN curl -L https://nixos.org/nix/install | sh -s -- --no-daemon
ENV PATH="/home/code/.nix-profile/bin:$PATH"

# Configure Nix for flakes
RUN mkdir -p /home/code/.config/nix \
    && echo "experimental-features = nix-command flakes" > /home/code/.config/nix/nix.conf

# Install essential packages via Nix
RUN . /home/code/.nix-profile/etc/profile.d/nix.sh && \
    nix profile install nixpkgs#nodejs_20 \
                       nixpkgs#yarn \
                       nixpkgs#git \
                       nixpkgs#curl \
                       nixpkgs#jq \
                       nixpkgs#kubectl \
                       nixpkgs#devenv

# Install home-manager (optional, for user environment)
RUN . /home/code/.nix-profile/etc/profile.d/nix.sh && \
    nix-channel --add https://github.com/nix-community/home-manager/archive/master.tar.gz home-manager && \
    nix-channel --update

# Entrypoint script
COPY --chown=code:code entrypoint.sh /home/code/entrypoint.sh
RUN chmod +x /home/code/entrypoint.sh

WORKDIR /workspace

ENTRYPOINT ["/home/code/entrypoint.sh"]
CMD ["sleep", "infinity"]
