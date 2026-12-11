# The relay's container image: `opensecond-relay`, built from this repository.
#
#   docker build -f deploy/relay/Dockerfile -t opensecond-relay .
#
# The build runs from the repository's root (the workspace). The image holds one static-enough
# binary on a distroless base with no shell, runs as an unprivileged user, and keeps its state
# (the directory's SQLite file) in /var/lib/opensecond-relay.

# The toolchain rust-toolchain.toml pins.
FROM rust:1.100-bookworm AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --locked --release -p opensecond-relay --bin opensecond-relay \
    && install -D -m 0755 target/release/opensecond-relay /out/opensecond-relay \
    && mkdir -p /out/state /out/run

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /out/opensecond-relay /usr/local/bin/opensecond-relay
COPY --from=build --chown=nonroot:nonroot /out/state /var/lib/opensecond-relay
COPY --from=build --chown=nonroot:nonroot /out/run /run/opensecond-relay
WORKDIR /var/lib/opensecond-relay
ENV OPENSECOND_RELAY_DATABASE=/var/lib/opensecond-relay/directory.db \
    OPENSECOND_RELAY_HANDOVER_SOCKET=/run/opensecond-relay/handover.sock
# 443 when the relay ends TLS itself; 18980 for plain HTTP behind a reverse proxy.
EXPOSE 443 18980
USER nonroot
ENTRYPOINT ["/usr/local/bin/opensecond-relay"]
CMD ["serve", "--takeover"]
