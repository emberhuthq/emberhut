# The relay's container image: `emberhut-relay`, built from this repository.
#
#   docker build -f deploy/relay/Dockerfile -t emberhut-relay .
#
# The build runs from the repository's root (the workspace). The image holds one static-enough
# binary on a distroless base with no shell, runs as an unprivileged user, and keeps its state
# (the directory's SQLite file) in /var/lib/emberhut-relay.

# The toolchain rust-toolchain.toml pins.
FROM rust:1.100-bookworm AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --locked --release -p emberhut-relay --bin emberhut-relay \
    && install -D -m 0755 target/release/emberhut-relay /out/emberhut-relay \
    && mkdir -p /out/state /out/run

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /out/emberhut-relay /usr/local/bin/emberhut-relay
COPY --from=build --chown=nonroot:nonroot /out/state /var/lib/emberhut-relay
COPY --from=build --chown=nonroot:nonroot /out/run /run/emberhut-relay
WORKDIR /var/lib/emberhut-relay
ENV EMBERHUT_RELAY_DATABASE=/var/lib/emberhut-relay/directory.db \
    EMBERHUT_RELAY_HANDOVER_SOCKET=/run/emberhut-relay/handover.sock
# 443 when the relay ends TLS itself; 18980 for plain HTTP behind a reverse proxy.
EXPOSE 443 18980
USER nonroot
ENTRYPOINT ["/usr/local/bin/emberhut-relay"]
CMD ["serve", "--takeover"]
