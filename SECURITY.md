# Security policy

Tunel exposes machines to the internet, so security reports are taken seriously.

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private "Report a vulnerability" (Security tab) on this repository. Include what you found, how to reproduce it, and the impact. You will get an acknowledgement within a few days. Please give us a reasonable time to fix before disclosing.

## Supported versions

Only the latest release receives security fixes.

## Security model in short

| Area | What Tunel does |
| --- | --- |
| Panel login | One admin account, scrypt password hash, 12 hour sessions, `__Host-` cookie (Secure, HttpOnly, SameSite=Strict), CSRF token on every write, login lockout after 5 failed attempts per source per 15 minutes (and a global limit) |
| Device tokens | Each device has its own token. Tokens identify the machine to frp and can be revoked or rotated in the panel |
| Who can open ports | Every frp login and every new proxy is approved by the panel through the frps HTTP plugin. A client cannot open a public port the panel did not grant |
| frps exposure | frps binds its proxy ports to `127.0.0.1` only. Only the Tunel gateway opens public ports, and only the ones an admin enabled |
| Public TCP ports | Per tunnel IP/CIDR allowlist, max concurrent connections, expiry, pause. 30 new connections per minute per source IP. Max 5 public ports per device. Every accepted and refused connection is logged |
| TLS for websites | Caddy on-demand TLS asks the panel first, so certificates are issued only for hostnames that exist as tunnels |
| Process hardening | systemd `DynamicUser`, `ProtectSystem=strict`, `NoNewPrivileges`, memory cap. Panel listens on loopback only |
| Secrets | Live in `/etc/tunnel-admin` (mode 0600), passed with systemd `LoadCredential`. Never in the repository |

## Things operators must know

* A public TCP tunnel with an **empty allowlist is reachable by the whole internet**. The service behind it (SSH, Postgres, MySQL...) must use strong keys/passwords and ideally TLS. Prefer an allowlist and an expiry.
* Tunel does not add authentication or encryption to the tunnelled service itself on public TCP ports. Traffic between the visitor and `domain:port` is as secure as the protocol they speak (SSH is encrypted, plain MySQL is not).
* Run the panel behind HTTPS only (the Caddy example does this).
* Keep `frps`, Node.js and Caddy up to date.
