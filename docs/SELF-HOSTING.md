# Self-hosting guide

Time needed: about 15 minutes. Examples use `example.com`; replace it everywhere.

## 1. Requirements

* A Linux server with a public IPv4 address (1 vCPU / 512 MB is plenty), systemd.
* A domain you control, with DNS you can edit.
* Node.js 18 or newer (`node -v`).
* [Caddy 2](https://caddyserver.com/docs/install) (or another proxy, see the FAQ in the README).
* The frp server binary (step 3).

## 2. DNS

| Record | Name | Value |
| --- | --- | --- |
| A | `example.com` | your server IP |
| A | `*.example.com` | your server IP |

Customers who want their own domain add `CNAME demo.theirs.com -> example.com` later.

## 3. Install the files

```sh
git clone https://github.com/<you>/tunel.git /opt/tunnel-admin

mkdir -p /opt/frp
curl -fsSL https://github.com/fatedier/frp/releases/download/v0.72.0/frp_0.72.0_linux_amd64.tar.gz \
  | tar -xz --strip-components=1 -C /opt/frp frp_0.72.0_linux_amd64/frps
```

(For ARM servers use `linux_arm64`.) If you change the frp version, set `FRP_VERSION` for the panel too so clients download the same release.

## 4. Generate secrets

```sh
cd /opt/tunnel-admin
node scripts/gen-secrets.js --domain example.com            # add --user to pick the admin name
```

This writes `/etc/tunnel-admin/secrets.json` and `/etc/tunnel-admin/frps.toml` (mode 0600) and prints the admin password **once**. The script refuses to overwrite existing files.

## 5. Services

```sh
cp deploy/tunnel-admin.service deploy/tunnel-frps.service /etc/systemd/system/
sed -i 's/TUNNEL_DOMAIN=example.com/TUNNEL_DOMAIN=your.domain/' /etc/systemd/system/tunnel-admin.service
systemctl daemon-reload
systemctl enable --now tunnel-admin tunnel-frps
systemctl status tunnel-admin tunnel-frps --no-pager
```

## 6. Caddy

```sh
cp deploy/Caddyfile.example /etc/caddy/Caddyfile      # or merge into your existing file
sed -i 's/example.com/your.domain/g' /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

The global `on_demand_tls { ask ... }` block is what stops anyone from making Caddy request certificates for arbitrary names.

## 7. Firewall

Open inbound: `80`, `443`, `7000` (frp control) and your public TCP range (default `30000-30999`). Do **not** open `8795`, `8796`, `7500` or `40000-40999`; they are loopback-only by design. A cloud security group works as well as a host firewall.

## 8. Verify

```sh
curl -s https://your.domain/admin/api/session          # {"authed":false,"baseDomain":"your.domain"}
journalctl -u tunnel-admin -n 20 --no-pager            # "tunnel-admin listening on 127.0.0.1:8796"
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:8796/internal/ask?domain=nope.your.domain'   # 403
```

Then sign in at `https://your.domain/admin`, add a device and follow [USAGE.md](USAGE.md).

## Changing the public port range

Set `TUNNEL_PUBLIC_PORTS=31000-31499` in the panel unit and update frps `allowPorts` to `[{ start = 41000, end = 41499 }]` (range + 10000). Restart both services and update your firewall.

## Backups and upgrades

* Back up `/etc/tunnel-admin` and `/var/lib/private/tunnel-admin/data.json` (systemd `DynamicUser` keeps state under `/var/lib/private`).
* Upgrade: `git pull` in `/opt/tunnel-admin`, then `systemctl restart tunnel-admin`. Read the CHANGELOG first.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Panel service exits at start | `TUNNEL_DOMAIN` missing or invalid, or `secrets.json` unreadable. See `journalctl -u tunnel-admin` |
| Panel says "frps unavailable" | `systemctl status tunnel-frps`, and that `FRPS_API` and `webServer.password` match `secrets.json` (`dash`) |
| Client cannot log in | Device disabled or token wrong, port 7000 blocked, or the plugin hook path in `frps.toml` does not match `hookSecret` |
| No certificate for a new name | Tunnel not enabled, wildcard DNS missing, or ports 80/443 blocked. Test the ask URL as above |
| Public port refuses connections | Tunnel paused or expired, source IP not in the allowlist, connection cap reached, or the range is not open in the firewall. Look for `pub-` lines in the journal |
