# Architecture

Tunel is a thin control plane around [frp](https://github.com/fatedier/frp). frp moves the bytes. Tunel decides who may move them and exposes the result.

## Components

| Component | Runs where | Job |
| --- | --- | --- |
| `frps` | Server, systemd `tunnel-frps` | Accepts client connections on `:7000` (TLS forced), serves website traffic on `127.0.0.1:8795`, binds TCP proxy ports on `127.0.0.1` only |
| Tunel (`server.js`) | Server, systemd `tunnel-admin`, `127.0.0.1:8796` | Panel and API, frps plugin hook, certificate gate, public TCP gateway, installer scripts |
| Caddy | Server | TLS termination, routes `/admin` to Tunel and `*.domain` to frps |
| `frpc` | Employee machine | Outbound connection to the server, forwards traffic to the local port |

State is one JSON file (`data.json`, mode 0600) holding devices and tunnels. Secrets are a separate `secrets.json`.

## Request flows

### Website tunnel

```
browser -> Caddy (:443, on-demand cert) -> frps vhost :8795 -> frpc -> 127.0.0.1:<local port>
```

frps routes by the `Host` header, which is `<subdomain>.<domain>` or a customer domain.
Before Caddy issues a certificate for a new hostname it calls `GET /internal/ask?domain=<host>`. Tunel answers 200 only if the hostname is the base domain or belongs to an enabled tunnel of an enabled device.

### Public TCP tunnel

```
client -> :30412 (Tunel gateway) -> 127.0.0.1:40412 (frps proxy) -> frpc -> 127.0.0.1:<local port>
```

The gateway owns the public port. Per connection it checks: tunnel enabled and not expired, source IP allowlist, per-IP rate (30 per minute), concurrent connection cap. Accepted and refused connections are logged as `pub-...` lines in the journal. frps never listens publicly, so there is no path around the gateway.

The internal frps port is always `public port + 10000` (`INTERNAL_OFFSET`). That is why frps `allowPorts` is the public range shifted by 10000.

### Private TCP tunnel

The server side (`type = "stcp"`) is registered by the device. A second machine runs `connect.sh`, which fetches a visitor config from `/admin/client/visit` (authorised with a device token) and listens on a local port. Nothing is public.

### Approval hook

frps is configured with an HTTP plugin pointing at `/internal/hook/<hookSecret>` for the `Login` and `NewProxy` operations. Tunel rejects:

* logins whose token does not match an enabled device,
* proxies whose name, subdomain, custom domain or remote port do not match what the panel has stored for that device.

So a stolen client binary is useless without a valid device token, and even a valid device cannot claim hostnames or ports the admin has not created.

## API surface

| Path | Auth | Purpose |
| --- | --- | --- |
| `/admin`, `/admin/static/*` | none | Panel UI |
| `/admin/api/login`, `/session`, `/logout` | cookie + CSRF | Admin session |
| `/admin/api/devices`, `/devices/<id>`, `/devices/<id>/tunnels`, ... | admin session | Manage devices and tunnels |
| `/admin/client/expose`, `/expose-tcp`, `/config`, `/visit` | device token (Bearer) | Used by the installers |
| `/admin/install.sh`, `install.ps1`, `connect.sh` | none (contain no secrets) | Templated with your domain |
| `/internal/hook/<secret>` | secret path, loopback | frps plugin hook |
| `/internal/ask` | loopback | Caddy certificate gate |
| `/healthz` | none | Liveness |

`/internal/*` is not proxied by the example Caddyfile, which forwards only `/admin*`.

## Design decisions

* **No dependencies.** The whole server is Node.js built-ins, so there is nothing to audit or update except Node.
* **frp, not a custom protocol.** frp is mature and handles multiplexing, reconnects and TLS.
* **Gateway in front of frps for public TCP.** frp can open public ports itself, but then it could not enforce per-tunnel allowlists, expiry or audit. Keeping frps on loopback gives one enforcement point.
* **Single JSON file.** Teams have tens of tunnels, not millions. Writes are atomic (write temp file, rename).
* **Single admin account.** Simple and safe for the first release. Multiple users with roles are on the roadmap.
