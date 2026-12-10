#!/usr/bin/env node
'use strict';
// Generates secrets.json and frps.toml for a new install.
// Usage: node scripts/gen-secrets.js --domain tunnel.example.com [--user admin] [--out /etc/tunnel-admin]
// The admin password is printed once and never stored in clear text.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? a.concat([[v.slice(2), all[i + 1]]]) : a), []));
if (!args.domain) { console.error('Usage: node scripts/gen-secrets.js --domain <base-domain> [--user admin] [--out /etc/tunnel-admin]'); process.exit(1); }
const out = args.out || '/etc/tunnel-admin';
const user = args.user || 'admin';
const rand = (n) => crypto.randomBytes(n).toString('hex');
const password = crypto.randomBytes(18).toString('base64url');
const salt = crypto.randomBytes(16);
const P = { N: 16384, r: 8, p: 1 };
const hash = crypto.scryptSync(password, salt, 64, { ...P, maxmem: 128 * 1024 * 1024 });
const secrets = { admin: { user, salt: salt.toString('hex'), hash: hash.toString('hex'), ...P }, hookSecret: rand(24), dash: { user: 'frps', pass: rand(18) } };

fs.mkdirSync(out, { recursive: true, mode: 0o700 });
const sp = path.join(out, 'secrets.json');
const fp = path.join(out, 'frps.toml');
for (const f of [sp, fp]) if (fs.existsSync(f)) { console.error(f + ' already exists. Refusing to overwrite.'); process.exit(1); }
fs.writeFileSync(sp, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const tpl = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'frps.toml.example'), 'utf8')
  .split('example.com').join(args.domain).split('CHANGE_ME_DASH_PASSWORD').join(secrets.dash.pass).split('CHANGE_ME_HOOK_SECRET').join(secrets.hookSecret);
fs.writeFileSync(fp, tpl, { mode: 0o600 });
console.log('Wrote ' + sp + ' and ' + fp);
console.log('\nPanel login   user: ' + user + '\n              password: ' + password + '\nSave the password now. It is not stored anywhere.');
