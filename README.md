<div align="center">

# Tunel

**Share what runs on your machine, through one public address you control.**

A self-hosted tunnel manager for teams. Show a demo, expose a dev database or reach a teammate's SSH port, without VPNs, port forwarding or a per-seat SaaS bill.

[Quick start](#quick-start) · [How it works](#how-it-works) · [Using tunnels](docs/USAGE.md) · [Self-hosting](docs/SELF-HOSTING.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

Apache-2.0 licensed · zero npm dependencies · built on [frp](https://github.com/fatedier/frp) + [Caddy](https://caddyserver.com)

</div>

---

## Why Tunel

Developers in an organisation constantly need to let someone else reach a service on their laptop: a sales demo, a staging site for a client, a shared Postgres while the team builds a feature, an SSH door into a build machine. The usual answers are ad hoc: a personal ngrok account, a VPN nobody maintains, a cloud database that costs money for a two-day experiment.

Tunel gives the organisation **one server and one admin panel** instead:

* Employees run a single command and their local port gets a public address.
* Admins decide who may open what, see what is live, and close anything with one click.
* Everything runs on your own server and your own domain. No traffic goes through a third party.

## Features

| | |
| --- | --- |
| **Website tunnels** | `https://<name>.your-domain.com` forwards to a local web port. HTTPS certificates are issued automatically on first use. |
| **Custom domains** | Point a CNAME from `demo.customer.com` at your Tunel domain and it is served with its own certificate. |
| **Public TCP tunnels** | `your-domain.com:30412` forwards to a **different** local port on the employee's machine: SSH, PostgreSQL, MySQL, Redis, anything that speaks TCP. |
| **Private TCP tunnels** | Nothing is opened publicly. Only a machine holding a device token can reach it, using the `connect.sh` helper. |
| **Access controls** | IP / CIDR allowlist, connection cap, expiry time, pause and delete, per tunnel. |
| **Audit trail** | Every accepted and refused public connection is logged with its source IP. The panel shows live and total counts. |
| **Admin panel** | Devices, tokens, tunnels and live status in one responsive page. Works on a phone. |
| **One-line installers** | Linux, macOS and Windows clients install, register and keep the tunnel running at boot. |
| **Hardened by default** | frps listens on loopback only, every client action is approved by the panel, secrets never leave the server. |
| **Tiny footprint** | One Node.js file (no dependencies), one frps binary, one Caddy. Runs on a small VPS. |

## How it works

```
                       ┌──────────────────────── your server ────────────────────────┐
  visitor ──HTTPS────► │ Caddy ─► frps vhost :8795 ──┐                               │
  (browser)            │   └─► Tunel panel /admin    │                               │
                       │                             ├─ frp control :7000 (TLS) ◄────┼──── frpc on the
  teammate ─TCP──────► │ Tunel gateway :30412 ─► frps 127.0.0.1:40412 ──┘            │     employee's machine
  (psql, ssh)          │   allowlist · rate limit · conn cap · expiry · audit log    │        │
                       │ frps ◄── approves every Login / NewProxy via panel hook     │        ▼
                       └─────────────────────────────────────────────────────────────┘   127.0.0.1:5432
```

1. An admin adds a **device** (one per employee machine) and gets a token.
2. The employee runs the install command. It downloads `frpc`, registers the port and keeps it running as a service.
3. For websites, Caddy routes `<name>.domain` to frps. For public TCP, the Tunel gateway opens `domain:<public port>` and relays to frps, which is bound to loopback so nothing else is exposed.
4. frps asks the panel to approve every login and every proxy (frps HTTP plugin). A client cannot open a port the panel did not grant.

More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

You need a Linux server with a public IP, a domain (plus a wildcard DNS record), Node.js 18+, [frp](https://github.com/fatedier/frp/releases) and [Caddy](https://caddyserver.com/docs/install).

```sh
# 1. DNS: A record for example.com and *.example.com -> your server IP

# 2. Get the code and the frp server binary
git clone https://github.com/<you>/tunel.git /opt/tunnel-admin
mkdir -p /opt/frp && curl -fsSL https://github.com/fatedier/frp/releases/download/v0.72.0/frp_0.72.0_linux_amd64.tar.gz \
  | tar -xz --strip-components=1 -C /opt/frp frp_0.72.0_linux_amd64/frps

# 3. Generate secrets and the frps config (prints the panel password once)
cd /opt/tunnel-admin && node scripts/gen-secrets.js --domain example.com

# 4. Install the services and the Caddy config, replacing example.com with your domain
cp deploy/tunnel-admin.service deploy/tunnel-frps.service /etc/systemd/system/
sed -i 's/example.com/YOUR.DOMAIN/' /etc/systemd/system/tunnel-admin.service
cp deploy/Caddyfile.example /etc/caddy/Caddyfile && sed -i 's/example.com/YOUR.DOMAIN/g' /etc/caddy/Caddyfile
systemctl daemon-reload && systemctl enable --now tunnel-admin tunnel-frps && systemctl reload caddy

# 5. Open the firewall: 80, 443, 7000 and your public TCP range (default 30000-30999)
```

Open `https://YOUR.DOMAIN/admin`, sign in, add a device, and copy the install command it shows. Step by step with checks in [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

## Using it

**Share a local website** (on the employee's machine):

```sh
curl -fsSL https://YOUR.DOMAIN/admin/install.sh | sh -s -- <DEVICE_TOKEN> 3000 my-demo
# -> https://my-demo.YOUR.DOMAIN
```

**Share a database or SSH publicly** (admin, in the panel): Device > Add TCP tunnel > local port `5432` > tick *Give it a public address and port* > set allowed IPs and an expiry > Save. The panel shows the address:

```sh
psql -h YOUR.DOMAIN -p 30412 -U dev mydb
ssh  -p 30022 user@YOUR.DOMAIN
```

The public port always differs from the local one, and an admin has to switch it on. Clients cannot open public ports by themselves.

**Reach a private tunnel** (nothing public):

```sh
curl -fsSL https://YOUR.DOMAIN/admin/connect.sh | sh -s -- <DEVICE_TOKEN> <TUNNEL_ID> 2222
ssh -p 2222 user@127.0.0.1
```

Full guide with Windows, macOS, custom domains and troubleshooting: [docs/USAGE.md](docs/USAGE.md).

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `TUNNEL_DOMAIN` | required | Base domain. Panel at `https://<domain>/admin`, apps at `<name>.<domain>`. |
| `TUNNEL_LEGACY_DOMAIN` | none | Old domain still accepted for certificates (redirect it in Caddy). |
| `TUNNEL_PORT` | `8796` | Panel port on `127.0.0.1`. |
| `TUNNEL_PUBLIC_PORTS` | `30000-30999` | Range of public TCP ports. frps `allowPorts` must be this range + 10000. |
| `FRP_VERSION` | `0.72.0` | frp release that the installers download. |
| `FRPS_API` | `http://127.0.0.1:7500` | frps dashboard used for live status. |
| `CREDENTIALS_DIRECTORY` | `/etc/tunnel-admin` | Where `secrets.json` lives (set by systemd `LoadCredential`). |
| `STATE_DIRECTORY` | `/var/lib/tunnel-admin` | Where `data.json` (devices and tunnels) is stored. |

## Security at a glance

* frps proxy ports are bound to `127.0.0.1`. Only the ports an admin enables are public.
* Every client login and proxy is approved by the panel. Unknown ports and subdomains are refused.
* Admin login: scrypt hash, lockout after repeated failures, 12 hour sessions, CSRF protection, strict cookies.
* Public TCP: allowlist, per-IP rate limit, connection cap, expiry, audit log.
* TLS certificates are only issued for hostnames registered as tunnels.

**An empty allowlist means the whole internet can reach that port.** Protect the service behind it with strong keys or passwords. Details and reporting in [SECURITY.md](SECURITY.md).

## FAQ

**How is this different from ngrok or Cloudflare Tunnel?** Same idea, but you own the server, the domain and the data, and there are no per-seat fees. You trade convenience for control.

**Does it work behind NAT / a company firewall?** Yes. The employee's machine only makes an outbound connection to port 7000 of your server.

**Why must the public port differ from the local port?** It avoids confusion and accidental clashes, and keeps the relay model explicit: `domain:30412` is not the same service as the laptop's `:5432`.

**Can I use another reverse proxy than Caddy?** Yes, if it can proxy `/admin` to the panel, route `*.domain` to frps port 8795 and ask `http://127.0.0.1:8796/internal/ask?domain=<host>` before issuing certificates.

**UDP?** Not yet. See the roadmap.

**Where is data stored?** `data.json` in the state directory (devices, tunnels, public ports). Back it up together with `/etc/tunnel-admin`.

## Roadmap

* Docker image and Compose file
* Per-tunnel traffic statistics
* Multiple admin accounts with roles
* UDP tunnels
* Copy-ready SSH and database commands in the panel
* Dark mode

Ideas and pull requests welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

```
server.js           panel API, frps hook, public TCP gateway, installers (no dependencies)
public/             panel UI (plain HTML, CSS, JS)
install.sh          client installer for Linux and macOS
install.ps1         client installer for Windows
connect.sh          helper to reach a private TCP tunnel
scripts/            gen-secrets.js
deploy/             example Caddyfile, frps.toml, systemd units
docs/               architecture, self-hosting, usage
```

## License

[Apache-2.0](LICENSE). Tunel builds on [frp](https://github.com/fatedier/frp) (Apache-2.0) and is designed to run behind [Caddy](https://caddyserver.com) (Apache-2.0).

The panel bundles Bricolage Grotesque, IBM Plex Sans and IBM Plex Mono, all licensed under the SIL Open Font License 1.1.
