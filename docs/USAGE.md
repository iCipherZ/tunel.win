# Using Tunel

Roles: **admin** (manages the panel) and **employee** (runs the client on their machine).

## Panel overview

1. **Devices.** One per employee machine. Each has a token. Disable a device to cut all its tunnels at once.
2. **Tunnels.** Website (HTTP) or TCP. Each shows its address, status, and for public TCP the live and total connections and last source IP.
3. **New token** on the device page replaces its token and disconnects the machine until you re-run the installer (or sync the config) with the new one.

## Website demo

On the employee machine, with a web app running on port 3000:

```sh
# Linux / macOS
curl -fsSL https://YOUR.DOMAIN/admin/install.sh | sh -s -- <DEVICE_TOKEN> 3000 my-demo
```

```powershell
# Windows PowerShell
& ([scriptblock]::Create((irm https://YOUR.DOMAIN/admin/install.ps1))) -Token <DEVICE_TOKEN> -Port 3000 -Name my-demo
```

Result: `https://my-demo.YOUR.DOMAIN`. The first request takes a few seconds while the certificate is issued. The token is remembered, so later runs only need the port: `... | sh -s -- 4000 other-app`.

The client runs in the background (systemd, launchd or a Windows scheduled task) and restarts at boot. The Windows installer currently handles website tunnels only.

### Your own domain

Add a CNAME from `demo.customer.com` to `YOUR.DOMAIN` and list that domain in the tunnel's *Custom domains* field. Each tunnel can have up to 5.

## Public TCP: share SSH or a database

Typical case: a developer runs Postgres on their laptop and the team needs it.

1. Admin: Device > **Add TCP tunnel**. Local port `5432`, local host `127.0.0.1`.
2. Tick **Give it a public address and port**. Optionally set *Allowed IPs* (one IP or CIDR per line), *Max connections* and *Expires after (hours)*. The public port is picked from the configured range and always differs from the local port.
3. Save. The panel shows `YOUR.DOMAIN:30412`.
4. Employee: download or sync the device config (or re-run the install command) so `frpc` picks up the new tunnel. For a tunnel created from the client side use `... | sh -s -- <TOKEN> 5432 mydb tcp`, then an admin enables the public port in the panel.
5. Team connects:

```sh
psql -h YOUR.DOMAIN -p 30412 -U dev mydb
mysql -h YOUR.DOMAIN -P 30413 -u dev -p
ssh -p 30022 user@YOUR.DOMAIN
redis-cli -h YOUR.DOMAIN -p 30414
```

Limits: 5 public ports per device, 30 new connections per minute per source IP, expiry up to 90 days.

> **Warning.** With an empty allowlist, anyone on the internet can reach that port. Always use strong credentials on the service itself, add an allowlist where you can, and set an expiry for temporary shares.

### Reviewing activity

```sh
journalctl -u tunnel-admin | grep pub-
```

Accepted and refused connections are logged with the tunnel id and source IP. The panel shows counts and the last source.

## Private TCP

A private tunnel opens nothing publicly. Another machine with a device token reaches it through a local port:

```sh
curl -fsSL https://YOUR.DOMAIN/admin/connect.sh | sh -s -- <DEVICE_TOKEN> <TUNNEL_ID> 2222
# start the printed frpc command, then
ssh -p 2222 user@127.0.0.1
```

## Removing things

Delete or pause a tunnel in the panel; the public port closes immediately. To stop a client machine entirely: `systemctl disable --now frpc` (Linux), `launchctl bootout gui/$(id -u)/dev.tunnel.frpc` (macOS), or delete the `frpc` scheduled task (Windows).

## Troubleshooting

* **`Registration failed. Check the token.`** The token is wrong or the device is disabled.
* **502 on the website URL.** Nothing is listening on the local port, or frpc is not running (`systemctl status frpc`).
* **Public port connects then drops.** The local service is down, or the allowlist or connection cap rejected you. Check the journal.
* **Certificate warnings on a custom domain.** The CNAME has not propagated yet, or the domain was not added to the tunnel.
