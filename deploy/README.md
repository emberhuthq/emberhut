# deploy

What self-hosters run: the server's Docker image and a compose file. Placeholder until the
server's first slice lands.

## Stopping the server

On `SIGTERM` or Ctrl-C the server drains before it stops: it keeps answering requests, starts no
new turn, and lets the assistant's running turns finish for up to `--drain-timeout`
(`OPENSECOND_DRAIN_TIMEOUT`, 180 seconds by default). Messages said meanwhile, and a turn still
running at the cap, are answered right after the next start (ADR 0036). Then open connections
get `--shutdown-grace` (`OPENSECOND_SHUTDOWN_GRACE`, 10 seconds), and the agent sessions a few
seconds more to close.

Whatever runs the server must therefore:

- signal **the server alone**, not the agent CLIs it started: they would end mid-turn with it;
- wait **longer than the drain and the grace together** before it kills what is left.

### systemd

```ini
[Service]
ExecStart=/usr/local/bin/opensecond-server serve
# SIGTERM to the server only; SIGKILL to the rest of the unit once the timeout is over.
KillMode=mixed
# Above the drain (180 s), the grace (10 s) and the sessions' close.
TimeoutStopSec=240
Restart=on-failure
```

The default `KillMode=control-group` signals every process of the unit at once, so each agent
CLI exits with the server and its turn is cut off (it is answered again after the restart, but
the work in progress is lost). The desktop app's own unit, `opensecond-hut.service`, has these
settings, and its macOS launch agent sets `ExitTimeOut` to the same 240 seconds.

### Docker

`docker stop` signals only the container's first process (the server, when it is the
entrypoint) and kills the rest after its timeout, 10 seconds by default: give it more with
`docker stop --time 240`, or `stop_grace_period: 4m` in a compose file.
