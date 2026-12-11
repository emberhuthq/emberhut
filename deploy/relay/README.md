# Running a relay

`opensecond-relay` is the route of last resort between devices and machines (ADR 0007, ADR 0008,
[relay.md](../../docs/relay.md)). It carries only sealed sessions: it copies their bytes and
can't read them.

What it needs:

- a host with a public address and port 443 reachable;
- one DNS name for it (the relay domain), under any domain of yours: it serves no pages;
- a certificate for that name, from any ACME client and any challenge;
- for a self-hosted relay, the ids of the machines it serves (`opensecond-server id` prints a
  machine's), one per line in a file, `machines` here. Each machine then sets
  `OPENSECOND_RELAY=wss://<relay domain>/v1/uplink`.

Copy `relay.env.example` to `relay.env` and fill it in. Nothing in it is secret.

## Three ways to run it

**Behind Caddy (`compose.yml`).** Caddy gets and renews the certificate by itself (it needs
ports 80 and 443) and passes everything to the relay, which listens on the compose network
only.

```sh
docker compose up -d
```

**Ending TLS itself (`compose.direct.yml`).** The relay reads the certificate and key from files
and reads them again when they change, so any ACME client can renew them in place. With
certbot, for example:

```sh
certbot certonly --standalone -d relay.example.org \
  --deploy-hook 'install -m 0644 "$RENEWED_LINEAGE/fullchain.pem" <this directory>/tls/ &&
                 install -m 0640 -g 65532 "$RENEWED_LINEAGE/privkey.pem" <this directory>/tls/'
docker compose -f compose.direct.yml up -d
```

(65532 is the image's unprivileged user. With the systemd unit, use the `opensecond-relay` group.)

**Under systemd (`opensecond-relay@.service`).** For a binary on the host:

```sh
useradd --system --home /var/lib/opensecond-relay --shell /usr/sbin/nologin opensecond-relay
install -m 0755 opensecond-relay /usr/local/bin/
install -D -m 0644 relay.env.example /etc/opensecond-relay/relay.env   # then edit it
install -m 0644 opensecond-relay@.service /etc/systemd/system/
systemctl enable --now opensecond-relay@a
```

Point `OPENSECOND_RELAY_CERT` and `OPENSECOND_RELAY_KEY` at files the `opensecond-relay` user can
read, or put a reverse proxy in front as with Caddy.

Build the image from the repository's root: `docker build -f deploy/relay/Dockerfile -t
opensecond-relay .`

## Restarts

A planned restart hands the listening socket to the new process, so queued connections are
not reset, and moves every machine and device connection over within 10 s without failing a
request (relay.md, "Handover").

- **systemd**: put the new binary in place, then start the other instance:
  `systemctl start opensecond-relay@b`. It takes the socket from `@a`, which drains and exits by
  itself (within 3 minutes). Next time, start `@a`.
- **Docker**: the handover needs host networking (`compose.direct.yml`), since with published
  ports the address belongs to the old container. Start the new container with the same
  `relay-run` volume before stopping the old one. Behind Caddy, a restart is a plain restart:
  the relay sends `drain` for 30 s, and machines and devices reconnect at random within the
  next minute.

A stop (`SIGTERM`) sends `drain`, waits `OPENSECOND_RELAY_SHUTDOWN_GRACE` (30 s), closes what is
left with 4001 `moving`, and exits; the compose files give it 45 s.

## Firewall

Open only what the relay serves:

| Port | From | For |
| --- | --- | --- |
| 443/tcp | anyone | the relay |
| 80/tcp | anyone | only for an HTTP-01 ACME challenge (Caddy, certbot `--standalone`) |
| 22/tcp | your own addresses | administration, with keys only |

The metrics (`OPENSECOND_RELAY_METRICS`) and a directory's private interface listen on private
addresses only; the relay refuses to start otherwise. Keep them unreachable from outside
(`127.0.0.1`, or a private network between your boxes).

With `nftables`, for example:

```
table inet relay {
  chain input {
    type filter hook input priority 0; policy drop;
    ct state established,related accept
    iif lo accept
    tcp dport 22 ip saddr { <your addresses> } accept
    tcp dport { 80, 443 } accept
    icmp type echo-request accept
    icmpv6 type { echo-request, nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } accept
  }
}
```

If the host also sits behind a network firewall, give it the same rules.

Raise the box's limits for many connections: `nofile` well past twice the number of machines
(the unit and the compose files set 1,048,576), and `net.core.somaxconn` to 4096 or more.

## Behind another reverse proxy

`compose.yml` uses Caddy, but any reverse proxy that passes WebSocket upgrades works (nginx,
Traefik, HAProxy). It must:

- pass every path to the relay, upgrades included, over HTTP/1.1, with the original `Host`;
- not buffer or time out idle upgraded connections in under a minute: machines and the relay
  ping every 20 s, and either side gives up after 60 s of silence;
- set the client's address in a header the relay reads (`OPENSECOND_RELAY_CLIENT_ADDRESS_HEADER`:
  `x-forwarded-for` or `x-real-ip`), with the proxy's own address in
  `OPENSECOND_RELAY_TRUSTED_PROXIES`. The relay's limits count client addresses, and it believes
  the header only on connections from those addresses.

With nginx, for example:

```
location / {
    proxy_pass http://127.0.0.1:18980;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_buffering off;
    proxy_read_timeout 300s;
}
```

## Checking it

- `curl -i https://<relay domain>/` answers 404 with `opensecond-relay-error: unknown-path`.
- A machine with `OPENSECOND_RELAY` set logs that it is connected, and the relay logs
  `machine connected` with the first 8 characters of its id.
- With `OPENSECOND_RELAY_METRICS=127.0.0.1:9180`, `curl -s 127.0.0.1:9180/metrics` shows
  `opensecond_relay_machines_connected`.
- `opensecond-relay-loadtest` checks memory and latency against a test relay (relay.md, "The load
  test").
