# Contributing to Tunel

Thanks for helping. Bug reports, docs fixes and features are all welcome.

## Ground rules

* Keep it dependency-free. The server uses only Node.js built-ins and the panel is plain JavaScript. A new dependency needs a strong reason.
* Security first. Anything that touches auth, the frps hook, the gateway or install scripts gets extra review. Report vulnerabilities privately (see [SECURITY.md](SECURITY.md)).
* Small, focused pull requests with a clear description of what and why.

## Development setup

You need Node.js 18+ (no `npm install` needed).

```sh
git clone https://github.com/<you>/tunel.git && cd tunel
node scripts/gen-secrets.js --domain dev.example.test --out ./.dev     # prints the panel password once
CREDENTIALS_DIRECTORY=./.dev STATE_DIRECTORY=./.dev/state \
  TUNNEL_DOMAIN=dev.example.test TUNNEL_PORT=18796 node server.js
# open http://127.0.0.1:18796/admin  (the Secure cookie needs HTTPS: put Caddy in front, or test the API with curl)
```

Without a running frps the panel still works, but the live status shows "frps unavailable".

## Before you open a PR

```sh
npm run check      # syntax checks for server, panel and shell scripts
```

* Match the existing style: 2-space indent, single quotes, `'use strict'`, small functions, JSON error bodies `{ error: '...' }`.
* Panel UI: keep the established look, use real hover/focus states, 44px minimum touch targets, no emoji icons, no `transition: all`.
* Install scripts must stay POSIX `sh` and must not print secrets.
* Update `docs/` and `CHANGELOG.md` when behaviour changes.
* Never commit secrets, real domains or tokens. `secrets.json`, `frps.toml` and `data.json` are git-ignored.

## Commit messages

Short imperative subject ("Add tunnel expiry"), details in the body if needed.

## Good first issues

Per-tunnel traffic stats, panel dark mode, a Docker image, more installer targets (see the roadmap in the README).

## Licensing of contributions

Tunel is licensed under Apache-2.0. By submitting a contribution you agree it is provided under the same licence (Apache-2.0 section 5). Please sign off commits with `git commit -s`.
