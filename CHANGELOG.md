# Changelog

All notable changes. Format based on Keep a Changelog; versions follow semver.

## [1.0.0] - 2026-12-08

First open-source release.

### Features
* Admin panel for devices, tunnels, tokens and live status.
* HTTP tunnels: `https://<name>.<domain>` with automatic HTTPS (Caddy on-demand TLS) and custom domains via CNAME.
* Private TCP tunnels reachable through a `connect.sh` helper.
* Public TCP tunnels: a public `domain:port` forwarded to a different local port, with IP allowlist, connection cap, expiry, rate limit and an audit log.
* One-line client installers for Linux, macOS and Windows.
* frps plugin hook that approves every login and proxy.

### Changed
* Domain, port, frp version and legacy domain are configured by environment variables (`TUNNEL_DOMAIN` and friends). No deployment-specific values remain in the code.
* Added `scripts/gen-secrets.js`, example Caddy/frps/systemd files and full documentation.
