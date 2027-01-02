# One server inside the customer's network

The U-Vision engine behind a TLS reverse proxy, on one Docker host. Tablets open
`https://<host-name>/u-vision/`; the engine itself is never exposed on the network.

```
tablet ──https──▶ proxy (nginx, allowlist) ──http──▶ engine (:8080, compose network)
                                                     └─ 127.0.0.1:8080 on the host only
```

The step-by-step procedure (what should be visible after every step, what to do when it is not) is
[docs/installation.md](../../../docs/installation.md); this folder holds the files it uses.

| File | What it is |
|---|---|
| `compose.yaml` | engine + proxy, `restart: always`, one data volume |
| `nginx.conf` | TLS termination; forwards only `/u-vision/` and `/api/u-vision/` |
| `allowlist.conf` | the client addresses that may call (everything else gets 403) |
| `make-certs.sh` | private CA + server certificate, using a throwaway container (no host openssl) |

Environment for `docker compose` (put them in a `.env` file next to `compose.yaml`):
`UVISION_IMAGE` (default `ghcr.io/iyulab/u-vision:0.16.0`), `HTTPS_PORT` (default 443),
`VLM_PROVIDER` (`mock` until a vision model is connected) · `VLM_ENDPOINT` · `VLM_MODEL` · `VLM_API_KEY` ·
`VLM_TIMEOUT_SECONDS` (default 120), `ADMIN_PIN` (leave empty to set the first PIN in the admin screen). Every other
variable of the engine works here too. Do not put a comment after an empty value: compose takes the comment as the value.

## Authentication is this deployment, not the engine

The engine has no accounts. The operator screens and the inspect / results / label calls are open to
whoever can reach the engine. Reaching it is therefore decided here: the network, the proxy's
allowlist, and the engine port bound to loopback. Keep the proxy's port inside the factory network —
do not forward it to the internet.
