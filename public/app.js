'use strict';
(function () {
  var API = '/admin/api';
  var S = { csrf: '', meta: null, devices: [], frps: { ok: true }, sel: null, tab: 'tunnels', os: 'linux', cpu: 'amd64', config: '', configKey: '', timer: null };
  var app = document.getElementById('app');

  // ---------- helpers ----------
  var ICONS = {
    plus: 'M12 5v14M5 12h14',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    down: 'M12 4v11m0 0l-4-4m4 4l4-4M5 20h14',
    trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
    key: 'M14 10a4 4 0 1 0-3.9 4L12 16h2v2h2v2h3v-3l-5-5.5',
    out: 'M10 5H5v14h5M15 8l4 4-4 4M9 12h10',
    back: 'M15 5l-7 7 7 7',
    ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    power: 'M12 3v8M7 6.5a7 7 0 1 0 10 0',
    refresh: 'M20 11a8 8 0 0 0-14-4M4 4v4h4M4 13a8 8 0 0 0 14 4M20 20v-4h-4',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  };
  function icon(name) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p);
    return s;
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else if (typeof c === 'string' || typeof c === 'number') el.appendChild(document.createTextNode(String(c)));
    else el.appendChild(c);
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function btn(label, cls, onclick, ic, extra) {
    var a = { type: 'button', class: 'btn ' + (cls || ''), onclick: onclick };
    if (extra) for (var k in extra) a[k] = extra[k];
    return h('button', a, ic ? icon(ic) : null, label ? h('span', { text: label }) : null);
  }
  function iconBtn(ic, label, onclick, cls) {
    return h('button', { type: 'button', class: 'btn ghost iconbtn ' + (cls || ''), title: label, 'aria-label': label, onclick: onclick }, icon(ic));
  }
  function toast(msg) {
    var t = h('div', { class: 'toast', role: 'status', text: msg });
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }
  function api(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') { opts.headers['X-CSRF'] = S.csrf; }
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(API + path, opts).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      return (ct.indexOf('json') >= 0 ? r.json() : r.text()).then(function (d) {
        if (r.status === 401 && path !== '/login') { showLogin('Your session ended. Sign in again.'); throw new Error('auth'); }
        if (!r.ok) throw new Error((d && d.error) || 'Request failed (' + r.status + ')');
        return d;
      });
    });
  }
  function copyText(text, label) {
    var done = function () { toast((label || 'Text') + ' copied'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
    function fallback() {
      var ta = h('textarea', { 'aria-hidden': 'true' }); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Copy failed. Select the text and copy it.'); }
      ta.remove();
    }
  }
  function download(name, text) {
    var a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }
  function ago(iso) {
    if (!iso) return '';
    var t = Date.parse(iso); if (isNaN(t)) return '';
    var s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 90) return 'just now';
    if (s < 5400) return Math.round(s / 60) + ' min ago';
    if (s < 129600) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function bytes(n) {
    if (!n) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(1) : n) + ' ' + u[i];
  }
  function dev() { return S.devices.find(function (d) { return d.id === S.sel; }); }

  // ---------- dialogs ----------
  function modal(build) {
    var dlg = h('dialog');
    var close = function () { dlg.close(); dlg.remove(); };
    dlg.addEventListener('cancel', function () { setTimeout(function () { dlg.remove(); }, 0); });
    dlg.appendChild(build(close));
    document.body.appendChild(dlg);
    dlg.showModal();
    return dlg;
  }
  function confirmBox(title, text, okLabel, onOk) {
    modal(function (close) {
      var errBox = h('div');
      return h('div', { class: 'dlg' }, h('h2', { text: title }), h('p', { text: text }), errBox,
        h('div', { class: 'acts' },
          btn('Cancel', '', close),
          btn(okLabel, 'solid-danger', function (e) {
            e.target.closest('button').disabled = true;
            onOk().then(close, function (er) { clear(errBox).appendChild(h('p', { class: 'err', text: er.message })); e.target.closest('button').disabled = false; });
          })));
    });
  }

  // ---------- login ----------
  function showLogin(msg) {
    stopPoll();
    document.body.classList.remove('has-device');
    var err = h('p', { class: 'err', role: 'alert', text: msg || '' });
    if (!msg) err.hidden = true;
    var u = h('input', { type: 'text', id: 'u', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
    var p = h('input', { type: 'password', id: 'p', name: 'password', autocomplete: 'current-password', required: true });
    var go = h('button', { type: 'submit', class: 'btn primary', text: 'Sign in' });
    var form = h('form', { novalidate: true, onsubmit: function (e) {
      e.preventDefault(); err.hidden = true; go.disabled = true;
      api('POST', '/login', { username: u.value, password: p.value }).then(function (r) {
        S.csrf = r.csrf; p.value = ''; boot();
      }, function (er) { err.textContent = er.message; err.hidden = false; go.disabled = false; p.select(); });
    } },
      h('h2', { text: 'Sign in' }),
      h('p', { class: 'sub', text: 'Admin access for devices and tunnels.' }),
      err,
      h('div', { class: 'field' }, h('label', { class: 'f', for: 'u', text: 'Username' }), u),
      h('div', { class: 'field' }, h('label', { class: 'f', for: 'p', text: 'Password' }), p),
      go);
    clear(app).appendChild(h('div', { class: 'login' },
      h('section', { class: 'login-art' },
        h('div', null, h('div', { class: 'brand' }, h('i'), h('span', { text: 'Tunnels' })),
          h('h1', { style: false, text: 'Your machines, on public names.' }),
          h('p', { text: 'Each device gets its own token. Each app on it gets its own address under ' + S.meta.baseDomain + ', or your own domain via CNAME.' })),
        wire()),
      h('section', { class: 'login-form' }, form)));
    u.focus();
  }
  function wire() {
    var ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', '0 0 420 120'); s.setAttribute('class', 'wire'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke-linecap', 'round');
    function el(t, a) { var e = document.createElementNS(ns, t); for (var k in a) e.setAttribute(k, a[k]); s.appendChild(e); }
    el('rect', { x: 8, y: 34, width: 96, height: 52, rx: 6, stroke: '#6fa3ae', 'stroke-width': 2 });
    el('rect', { x: 316, y: 34, width: 96, height: 52, rx: 6, stroke: '#6fa3ae', 'stroke-width': 2 });
    el('path', { d: 'M104 60h212', stroke: '#f2b84b', 'stroke-width': 3, 'stroke-dasharray': '2 9' });
    el('circle', { cx: 60, cy: 60, r: 5, fill: '#f2b84b' });
    el('circle', { cx: 364, cy: 60, r: 5, fill: '#fff' });
    return s;
  }

  // ---------- shell ----------
  function showShell() {
    var srv = h('div', { class: 'srv', id: 'srv' });
    clear(app).appendChild(h('div', { class: 'shell' },
      h('header', { class: 'top' },
        h('div', { class: 'brand' }, h('i'), h('span', { text: 'Tunnels' })),
        h('span', { class: 'host', text: S.meta.baseDomain }),
        h('div', { class: 'grow' }), srv,
        btn('Sign out', 'ghost sm', function () { api('POST', '/logout', {}).then(function () { S.csrf = ''; showLogin(); }, function () {}); }, 'out')),
      h('div', { class: 'main' },
        h('nav', { class: 'rail', 'aria-label': 'Devices', id: 'rail' }),
        h('main', { class: 'pane', id: 'pane' }))));
  }
  function renderSrv() {
    var s = document.getElementById('srv'); if (!s) return;
    s.setAttribute('title', S.frps.ok ? 'Tunnel server up' : 'Tunnel server not answering'); clear(s).appendChild(h('span', { class: 'dot ' + (S.frps.ok ? 'on' : 'warn'), role: 'img', 'aria-label': S.frps.ok ? 'Tunnel server up' : 'Tunnel server not answering' }));
    s.appendChild(h('span', { class: 't', text: S.frps.ok ? 'Tunnel server up' : 'Tunnel server not answering' }));
  }
  function renderRail() {
    var r = document.getElementById('rail'); if (!r) return;
    clear(r);
    r.appendChild(h('div', { class: 'rail-head' }, h('h2', { text: 'Devices' }), btn('Add', 'sm', addDevice, 'plus')));
    if (!S.devices.length) {
      r.appendChild(h('div', { class: 'empty' }, h('h3', { text: 'No devices yet' }),
        h('p', { text: 'A device is one machine that runs the tunnel client. Add your first one to get its setup steps.' }),
        btn('Add a device', 'primary', addDevice, 'plus')));
      return;
    }
    S.devices.forEach(function (d) {
      var on = d.tunnels.filter(function (t) { return t.online; }).length;
      var sub = !d.enabled ? 'Disabled' : d.tunnels.length + (d.tunnels.length === 1 ? ' tunnel' : ' tunnels') + (d.online ? ', ' + on + ' live' : '');
      r.appendChild(h('button', { type: 'button', class: 'dev', 'aria-current': d.id === S.sel ? 'true' : 'false', onclick: function () { go(d.id, S.tab); } },
        h('div', { class: 'n' }, h('span', { class: 'dot ' + (d.enabled && d.online ? 'on' : d.enabled && d.tunnels.length ? 'warn' : 'off') }), h('span', { text: d.name })),
        h('div', { class: 'm', text: sub })));
    });
  }

  // ---------- routing ----------
  function go(id, tab) { location.hash = id ? '#/d/' + id + '/' + (tab || 'tunnels') : '#/'; }
  function applyHash() {
    var m = /^#\/d\/(d[a-f0-9]{8})\/(tunnels|setup)$/.exec(location.hash);
    S.sel = m ? m[1] : null; S.tab = m ? m[2] : S.tab;
    if (S.sel && !dev()) { S.sel = null; }
    document.body.classList.toggle('has-device', !!S.sel);
    renderRail(); renderPane(true);
  }

  // ---------- pane ----------
  function renderPane(full) {
    var pane = document.getElementById('pane'); if (!pane) return;
    var d = dev();
    if (!d) {
      clear(pane);
      if (!S.devices.length) pane.appendChild(h('div', { class: 'empty' }, h('h3', { text: 'Start with a device' }), h('p', { text: 'Add a machine, then give each app running on it a public address. The panel writes the client config and the install steps for that machine.' })));
      else pane.appendChild(h('div', { class: 'empty' }, h('h3', { text: 'Pick a device' }), h('p', { text: 'Choose a device on the left to manage its tunnels or see its setup steps.' })));
      return;
    }
    if (full || !document.getElementById('pane-body')) {
      clear(pane);
      pane.appendChild(h('div', { id: 'pane-head' }));
      pane.appendChild(h('div', { class: 'tabs', role: 'tablist' },
        tabBtn('tunnels', 'Tunnels'), tabBtn('setup', 'Setup and instructions')));
      pane.appendChild(h('div', { id: 'pane-body' }));
      S.configKey = '';
    }
    renderHead(d);
    if (S.tab === 'tunnels') renderTunnels(d); else renderSetup(d, full);
  }
  function tabBtn(id, label) {
    return h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': S.tab === id ? 'true' : 'false', onclick: function () { go(S.sel, id); } }, label);
  }
  function renderHead(d) {
    var el = document.getElementById('pane-head'); clear(el);
    var live = d.enabled && d.online;
    var st = !d.enabled ? h('span', { class: 'pill warn' }, h('span', { class: 'dot' }), 'Disabled')
      : live ? h('span', { class: 'pill on' }, h('span', { class: 'dot' }), 'Client connected')
      : h('span', { class: 'pill warn' }, h('span', { class: 'dot' }), 'Client not connected');
    el.className = 'pane-head';
    el.appendChild(h('div', { class: 'ttl' },
      btn('Devices', 'ghost sm back', function () { go(null); }, 'back'),
      h('h1', { text: d.name }),
      h('div', { class: 'meta' }, st,
        h('span', { text: ({ linux: 'Linux', macos: 'macOS', windows: 'Windows' })[d.os] || d.os }),
        d.clientHost ? h('span', { text: d.clientHost }) : null,
        d.lastConnected && !live ? h('span', { text: 'last seen ' + ago(d.lastConnected) }) : null,
        h('span', { class: 'mono', text: d.id }))));
    el.appendChild(h('div', null, btn('Edit device', '', function () { editDevice(d); }, 'edit')));
  }

  // ---------- tunnels tab ----------
  function renderTunnels(d) {
    var body = document.getElementById('pane-body'); clear(body);
    body.setAttribute('role', 'tabpanel');
    if (!S.frps.ok) body.appendChild(h('p', { class: 'callout', text: 'The tunnel server is not answering, so live status is unavailable. Your settings are still saved.' }));
    body.appendChild(h('div', { class: 'tun-head' }, h('h2', { text: 'Applications' }), h('div', { class: 'acts' }, btn('Add TCP tunnel', '', function () { tcpDialog(d, null); }, 'plus'), btn('Add tunnel', 'primary', function () { tunnelDialog(d, null); }, 'plus'))));
    if (!d.tunnels.length) {
      body.appendChild(h('div', { class: 'empty' }, h('h3', { text: 'No tunnels on this device' }),
        h('p', { text: 'A tunnel connects one local port, such as a site on port 3000, to a public address.' }),
        btn('Add the first tunnel', 'primary', function () { tunnelDialog(d, null); }, 'plus')));
      return;
    }
    d.tunnels.forEach(function (t) {
      var pill = !t.enabled ? h('span', { class: 'pill off' }, h('span', { class: 'dot' }), 'Paused')
        : t.online ? h('span', { class: 'pill on' }, h('span', { class: 'dot' }), 'Live')
        : h('span', { class: 'pill warn' }, h('span', { class: 'dot' }), 'Waiting for client');
      var tcp = t.kind === 'tcp';
      var urls = tcp ? (t.pub
          ? h('div', { class: 'urls' }, h('span', { class: 'mono', text: t.pub.address }),
              h('span', { text: t.pub.expired ? 'Public port expired' : !t.pub.listening ? 'Public port closed' : t.pub.allow.length ? 'Allowed: ' + t.pub.allow.join(', ') : 'Open to anyone: protect it with the service password' }),
              t.pub.error ? h('span', { text: t.pub.error }) : null,
              h('span', { text: t.pub.conns + ' open, ' + t.pub.total + ' total since restart' + (t.pub.denied ? ', ' + t.pub.denied + ' refused' : '') + (t.pub.lastIp ? ', last from ' + t.pub.lastIp : '') + (t.pub.expiresAt ? ', expires ' + new Date(t.pub.expiresAt).toLocaleString() : '') }))
          : h('div', { class: 'urls' }, h('span', { text: 'Private TCP (SSH / database), reached with the connect command' })))
        : h('div', { class: 'urls' }, h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer', text: t.host }));
      t.customDomains.forEach(function (c) { urls.appendChild(h('a', { href: 'https://' + c + '/', target: '_blank', rel: 'noopener noreferrer', text: c })); });
      body.appendChild(h('div', { class: 'tun' + (t.enabled ? '' : ' off') },
        h('div', null,
          h('div', { class: 'app' }, h('span', { text: t.app }), pill),
          urls,
          h('div', { class: 'to', text: 'forwards to ' + t.localHost + ':' + t.localPort + (t.online ? '   today: ' + bytes(t.inToday) + ' in, ' + bytes(t.outToday) + ' out' : '') })),
        h('div', { class: 'acts' },
          tcp && t.pub ? iconBtn('copy', 'Copy public address', function () { copyText(t.pub.address, 'Address'); })
          : tcp ? iconBtn('copy', 'Copy connect command', function () { copyText('curl -fsSL ' + S.meta.origin + '/admin/connect.sh | sh -s -- <DEVICE_TOKEN> ' + t.id + ' ' + (t.localPort === 22 ? 2222 : 10000 + t.localPort % 50000), 'Connect command'); })
            : iconBtn('copy', 'Copy address', function () { copyText(t.url, 'Address'); }),
          iconBtn('power', t.enabled ? 'Pause tunnel' : 'Resume tunnel', function () {
            api('PATCH', '/tunnels/' + t.id, { enabled: !t.enabled }).then(function () { toast(t.enabled ? 'Paused. Re-download the config or run the sync step.' : 'Resumed. Re-download the config or run the sync step.'); return refresh(); }, function (e) { toast(e.message); });
          }),
          iconBtn('edit', 'Edit tunnel', function () { (tcp ? tcpDialog : tunnelDialog)(d, t); }),
          iconBtn('trash', 'Delete tunnel', function () {
            confirmBox('Delete "' + t.app + '"?', (t.host || 'It') + ' stops working once the client picks up the new config.', 'Delete tunnel', function () { return api('DELETE', '/tunnels/' + t.id).then(refresh); });
          }))));
    });
    body.appendChild(h('p', { class: 'note', text: 'After you change tunnels, the client needs the new config. Step 6 on the Setup tab shows the one-line sync.' }));
  }
  function tcpDialog(d, t) {
    modal(function (close) {
      var app_ = h('input', { type: 'text', id: 'f-app', maxlength: '60', value: t ? t.app : '', placeholder: 'e.g. Office SSH', autocomplete: 'off' });
      var host = h('input', { type: 'text', id: 'f-host', value: t ? t.localHost : '127.0.0.1', autocapitalize: 'none', spellcheck: 'false' });
      var port = h('input', { type: 'number', id: 'f-port', min: '1', max: '65535', value: t ? t.localPort : '22', placeholder: '22', inputmode: 'numeric' });
      var pub = t && t.pub;
      var isPublic = h('input', { type: 'checkbox', id: 'f-pub' }); isPublic.checked = !!pub;
      var pport = h('input', { type: 'number', id: 'f-pport', min: '1', max: '65535', value: pub ? pub.port : '', placeholder: 'auto', inputmode: 'numeric' });
      var allow = h('textarea', { id: 'f-allow', rows: '2', placeholder: '203.0.113.7, 198.51.100.0/24', spellcheck: 'false', autocapitalize: 'none' });
      allow.value = pub ? pub.allow.join('\n') : '';
      var exp = h('input', { type: 'number', id: 'f-exp', min: '1', max: '2160', placeholder: 'never', inputmode: 'numeric' });
      var maxc = h('input', { type: 'number', id: 'f-maxc', min: '1', max: '200', value: pub ? pub.maxConns : '20', inputmode: 'numeric' });
      var more = h('div', { class: 'pubset' },
        h('div', { class: 'two' },
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-pport', text: 'Public port (must differ from local)' }), pport),
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-maxc', text: 'Max connections' }), maxc)),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-allow', text: 'Only allow these IPs (recommended)' }), allow),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-exp', text: pub && pub.expiresAt ? 'Extend: close the port after this many hours' : 'Close the port after this many hours' }), exp),
        h('p', { class: 'hint', text: 'Leave the IP list empty and anyone on the internet can reach the port, so the service behind it needs its own strong password or key. Public ports run from ' + S.meta.publicRange + ' on ' + S.meta.baseDomain + '.' }));
      function sync() { more.hidden = !isPublic.checked; }
      isPublic.addEventListener('change', sync); sync();
      var err = h('p', { class: 'err', role: 'alert' }); err.hidden = true;
      var save = h('button', { type: 'submit', class: 'btn primary', text: t ? 'Save changes' : 'Add TCP tunnel' });
      return h('form', { class: 'dlg', novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.hidden = true; save.disabled = true;
        var body = { app: app_.value, localHost: host.value, localPort: port.value, access: isPublic.checked ? 'public' : 'private' };
        if (isPublic.checked) { body.publicPort = pport.value; body.allow = allow.value; body.maxConns = maxc.value; if (exp.value !== '') body.expiresHours = exp.value; }
        (t ? api('PATCH', '/tunnels/' + t.id, body) : api('POST', '/devices/' + d.id + '/tcp-tunnels', body)).then(function () { close(); toast('Saved. Sync the client to apply it.'); return refresh(); },
          function (er) { err.textContent = er.message; err.hidden = false; save.disabled = false; });
      } },
        h('h2', { text: t ? 'Edit TCP tunnel' : 'Add a TCP tunnel' }), err,
        h('p', { class: 'hint', text: 'For SSH (22), PostgreSQL (5432), MySQL (3306) and similar. Private: reached only from a machine that runs the connect command. Public: the server opens its own port and forwards it to your local port.' }),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-app', text: 'Name' }), app_),
        h('div', { class: 'two' },
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-host', text: 'Local host' }), host),
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-port', text: 'Local port' }), port)),
        h('label', { class: 'chk', for: 'f-pub' }, isPublic, h('span', { text: 'Give it a public address and port' })),
        more,
        h('div', { class: 'acts' }, btn('Cancel', '', close), save));
    });
  }
  function tunnelDialog(d, t) {
    modal(function (close) {
      var app_ = h('input', { type: 'text', id: 'f-app', maxlength: '60', value: t ? t.app : '', placeholder: 'e.g. Clinic dashboard', autocomplete: 'off' });
      var sub = h('input', { type: 'text', id: 'f-sub', maxlength: '40', value: t ? t.subdomain : '', placeholder: 'clinic', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' });
      var host = h('input', { type: 'text', id: 'f-host', value: t ? t.localHost : '127.0.0.1', autocapitalize: 'none', spellcheck: 'false' });
      var port = h('input', { type: 'number', id: 'f-port', min: '1', max: '65535', value: t ? t.localPort : '', placeholder: '3000', inputmode: 'numeric' });
      var cds = h('textarea', { id: 'f-cd', rows: '2', placeholder: 'app.example.com', spellcheck: 'false', autocapitalize: 'none' });
      cds.value = t ? t.customDomains.join('\n') : '';
      var err = h('p', { class: 'err', role: 'alert' }); err.hidden = true;
      var save = h('button', { type: 'submit', class: 'btn primary', text: t ? 'Save changes' : 'Add tunnel' });
      return h('form', { class: 'dlg', novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.hidden = true; save.disabled = true;
        var body = { app: app_.value, subdomain: sub.value, localHost: host.value, localPort: port.value, customDomains: cds.value };
        (t ? api('PATCH', '/tunnels/' + t.id, body) : api('POST', '/devices/' + d.id + '/tunnels', body)).then(function () { close(); toast(t ? 'Saved. Sync the client to apply it.' : 'Tunnel added. Sync the client to apply it.'); return refresh(); },
          function (er) { err.textContent = er.message; err.hidden = false; save.disabled = false; });
      } },
        h('h2', { text: t ? 'Edit tunnel' : 'Add a tunnel' }), err,
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-app', text: 'Application' }), app_),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-sub', text: 'Public address' }),
          h('div', { class: 'input-affix' }, sub, h('span', { class: 'affix', text: '.' + S.meta.baseDomain }))),
        h('div', { class: 'two' },
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-host', text: 'Local host' }), host),
          h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-port', text: 'Local port' }), port)),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'f-cd', text: 'Your own domains (optional)' }), cds,
          h('div', { class: 'hint', text: 'One per line. At your DNS provider, add a CNAME from that name to ' + S.meta.baseDomain + '. The certificate is issued on the first visit and can take a few seconds.' })),
        h('div', { class: 'acts' }, btn('Cancel', '', close), save));
    });
  }

  // ---------- device dialogs ----------
  function addDevice() {
    modal(function (close) {
      var name = h('input', { type: 'text', id: 'dn', maxlength: '60', placeholder: 'e.g. Office mini PC', autocomplete: 'off' });
      var os = osSelect('linux');
      var notes = h('textarea', { id: 'dnotes', maxlength: '300', placeholder: 'Where it lives, what runs on it (optional)' });
      var err = h('p', { class: 'err', role: 'alert' }); err.hidden = true;
      var save = h('button', { type: 'submit', class: 'btn primary', text: 'Create device' });
      return h('form', { class: 'dlg', novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.hidden = true; save.disabled = true;
        api('POST', '/devices', { name: name.value, os: os.value, notes: notes.value }).then(function (d) {
          close(); S.os = d.os; return refresh().then(function () { go(d.id, 'tunnels'); });
        }, function (er) { err.textContent = er.message; err.hidden = false; save.disabled = false; });
      } },
        h('h2', { text: 'Add a device' }), err,
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'dn', text: 'Name' }), name),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'dos', text: 'Operating system' }), os),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'dnotes', text: 'Notes' }), notes),
        h('div', { class: 'acts' }, btn('Cancel', '', close), save));
    });
    setTimeout(function () { var n = document.getElementById('dn'); if (n) n.focus(); }, 30);
  }
  function osSelect(v) {
    var s = h('select', { id: 'dos' }, h('option', { value: 'linux', text: 'Linux' }), h('option', { value: 'macos', text: 'macOS' }), h('option', { value: 'windows', text: 'Windows' }));
    s.value = v; return s;
  }
  function editDevice(d) {
    modal(function (close) {
      var name = h('input', { type: 'text', id: 'en', maxlength: '60', value: d.name, autocomplete: 'off' });
      var os = osSelect(d.os);
      var notes = h('textarea', { id: 'enotes', maxlength: '300' }); notes.value = d.notes || '';
      var err = h('p', { class: 'err', role: 'alert' }); err.hidden = true;
      var save = h('button', { type: 'submit', class: 'btn primary', text: 'Save' });
      return h('form', { class: 'dlg', novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.hidden = true; save.disabled = true;
        api('PATCH', '/devices/' + d.id, { name: name.value, os: os.value, notes: notes.value }).then(function () { close(); return refresh(); },
          function (er) { err.textContent = er.message; err.hidden = false; save.disabled = false; });
      } },
        h('h2', { text: 'Edit device' }), err,
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'en', text: 'Name' }), name),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'dos', text: 'Operating system' }), os),
        h('div', { class: 'field' }, h('label', { class: 'f', for: 'enotes', text: 'Notes' }), notes),
        h('div', { class: 'danger-zone' },
          btn(d.enabled ? 'Disable device' : 'Enable device', '', function () {
            api('PATCH', '/devices/' + d.id, { enabled: !d.enabled }).then(function () { close(); toast(d.enabled ? 'Disabled. New connections are refused.' : 'Enabled'); return refresh(); }, function (e2) { toast(e2.message); });
          }, 'power'),
          btn('Delete device', 'danger', function () {
            close();
            confirmBox('Delete "' + d.name + '"?', 'This removes the device and its ' + d.tunnels.length + ' tunnel(s). The machine will no longer be able to connect.', 'Delete device', function () {
              return api('DELETE', '/devices/' + d.id).then(function () { go(null); return refresh(); });
            });
          }, 'trash')),
        h('div', { class: 'acts' }, btn('Cancel', '', close), save));
    });
  }

  // ---------- setup tab ----------
  function codeBlock(text, cap) {
    var cp = btn('Copy', 'cp', function () { copyText(text, 'Command'); }, 'copy');
    return h('div', { class: 'code' + (cap ? ' has-cap' : '') }, cap ? h('div', { class: 'cap', text: cap }) : null, h('pre', null, h('code', { text: text })), cp);
  }
  function renderSetup(d, full) {
    var body = document.getElementById('pane-body');
    var key = [d.id, d.token, d.enabled, S.os, S.cpu, d.tunnels.map(function (t) { return [t.id, t.app, t.subdomain, t.localHost, t.localPort, t.enabled, t.customDomains.join()].join('|'); }).join(';')].join('#');
    if (S.configKey === key && !full) return;
    S.configKey = key;
    body.setAttribute('role', 'tabpanel');
    api('GET', '/devices/' + d.id + '/config').then(function (cfg) {
      if (S.configKey !== key || S.tab !== 'setup') return;
      S.config = cfg; drawSetup(d, cfg);
    }, function (e) { toast(e.message); });
  }
  function drawSetup(d, cfg) {
    var body = document.getElementById('pane-body'); clear(body);
    var v = S.meta.frpVersion, os = S.os, cpu = S.cpu;
    var plat = (os === 'windows' ? 'windows' : os === 'macos' ? 'darwin' : 'linux') + '_' + cpu;
    var ext = os === 'windows' ? 'zip' : 'tar.gz';
    var folder = 'frp_' + v + '_' + plat;
    var url = 'https://github.com/fatedier/frp/releases/download/v' + v + '/' + folder + '.' + ext;
    var syncUrl = S.meta.origin + '/admin/client/config';

    var osSeg = seg([['linux', 'Linux'], ['macos', 'macOS'], ['windows', 'Windows']], os, function (x) { S.os = x; S.cpu = 'amd64'; S.configKey = ''; renderSetup(dev(), true); });
    var cpuSeg = seg(os === 'macos' ? [['arm64', 'Apple silicon'], ['amd64', 'Intel']] : [['amd64', 'x86-64'], ['arm64', 'ARM64']], cpu, function (x) { S.cpu = x; S.configKey = ''; renderSetup(dev(), true); });

    body.appendChild(h('p', { class: 'setup-intro', text: 'Pick the system of "' + d.name + '". The command below already has its token filled in. The client dials out, so the machine needs no open inbound ports.' }));
    body.appendChild(h('div', null, osSeg, cpuSeg));

    var facts = h('dl', { class: 'facts' },
      h('dt', { text: 'Server' }), h('dd', { class: 'mono', text: S.meta.baseDomain + ':7000' }),
      h('dt', { text: 'Device ID' }), h('dd', { class: 'mono', text: d.user }),
      h('dt', { text: 'Token' }), h('dd', null, tokenRow(d)));

    // quick start: one command, only the local port is needed
    var qs = h('div', { class: 'quick' });
    var portIn = h('input', { type: 'number', id: 'qs-port', min: '1', max: '65535', value: S.qsPort || '3000', inputmode: 'numeric', autocomplete: 'off' });
    var cmdBox = h('div');
    function drawCmd() {
      S.qsPort = portIn.value;
      var pt = parseInt(portIn.value, 10); clear(cmdBox);
      if (!(pt >= 1 && pt <= 65535)) { cmdBox.appendChild(h('p', { class: 'hint', text: 'Enter a port between 1 and 65535.' })); return; }
      var c = os === 'windows'
        ? '& ([scriptblock]::Create((irm ' + S.meta.origin + '/admin/install.ps1))) -Token ' + d.token + ' -Port ' + pt
        : 'curl -fsSL ' + S.meta.origin + '/admin/install.sh | sh -s -- ' + d.token + ' ' + pt;
      cmdBox.appendChild(codeBlock(c, os === 'windows' ? 'PowerShell' : os === 'macos' ? 'Terminal' : 'Shell'));
    }
    portIn.addEventListener('input', drawCmd);
    qs.appendChild(h('h2', { text: 'Connect an app' }));
    qs.appendChild(h('p', { class: 'setup-intro', text: 'Type the port your app runs on. Paste the command on "' + d.name + '". It installs the client, gives the app a public address and keeps it running in the background, including after a reboot. Run it again with another port to add more apps.' }));
    qs.appendChild(h('div', { class: 'field' }, h('label', { class: 'f', for: 'qs-port', text: 'Local port' }), portIn));
    qs.appendChild(cmdBox);
    body.appendChild(qs); drawCmd();

    var manual = h('details', { class: 'manual' }, h('summary', { text: 'Manual setup (advanced)' }));
    var steps = h('ol', { class: 'steps' });
    function step(title, text, blocks) { steps.appendChild(h('li', null, h('h3', { text: title }), text ? h('p', { text: text }) : null, blocks)); }
    var cfgActs = h('div', { class: 'row-acts' },
      btn('Download frpc.toml', '', function () { download('frpc.toml', cfg); }, 'down'),
      btn('Copy config', '', function () { copyText(cfg, 'Config'); }, 'copy'));

    if (os === 'linux') {
      step('Install the client', 'Downloads frp ' + v + ' and installs only the client binary.', codeBlock(
        'curl -fsSL -o /tmp/frp.tar.gz ' + url + '\ntar -xzf /tmp/frp.tar.gz -C /tmp\nsudo install -m 755 /tmp/' + folder + '/frpc /usr/local/bin/frpc'));
      step('Save the config', 'This file holds the device token, so it is readable by root only.', [
        codeBlock('sudo install -d -m 755 /etc/frp\nsudo install -m 600 /dev/null /etc/frp/frpc.toml\nsudo tee /etc/frp/frpc.toml >/dev/null <<\'EOF\'\n' + cfg + 'EOF', 'bash'), cfgActs]);
      step('Check it before starting', 'Reports "syntax is ok" when the file parses.', codeBlock('frpc verify -c /etc/frp/frpc.toml'));
      step('Run it as a service', 'Starts at boot and restarts if it drops.', codeBlock(
        'sudo tee /etc/systemd/system/frpc.service >/dev/null <<\'EOF\'\n[Unit]\nDescription=frp client (' + S.meta.baseDomain + ')\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nExecStart=/usr/local/bin/frpc -c /etc/frp/frpc.toml\nRestart=always\nRestartSec=5\n\n[Install]\nWantedBy=multi-user.target\nEOF\nsudo systemctl daemon-reload\nsudo systemctl enable --now frpc'));
      step('Confirm it is connected', 'The device should show "Client connected" at the top of this page within a few seconds.', codeBlock('systemctl status frpc --no-pager\njournalctl -u frpc -n 20 --no-pager'));
      step('Pick up changes later', 'When you add or edit tunnels here, run this on the device. It fetches the new config with the device token and reloads the client without a restart.', codeBlock(
        'sudo sh -c \'curl -fsS -H "Authorization: Bearer ' + d.token + '" ' + syncUrl + ' -o /etc/frp/frpc.toml.new && install -m 600 /etc/frp/frpc.toml.new /etc/frp/frpc.toml && rm /etc/frp/frpc.toml.new && frpc reload -c /etc/frp/frpc.toml\''));
    } else if (os === 'macos') {
      var home = '$HOME';
      step('Install the client', 'Downloads frp ' + v + ' and installs only the client binary.', codeBlock(
        'curl -fsSL -o /tmp/frp.tar.gz ' + url + '\ntar -xzf /tmp/frp.tar.gz -C /tmp\nsudo mkdir -p /usr/local/bin\nsudo install -m 755 /tmp/' + folder + '/frpc /usr/local/bin/frpc'));
      step('Save the config', 'Keep this file private. It holds the device token.', [
        codeBlock('mkdir -p ' + home + '/.config/frp\ncat > ' + home + '/.config/frp/frpc.toml <<\'EOF\'\n' + cfg + 'EOF\nchmod 600 ' + home + '/.config/frp/frpc.toml', 'zsh'), cfgActs]);
      step('Check it before starting', null, codeBlock('frpc verify -c ' + home + '/.config/frp/frpc.toml'));
      step('Start it at login', 'A launch agent keeps the client running and restarts it if it stops.', codeBlock(
        'cat > ' + home + '/Library/LaunchAgents/dev.tunnel.frpc.plist <<EOF\n<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>dev.tunnel.frpc</string>\n<key>ProgramArguments</key><array><string>/usr/local/bin/frpc</string><string>-c</string><string>' + home + '/.config/frp/frpc.toml</string></array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>StandardErrorPath</key><string>/tmp/frpc.log</string>\n<key>StandardOutPath</key><string>/tmp/frpc.log</string>\n</dict></plist>\nEOF\nlaunchctl bootstrap gui/$(id -u) ' + home + '/Library/LaunchAgents/dev.tunnel.frpc.plist'));
      step('Confirm it is connected', 'The device should show "Client connected" at the top of this page within a few seconds.', codeBlock('tail -n 20 /tmp/frpc.log'));
      step('Pick up changes later', 'When you add or edit tunnels here, run this on the device.', codeBlock(
        'curl -fsS -H "Authorization: Bearer ' + d.token + '" ' + syncUrl + ' -o ' + home + '/.config/frp/frpc.toml && frpc reload -c ' + home + '/.config/frp/frpc.toml'));
    } else {
      step('Install the client', 'Run in PowerShell. Downloads frp ' + v + ' into your user folder.', codeBlock(
        '$d = "$env:USERPROFILE\\frp"\nNew-Item -ItemType Directory -Force $d | Out-Null\nInvoke-WebRequest ' + url + ' -OutFile "$d\\frp.zip"\nExpand-Archive "$d\\frp.zip" -DestinationPath $d -Force\nCopy-Item "$d\\' + folder + '\\frpc.exe" "$d\\frpc.exe" -Force', 'PowerShell'));
      step('Save the config', 'Download the file and put it at %USERPROFILE%\\frp\\frpc.toml, or write it from PowerShell.', [
        codeBlock('@\'\n' + cfg + '\'@ | Set-Content -Encoding ascii "$env:USERPROFILE\\frp\\frpc.toml"', 'PowerShell'), cfgActs]);
      step('Check it before starting', null, codeBlock('& "$env:USERPROFILE\\frp\\frpc.exe" verify -c "$env:USERPROFILE\\frp\\frpc.toml"', 'PowerShell'));
      step('Start it at sign-in', 'Creates a scheduled task that runs the client whenever you sign in.', codeBlock(
        'schtasks /Create /TN "frpc" /SC ONLOGON /RL LIMITED /F /TR "\\"%USERPROFILE%\\frp\\frpc.exe\\" -c \\"%USERPROFILE%\\frp\\frpc.toml\\""\nschtasks /Run /TN "frpc"', 'Command Prompt'));
      step('Confirm it is connected', 'The device should show "Client connected" at the top of this page within a few seconds.', null);
      step('Pick up changes later', 'When you add or edit tunnels here, run this on the device.', codeBlock(
        'Invoke-WebRequest -Headers @{Authorization="Bearer ' + d.token + '"} ' + syncUrl + ' -OutFile "$env:USERPROFILE\\frp\\frpc.toml"\n& "$env:USERPROFILE\\frp\\frpc.exe" reload -c "$env:USERPROFILE\\frp\\frpc.toml"', 'PowerShell'));
    }
    manual.appendChild(facts); manual.appendChild(steps); body.appendChild(manual);

    var enabled = d.tunnels.filter(function (t) { return t.enabled && t.kind !== 'tcp'; });
    if (enabled.length) {
      var t0 = enabled[0];
      body.appendChild(h('h2', { text: 'Test a tunnel' }));
      body.appendChild(h('p', { class: 'setup-intro', text: 'Start anything on port ' + t0.localPort + ' on the device, for example a quick test page, then open ' + t0.host + '.' }));
      body.appendChild(codeBlock(os === 'windows' ? 'py -m http.server ' + t0.localPort : 'python3 -m http.server ' + t0.localPort));
    }
    var tsT = h('details', { class: 'manual' }, h('summary', { text: 'Troubleshooting: public URL returns 403 or an error' }));
    var tsB = h('div', { class: 'steps' });
    var ex = d.tunnels.filter(function (t) { return t.enabled && t.kind !== 'tcp'; })[0];
    var exHost = ex ? ex.host : 'SUB.' + S.meta.baseDomain, exPort = ex ? ex.localPort : 11434;
    var confPath = (os === 'windows' ? '%USERPROFILE%\\frp\\frpc.toml' : os === 'macos' ? '~/.config/frp/frpc.toml' : '/etc/frp/frpc.toml (or ~/.config/frp/frpc.toml when installed without root)');
    tsB.appendChild(h('h3', { text: 'Empty 403 from the public URL' }));
    tsB.appendChild(h('p', { text: 'An empty 403 means the app on the device rejected the Host header. The client forwards the tunnel hostname unchanged unless the config has hostHeaderRewrite. Ollama on port 11434 does this. Panel configs include the line for every tunnel, so an old file on the device is the usual cause. Check in this order:' }));
    tsB.appendChild(codeBlock('curl -i http://127.0.0.1:' + exPort + '/\ncurl -i -H "Host: ' + exHost + '" http://127.0.0.1:' + exPort + '/\ngrep -n hostHeaderRewrite <frpc.toml path>\ncurl -i https://' + exHost + '/'));
    tsB.appendChild(h('p', { text: '1: should be 200. 2: a 403 here confirms the Host header is the cause. 3: no output means the config is old. 4: should be 200 once fixed. Config file on this device: ' + confPath }));
    tsB.appendChild(h('h3', { text: 'Fix: refresh the config' }));
    tsB.appendChild(h('p', { text: 'Run the install command above again. It downloads the current config, which always includes hostHeaderRewrite = "<local host>:<port>" for each tunnel. Or add that line by hand under the tunnel in frpc.toml.' }));
    tsB.appendChild(h('h3', { text: 'Apply without a restart' }));
    tsB.appendChild(h('p', { text: 'The generated config enables the local web server on port 7400, so this applies a changed file with no restart:' }));
    tsB.appendChild(codeBlock(os === 'windows' ? '& "$env:USERPROFILE\\frp\\frpc.exe" reload -c "$env:USERPROFILE\\frp\\frpc.toml"' : 'frpc reload -c <frpc.toml path>', os === 'windows' ? 'PowerShell' : 'Shell'));
    tsB.appendChild(h('h3', { text: 'Last resort: change the app instead' }));
    tsB.appendChild(h('p', { text: 'If the Host header cannot be rewritten, start Ollama with OLLAMA_ORIGINS=*. This is looser because Ollama then accepts any origin, so it is not the default. Prefer hostHeaderRewrite.' }));
    tsT.appendChild(tsB); body.appendChild(tsT);
    var custom = d.tunnels.filter(function (t) { return t.customDomains.length; });
    if (custom.length) {
      body.appendChild(h('h2', { text: 'DNS for your own domains' }));
      var lines = [];
      custom.forEach(function (t) { t.customDomains.forEach(function (c) { lines.push(c + '.   CNAME   ' + S.meta.baseDomain + '.'); }); });
      body.appendChild(h('p', { class: 'setup-intro', text: 'Add these records at the DNS provider for each domain. A root domain such as example.com cannot hold a CNAME at most providers. Use a name like app.example.com, or ask the provider for CNAME flattening.' }));
      body.appendChild(codeBlock(lines.join('\n')));
    }
  }
  function seg(opts, val, on) {
    var el = h('div', { class: 'seg', role: 'group' });
    opts.forEach(function (o) { el.appendChild(h('button', { type: 'button', 'aria-pressed': val === o[0] ? 'true' : 'false', onclick: function () { on(o[0]); }, text: o[1] })); });
    return el;
  }
  function tokenRow(d) {
    var shown = false;
    var code = h('code', { text: d.token.slice(0, 6) + '••••••••••••••••••••' + d.token.slice(-4) });
    var wrap = h('div', { class: 'tokenrow' }, code,
      btn('Show', 'sm', function (e) { shown = !shown; code.textContent = shown ? d.token : d.token.slice(0, 6) + '••••••••••••••••••••' + d.token.slice(-4); e.currentTarget.querySelector('span').textContent = shown ? 'Hide' : 'Show'; }, 'eye'),
      btn('Copy', 'sm', function () { copyText(d.token, 'Token'); }, 'copy'),
      btn('New token', 'sm danger', function () {
        confirmBox('Replace the token?', 'The device disconnects until you put the new token in its config. Run the sync step on it, or download the config again.', 'Replace token', function () { return api('POST', '/devices/' + d.id + '/rotate-token', {}).then(refresh); });
      }, 'key'));
    return wrap;
  }

  // ---------- data ----------
  function loadDevices() {
    return api('GET', '/devices').then(function (r) {
      S.devices = r.devices; S.frps = r.frps;
    });
  }
  // devices endpoint omits tokens: fetch token for the open device
  function loadSelectedToken() {
    var d = dev(); if (!d || d.token) return Promise.resolve();
    return api('GET', '/devices/' + d.id).then(function (full) { d.token = full.token; });
  }
  function refresh() {
    return loadDevices().then(function () {
      var cur = dev(); if (S.sel && !cur) { go(null); return; }
      return loadSelectedToken();
    }).then(function () { renderSrv(); renderRail(); renderPane(false); });
  }
  // keep token across list reloads
  var origLoad = loadDevices;
  loadDevices = function () {
    var tok = {}; S.devices.forEach(function (d) { if (d.token) tok[d.id] = d.token; });
    return origLoad().then(function () { S.devices.forEach(function (d) { if (tok[d.id]) d.token = tok[d.id]; }); });
  };
  function stopPoll() { if (S.timer) { clearInterval(S.timer); S.timer = null; } }
  function startPoll() {
    stopPoll();
    S.timer = setInterval(function () { if (!document.hidden && !document.querySelector('dialog[open]')) refresh().catch(function () {}); }, 10000);
  }

  function boot() {
    api('GET', '/session').then(function (s) {
      S.meta = s;
      if (!s.authed) return showLogin();
      S.csrf = s.csrf;
      showShell();
      return loadDevices().then(function () { if (!location.hash.slice(2) && S.devices.length === 1 && window.matchMedia('(min-width:861px)').matches) location.hash = '#/d/' + S.devices[0].id + '/tunnels'; renderSrv(); applyHash(); return loadSelectedToken(); }).then(function () { renderPane(true); startPoll(); });
    }).catch(function (e) { if (e.message !== 'auth') clear(app).appendChild(h('p', { class: 'boot-msg', text: 'Could not load the panel: ' + e.message })); });
  }
  window.addEventListener('hashchange', function () { if (!S.meta || !document.getElementById('pane')) return; applyHash(); loadSelectedToken().then(function () { renderPane(true); }); });
  boot();
})();
