/*
 * orbit-anope — NOTICE NickServ/Anope → événements Orbit + CTA invité + IDENTIFY.
 *
 * Sans NickServ, pas de compte. Anope LineWrappe souvent : on fusionne ~600 ms
 * puis on émet `anope:<kind>`. `anope:unregistered` ouvre le popup d’enregistrement.
 * `anope:enforce` (countdown « pseudo sera changé dans … ») ouvre le formulaire
 * mot de passe ; le délai est lu dans la notice (réglages Anope variables).
 * `anope:forced` (pseudo changé en Guest/ENuser|…) explique le changement et
 * propose de créer un compte.
 *
 * La notice d’entrée arrive parfois AVANT le chargement du plugin (handoff) :
 * on rejoue aussi les NOTICE NickServ déjà dans les buffers.
 *
 * Les CTA n’apparaissent qu’après le splash de boot (écran de chargement).
 *
 * config.json:
 *   "plugins": [".../orbit-anope/orbit-anope.js?v=18"]
 */
(function () {
  'use strict';
  if (typeof Orbit === 'undefined' || !Orbit.plugin) return;

  var DISMISS_PREFIX = 'orbit-anope:dismissed:';
  var COALESCE_MS = 600;
  var IDENTIFY_TIMEOUT_MS = 12000;
  var SUCCESS_CLOSE_MS = 1400;
  var IDENTIFY_POLL_MS = 3000;
  var STYLE_ID = 'orbit-anope-css';

  Orbit.plugin('orbit-anope', function (orbit, log) {
    var React = orbit.React;
    var h = React.createElement;
    var useSyncExternalStore = React.useSyncExternalStore;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;

    var pending = [];
    var coalesceTimer = 0;
    var shownUnregistered = false;
    var dismissedEnforce = false;
    var identifyTimer = 0;
    var successTimer = 0;
    var identifyPollTimer = 0;

    var ui = { nick: '', guest: false, enforce: null, forced: null, register: false, registerNick: '', listeners: new Set() };
    var snap = { nick: '', guest: false, enforce: null, forced: null, register: false, registerNick: '' };
    function subscribeUi(cb) { ui.listeners.add(cb); return function () { ui.listeners.delete(cb); }; }
    function uiSnap() { return snap; }
    function notifyUi() {
      snap = {
        nick: ui.nick, guest: ui.guest, enforce: ui.enforce, forced: ui.forced,
        register: ui.register, registerNick: ui.registerNick,
      };
      ui.listeners.forEach(function (l) { l(); });
    }
    function setRegister(on, nick) {
      ui.register = !!on;
      ui.registerNick = on ? (nick || '') : '';
      notifyUi();
    }
    function setPromptNick(nick) {
      var next = nick || '';
      if (ui.nick === next) return;
      ui.nick = next;
      notifyUi();
    }
    function setGuest(on) {
      var next = !!on;
      if (ui.guest === next) return;
      ui.guest = next;
      notifyUi();
    }
    function markGuest() {
      if (orbit.state.account()) return;
      if ((orbit.config().features || {}).register === false) return;
      setGuest(true);
    }
    function quotedNick(nick) {
      var inner = orbit.i18n.pick({
        fr: '«\u00a0' + nick + '\u00a0»',
        en: '“' + nick + '”',
      });
      return h('span', { className: 'guestprompt__nick' }, inner);
    }
    function networkName() {
      try {
        var n = orbit.server && typeof orbit.server.network === 'function' && orbit.server.network();
        if (n) return String(n);
      } catch (e) { /* ignore */ }
      var branding = (orbit.config() || {}).branding || {};
      return branding.name || 'EntreNous.chat';
    }
    function badgeTargetRect() {
      var nodes = document.querySelectorAll('.anope-guest-badge');
      var vw = window.innerWidth || 0;
      var vh = window.innerHeight || 0;
      for (var i = 0; i < nodes.length; i++) {
        var r = nodes[i].getBoundingClientRect();
        if (r.width > 1 && r.height > 1
          && r.right > 0 && r.left < vw
          && r.bottom > 0 && r.top < vh) return r;
      }
      return null;
    }
    function flyToBadge(fromEl) {
      var src = fromEl && fromEl.getBoundingClientRect ? fromEl.getBoundingClientRect() : null;
      var dest = badgeTargetRect();
      if (!src || !dest) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var sx = src.left + src.width / 2;
      var sy = src.top + src.height / 2;
      var dx = dest.left + dest.width / 2;
      var dy = dest.top + dest.height / 2;
      var fly = document.createElement('span');
      fly.className = 'anope-guest-fly';
      fly.setAttribute('aria-hidden', 'true');
      fly.textContent = '🔐';
      fly.style.left = sx + 'px';
      fly.style.top = sy + 'px';
      document.body.appendChild(fly);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          fly.style.left = dx + 'px';
          fly.style.top = dy + 'px';
          fly.style.transform = 'translate(-50%, -50%) scale(0.35)';
          fly.style.opacity = '0.12';
        });
      });
      setTimeout(function () {
        if (fly.parentNode) fly.parentNode.removeChild(fly);
      }, 640);
    }
    function setEnforce(next) {
      ui.enforce = next;
      notifyUi();
      if (next && !next.success) startIdentifyPoll();
      else stopIdentifyPoll();
    }
    function setForced(next) {
      ui.forced = next;
      notifyUi();
    }

    function foldNick(n) {
      return String(n || '').replace(/^[@+%~&]/, '').trim().toLowerCase();
    }
    function dismissKey() {
      return DISMISS_PREFIX + (foldNick(orbit.state.nick()) || '*');
    }
    function dismissed() {
      try { return sessionStorage.getItem(dismissKey()) === '1'; } catch (e) { return false; }
    }
    function markDismissed() {
      try { sessionStorage.setItem(dismissKey(), '1'); } catch (e) { /* ignore */ }
      shownUnregistered = true;
      setPromptNick('');
    }

    function stripIrc(text) {
      return String(text || '')
        .replace(/\x03(\d{1,2}(,\d{1,2})?)?/g, '')
        .replace(/[\x02\x0f\x16\x1d\x1e\x1f]/g, '');
    }
    function foldText(text) {
      return stripIrc(text).toLowerCase()
        .replace(/[àáâä]/g, 'a').replace(/[éèêë]/g, 'e')
        .replace(/[îï]/g, 'i').replace(/[ôö]/g, 'o')
        .replace(/[ùûü]/g, 'u').replace(/ç/g, 'c');
    }

    function isEnforceText(t) {
      if (/(sera change|will be changed|i will change your nick|je (vais |changerai )?(changer |ton |votre )*(pseudo|nick))/.test(t)
        && /(identifi|minute|second|seconde|protect)/.test(t)) return true;
      if (/si vous ne (vous )?identifiez pas|if you do not identify|if you don't identify/.test(t)
        && /(change|changed|pseudo|nick)/.test(t)) return true;
      if (/vous avez \d+.+\bpour (vous )?identifi|you have \d+.+\bto identify/.test(t)) return true;
      if (/enregistre et protege|registered and protected/.test(t) && /identif/.test(t)) return true;
      return false;
    }

    function isForcedText(t) {
      if (/pseudo est maintenant change(e)? en/.test(t)) return true;
      if (/nick(name)? is now (being )?changed to/.test(t)) return true;
      if (/nick(name)? has been changed to/.test(t)) return true;
      return false;
    }

    function parseForcedNick(text) {
      var raw = stripIrc(text);
      var m = raw.match(/chang[eé]e? en\s+(\S+)/i) || raw.match(/changed to\s+(\S+)/i);
      if (!m) return '';
      return m[1].replace(/[.,;:!?]+$/g, '');
    }

    /** Durée Anope dans la notice : « 1 minute », « 20 secondes », « une minute », … */
    function parseEnforceSeconds(text) {
      var t = foldText(text);
      var total = 0;
      var found = false;
      function add(re, mul) {
        var m = t.match(re);
        if (m) { total += parseInt(m[1], 10) * mul; found = true; }
      }
      add(/(\d+)\s*(heures?|hours?)\b/, 3600);
      add(/(\d+)\s*(minutes?|mins?)\b/, 60);
      add(/(\d+)\s*(secondes?|seconds?|secs?)\b/, 1);
      if (!found) {
        if (/\b(une|one)\s+heure\b/.test(t) || /\b(une|one)\s+hour\b/.test(t)) { total += 3600; found = true; }
        if (/\b(une|one)\s+minute\b/.test(t)) { total += 60; found = true; }
        if (/\b(une|one)\s+seconde/.test(t) || /\b(une|one)\s+second\b/.test(t)) { total += 1; found = true; }
      }
      return found ? Math.max(1, total) : 0;
    }

    function classify(text) {
      var t = foldText(text);
      if (!t.trim()) return 'other';
      if (/password accepted|successfully identified|already identified|now recognized|deja identifi/.test(t)
        || /mot de passe accepte/.test(t)
        || /vous (etes|avez ete) (maintenant )?identifi/.test(t)
        || /you (are now|have been) identified/.test(t)
        || /now identified as|logged in as/.test(t)
        || /identifie(e)? (avec succes|en tant que)/.test(t)) {
        return 'identified';
      }
      if (/(is now registered|est maintenant enregistr|has been registered|a (bien )?ete enregistr)/.test(t)
        && !/pas enregistr|not registered|isn['\u2018\u2019]?t registered/.test(t)) {
        return 'registered';
      }
      if (isForcedText(t)) return 'forced';
      if (isEnforceText(t)) return 'enforce';
      if (/pas enregistr|not registered|isn['\u2018\u2019]?t registered|pour l.enregistr|to register (it|this|your)|reseau-entrenous\.fr\/register|ieg\.entrenous\.chat\/compte\/creer|\/msg\s+nickserv\s+register|\/ns\s+register/.test(t)) {
        return 'unregistered';
      }
      if (/\bghost\b/.test(t)) return 'ghost';
      if (/invalid password|wrong password|password incorrect|access denied|authentication failed|mot de passe (invalide|incorrect)|identifi\w+ refus/.test(t)) {
        return 'denied';
      }
      return 'other';
    }

    function payload(kind, text) {
      return { kind: kind, from: 'NickServ', text: text, nick: orbit.state.nick() || '' };
    }

    function clearIdentifyTimer() {
      if (identifyTimer) { clearTimeout(identifyTimer); identifyTimer = 0; }
    }
    function clearSuccessTimer() {
      if (successTimer) { clearTimeout(successTimer); successTimer = 0; }
    }
    function stopIdentifyPoll() {
      if (identifyPollTimer) { clearInterval(identifyPollTimer); identifyPollTimer = 0; }
    }
    function isNowIdentified() {
      if (orbit.state.account()) return true;
      try {
        var st = orbit.state.get();
        if (st && typeof st.umodes === 'string' && st.umodes.indexOf('r') !== -1) return true;
      } catch (e) { /* ignore */ }
      return false;
    }
    function pollIdentified() {
      if (!ui.enforce || ui.enforce.success) { stopIdentifyPoll(); return; }
      if (isNowIdentified()) { onIdentified(); return; }
      if (ui.enforce.deadline && Date.now() >= ui.enforce.deadline) markGuest();
    }
    function startIdentifyPoll() {
      if (identifyPollTimer) return;
      pollIdentified();
      if (!ui.enforce || ui.enforce.success) return;
      identifyPollTimer = setInterval(pollIdentified, IDENTIFY_POLL_MS);
    }

    function dismissOrbitNickServ() {
      try {
        var st = orbit.state.get();
        if (st && typeof st.dismissNickServAlert === 'function') st.dismissNickServAlert();
      } catch (e) { /* ignore */ }
    }

    function onUnregistered(p) {
      if (orbit.state.account()) return;
      if ((orbit.config().features || {}).register === false) return;
      markGuest();
      if (shownUnregistered || ui.nick || ui.enforce || ui.forced || dismissed()) return;
      shownUnregistered = true;
      setPromptNick(p.nick || orbit.state.nick() || '…');
    }

    function onIdentified() {
      shownUnregistered = false;
      setGuest(false);
      setPromptNick('');
      setForced(null);
      clearIdentifyTimer();
      if (!ui.enforce) return;
      var cur = ui.enforce;
      setEnforce({
        nick: cur.nick,
        deadline: cur.deadline,
        error: '',
        pending: false,
        success: true,
      });
      clearSuccessTimer();
      successTimer = setTimeout(function () {
        successTimer = 0;
        setEnforce(null);
      }, SUCCESS_CLOSE_MS);
    }

    function onDenied() {
      if (!ui.enforce) return;
      clearIdentifyTimer();
      var cur = ui.enforce;
      setEnforce({
        nick: cur.nick,
        deadline: cur.deadline,
        error: orbit.i18n.pick({
          fr: 'Mot de passe refusé. Vérifie et réessaie.',
          en: 'Password rejected. Check it and try again.',
        }),
        pending: false,
        success: false,
      });
    }

    function onEnforce(p, ts, fromHistory) {
      if (fromHistory && dismissedEnforce) return;
      if (orbit.state.account() && !ui.enforce) return;
      dismissedEnforce = false;
      shownUnregistered = true;
      setPromptNick('');
      var seconds = parseEnforceSeconds(p.text);
      var now = Date.now();
      var base = typeof ts === 'number' && ts > 0 ? ts : now;
      var remaining = seconds ? Math.max(0, seconds - Math.floor((now - base) / 1000)) : 0;
      if (seconds && remaining <= 0 && (now - base) > (seconds + 8) * 1000) return;
      var prev = ui.enforce;
      var deadline = remaining > 0 ? now + remaining * 1000 : (seconds ? now : (prev && prev.deadline) || 0);
      if (prev && prev.pending && !seconds) deadline = prev.deadline;
      setEnforce({
        nick: p.nick || orbit.state.nick() || '',
        deadline: deadline,
        error: prev && prev.pending ? prev.error : '',
        pending: prev ? prev.pending : false,
        success: false,
      });
      dismissOrbitNickServ();
    }

    function onForced(p, fromHistory) {
      if (fromHistory && ui.forced) return;
      shownUnregistered = true;
      setPromptNick('');
      clearIdentifyTimer();
      clearSuccessTimer();
      setEnforce(null);
      markGuest();
      setForced({ nick: parseForcedNick(p.text) || p.nick || orbit.state.nick() || '' });
      dismissOrbitNickServ();
    }

    function dismissForced() {
      markGuest();
      setForced(null);
    }

    function dismissEnforce() {
      dismissedEnforce = true;
      clearIdentifyTimer();
      clearSuccessTimer();
      markGuest();
      setEnforce(null);
    }

    function sendIdentify(password) {
      var pw = String(password || '');
      if (!pw || !ui.enforce || ui.enforce.pending || ui.enforce.success) return;
      var cur = ui.enforce;
      setEnforce({
        nick: cur.nick,
        deadline: cur.deadline,
        error: '',
        pending: true,
        success: false,
      });
      clearIdentifyTimer();
      identifyTimer = setTimeout(function () {
        identifyTimer = 0;
        if (!ui.enforce || !ui.enforce.pending) return;
        setEnforce({
          nick: ui.enforce.nick,
          deadline: ui.enforce.deadline,
          error: orbit.i18n.pick({
            fr: 'Pas de réponse de NickServ. Réessaie.',
            en: 'No reply from NickServ. Try again.',
          }),
          pending: false,
          success: false,
        });
      }, IDENTIFY_TIMEOUT_MS);
      try {
        orbit.irc.msg('NickServ', 'IDENTIFY ' + pw);
      } catch (e) {
        clearIdentifyTimer();
        setEnforce({
          nick: cur.nick,
          deadline: cur.deadline,
          error: orbit.i18n.pick({
            fr: 'Impossible d’envoyer l’identification.',
            en: 'Could not send identification.',
          }),
          pending: false,
          success: false,
        });
      }
    }

    function applyKind(kind, text, ts, fromHistory) {
      var p = payload(kind, text);
      orbit.emit('anope:nickserv', p);
      if (kind !== 'other') orbit.emit('anope:' + kind, p);
      if (kind === 'unregistered') onUnregistered(p);
      else if (kind === 'identified' || kind === 'registered') onIdentified();
      else if (kind === 'denied') onDenied();
      else if (kind === 'enforce') onEnforce(p, ts, fromHistory);
      else if (kind === 'forced') onForced(p, fromHistory);
    }

    function flush() {
      coalesceTimer = 0;
      if (!pending.length) return;
      var text = pending.join('\n');
      pending = [];
      applyKind(classify(text), text, Date.now(), false);
    }

    function onRaw(msg) {
      if (!msg) return;
      var cmd = String(msg.command || '').toUpperCase();
      if (cmd === '900') {
        onIdentified();
        return;
      }
      if (cmd === 'ACCOUNT') {
        var acct = msg.params && msg.params[0];
        if (acct && acct !== '*' && foldNick(msg.nick) === foldNick(orbit.state.nick())) {
          onIdentified();
        }
        return;
      }
      if (cmd === '330') {
        var who = msg.params && msg.params[1];
        var whoAcct = msg.params && msg.params[2];
        if (whoAcct && foldNick(who) === foldNick(orbit.state.nick())) onIdentified();
        return;
      }
      if (cmd !== 'NOTICE') return;
      if (!/^nickserv$/i.test(String(msg.nick || '').trim())) return;
      var text = stripIrc((msg.params && msg.params[1]) || '');
      if (!text.trim()) return;
      pending.push(text);
      if (coalesceTimer) clearTimeout(coalesceTimer);
      coalesceTimer = setTimeout(flush, COALESCE_MS);
    }

    function nickServNotices() {
      var st = orbit.state.get();
      var out = [];
      var buffers = (st && st.buffers) || {};
      Object.keys(buffers).forEach(function (k) {
        var msgs = (buffers[k] && buffers[k].messages) || [];
        for (var i = 0; i < msgs.length; i++) {
          var m = msgs[i];
          if (!m || m.self) continue;
          if (!/^nickserv$/i.test(String(m.from || '').trim())) continue;
          if (m.kind && m.kind !== 'notice') continue;
          var t = stripIrc(m.text || '');
          if (t.trim()) out.push({ text: t, ts: m.ts || 0 });
        }
      });
      return out;
    }

    function scanHistory() {
      if (orbit.state.account() && !ui.enforce && !ui.forced) return;
      var notices = nickServNotices();
      if (!notices.length) return;
      var kind = 'other';
      var chosen = '';
      var ts = Date.now();
      for (var i = notices.length - 1; i >= 0; i--) {
        var k = classify(notices[i].text);
        if (k !== 'other') {
          kind = k;
          chosen = notices[i].text;
          ts = notices[i].ts || ts;
          break;
        }
      }
      if (kind === 'unregistered' && (shownUnregistered || ui.nick || ui.enforce || ui.forced)) return;
      if (kind === 'enforce' && ui.enforce) return;
      if (kind === 'forced' && ui.forced) return;
      if (kind !== 'other') applyKind(kind, chosen, ts, true);
    }

    function resetSession() {
      pending = [];
      if (coalesceTimer) { clearTimeout(coalesceTimer); coalesceTimer = 0; }
      clearIdentifyTimer();
      clearSuccessTimer();
      shownUnregistered = false;
      dismissedEnforce = false;
      setGuest(false);
      setPromptNick('');
      setEnforce(null);
      setForced(null);
      setRegister(false);
    }

    orbit.on('raw', onRaw);
    orbit.on('connected', function () { setTimeout(scanHistory, 50); });
    orbit.on('status', function (s) {
      if (s === 'registered') {
        setTimeout(scanHistory, 50);
        return;
      }
      resetSession();
    });
    setTimeout(scanHistory, 0);
    setTimeout(scanHistory, 1200);

    function injectStyles() {
      var el = document.getElementById(STYLE_ID);
      if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ID;
        document.head.appendChild(el);
      }
      el.textContent = [
        '.anope-id{z-index:170;width:min(420px,calc(100vw - 1.5rem))}',
        '.anope-id__time{margin:.7rem 0 0;font-size:1.55rem;font-weight:800;letter-spacing:.02em;',
        'font-variant-numeric:tabular-nums;color:var(--accent);line-height:1}',
        '.anope-id__time.is-late{color:var(--danger,#dc2626)}',
        '.anope-id__form{display:flex;flex-direction:column;gap:.45rem;width:100%;margin-top:.95rem;text-align:left}',
        '.anope-id__label{font-size:.78rem;font-weight:700;color:var(--muted)}',
        '.anope-id__input{width:100%;box-sizing:border-box;min-height:42px;padding:.55rem .75rem;border-radius:11px;',
        'border:1px solid var(--border);background:var(--bg-soft);color:var(--ink);font:inherit}',
        '.anope-id__input:focus{outline:2px solid color-mix(in srgb,var(--accent) 55%,transparent);outline-offset:1px}',
        '.anope-id__input:disabled{opacity:.65}',
        '.anope-id__err{margin:.15rem 0 0;font-size:.84rem;font-weight:650;color:var(--danger,#dc2626);text-align:center}',
        '.anope-id__ok{margin:.35rem 0 0;font-size:.92rem;font-weight:750;color:var(--accent);text-align:center}',
        '.anope-id .guestprompt__primary:disabled{opacity:.65;cursor:wait}',
        '.guestprompt__nick{white-space:nowrap}',
        '.anope-guest-badge{flex:none;display:inline-flex;align-items:center;justify-content:center;',
        'width:1.45rem;height:1.45rem;margin-left:.05rem;padding:0;border:0;border-radius:999px;',
        'background:transparent;cursor:pointer;font-size:.95rem;line-height:1;',
        'animation:anope-guest-twinkle 1.55s ease-in-out infinite}',
        '.anope-guest-badge:hover{background:color-mix(in srgb,var(--accent) 12%,transparent)}',
        '.anope-guest-fly{position:fixed;z-index:200;pointer-events:none;font-size:1.55rem;line-height:1;',
        'transform:translate(-50%,-50%);transition:left .55s cubic-bezier(.2,.7,.15,1),',
        'top .55s cubic-bezier(.2,.7,.15,1),transform .55s cubic-bezier(.2,.7,.15,1),opacity .55s ease}',
        '@keyframes anope-guest-twinkle{0%,100%{opacity:1;filter:drop-shadow(0 0 0 transparent);transform:scale(1)}',
        '50%{opacity:.45;filter:drop-shadow(0 0 7px rgba(245,158,11,.9));transform:scale(1.18)}}',
        '@media (prefers-reduced-motion:reduce){.anope-guest-badge{animation:none}.anope-guest-fly{display:none}}',
        '.anope-reg{position:fixed;inset:0;z-index:180;display:flex;align-items:flex-end;justify-content:center;',
        'padding:.6rem;background:rgba(15,23,42,.45)}',
        '.anope-reg__box{width:min(460px,100%);height:min(92vh,820px);display:flex;flex-direction:column;',
        'background:var(--bg,#fff);color:var(--ink,#172033);border-radius:18px;overflow:hidden;',
        'box-shadow:0 18px 50px rgba(15,23,42,.28)}',
        '.anope-reg__bar{display:flex;align-items:center;justify-content:space-between;gap:.6rem;',
        'padding:.55rem .7rem .55rem .95rem;border-bottom:1px solid var(--border,#e6eaf2);font-weight:750}',
        '.anope-reg__x{border:0;background:transparent;color:inherit;font:inherit;font-size:1.35rem;',
        'line-height:1;cursor:pointer;padding:.15rem .4rem;border-radius:8px}',
        '.anope-reg iframe{flex:1;width:100%;border:0;background:var(--bg,#fff)}',
        '.anope-id__swap{margin-top:.35rem;width:100%}',
      ].join('');
    }
    injectStyles();

    var THEME_VARS = ['--bg', '--bg-soft', '--bg-soft-2', '--ink', '--muted', '--accent', '--accent-d', '--accent-soft', '--border', '--border-2'];

    function registerPage(nick) {
      var cfg = orbit.config() || {};
      var base = (cfg.branding && cfg.branding.registerUrl) || 'https://ieg.entrenous.chat/compte/creer/';
      var url;
      try { url = new URL(base, window.location.href); }
      catch (e) { return base; }
      url.searchParams.set('embed', '1');
      var name = String(nick || '').trim();
      if (name && !/^enuser\|/i.test(name) && !/^guest/i.test(name)) url.searchParams.set('username', name);
      return url.toString();
    }

    function themePayload() {
      var cs = getComputedStyle(document.documentElement);
      var vars = {};
      THEME_VARS.forEach(function (name) {
        var value = cs.getPropertyValue(name).trim();
        if (value) vars[name] = value;
      });
      return { type: 'entrenous-theme', vars: vars };
    }

    function postTheme(win, origin) {
      if (!win || !origin) return;
      try { win.postMessage(themePayload(), origin); } catch (e) { /* ignore */ }
    }

    var regCred = { user: '', pass: '' };
    function sameAccount(a, b) {
      return String(a || '').toLowerCase() === String(b || '').toLowerCase();
    }
    function identifyFreshAccount(username) {
      var user = String(username || '').trim().slice(0, 30);
      var pass = String(regCred.pass || '').replace(/[\r\n\0]/g, '');
      regCred.pass = '';
      if (!user || !pass || !sameAccount(regCred.user, user)) return;
      if (window.__orbitIdentifiedFor === user.toLowerCase()) return;
      var st = orbit.state.get();
      if (!st || st.status !== 'registered') return;
      window.__orbitIdentifiedFor = user.toLowerCase();
      try { orbit.irc.send('PRIVMSG NickServ :IDENTIFY ' + user + ' ' + pass); } catch (e) { /* ignore */ }
    }

    window.addEventListener('message', function (ev) {
      var data = ev.data || {};
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'entrenous-theme-request') {
        postTheme(ev.source, ev.origin);
        return;
      }
      var allowed = 'https://ieg.entrenous.chat';
      try { allowed = new URL(registerPage('')).origin; } catch (e) { /* keep default */ }
      if (ev.origin !== allowed) return;
      if (data.type === 'entrenous-register-cred') {
        regCred.user = String(data.username || '').trim().slice(0, 30);
        regCred.pass = String(data.password || '');
        return;
      }
      if (data.type !== 'entrenous-register') return;
      var status = String(data.status || '');
      var username = String(data.username || '').trim().slice(0, 30);
      if (status === 'already') {
        if (username) {
          try { sessionStorage.setItem('entrenous-site-account', username); } catch (e) { /* ignore */ }
          try { window.dispatchEvent(new Event('entrenous-site-account')); } catch (e) { /* ignore */ }
        }
        return;
      }
      if (status === 'email' || status === 'created') {
        var fresh = !!regCred.pass && sameAccount(regCred.user, username);
        if (data.identify !== false && fresh) identifyFreshAccount(username);
        else regCred.pass = '';
        if (fresh && username) {
          try { sessionStorage.setItem('entrenous-confirm-email', username); } catch (e) { /* ignore */ }
          try { window.dispatchEvent(new Event('entrenous-confirm-email')); } catch (e) { /* ignore */ }
        }
        return;
      }
      if (status === 'parent' || status === 'site') return;
      setRegister(false);
      markDismissed();
      setForced(null);
    });

    function GuestPrompt() {
      var s = useSyncExternalStore(subscribeUi, uiSnap, uiSnap);
      var nick = s.nick;
      var moreState = useState(false);
      var more = moreState[0];
      var setMore = moreState[1];
      var boxRef = useRef(null);
      useEffect(function () {
        if (!nick) setMore(false);
      }, [nick]);
      if (!nick || s.enforce || s.forced || s.register) return null;
      var net = networkName();
      var title = orbit.i18n.pick({ fr: 'Pseudo non enregistré', en: 'Nickname not registered' });
      var bodyLead = orbit.i18n.pick({
        fr: 'Tu es connecté en invité avec le pseudo ',
        en: 'You\'re connected as a guest with the nick ',
      });
      var bodyTail = orbit.i18n.pick({
        fr: '. Enregistre-le via ton profil EntreNous pour le protéger et retrouver tes préférences.',
        en: '. Register it via your EntreNous profile to protect it and keep your preferences.',
      });
      var extraFree = orbit.i18n.pick({
        fr: 'L’accès au tchat sur ' + net + ' reste gratuit, même sans enregistrement. Tu peux discuter tout de suite en invité.',
        en: 'Chat on ' + net + ' stays free even without registering. You can talk as a guest right away.',
      });
      var extraWhy = orbit.i18n.pick({ fr: 'Pourquoi s’enregistrer ?', en: 'Why register?' });
      var extraItems = [
        orbit.i18n.pick({
          fr: 'Ton pseudo est protégé : personne d’autre ne pourra l’utiliser.',
          en: 'Your nick is protected: nobody else can take it.',
        }),
        orbit.i18n.pick({
          fr: 'Tes préférences (thème, salons, etc.) te suivent d’une session à l’autre.',
          en: 'Your preferences (theme, rooms, and so on) follow you from session to session.',
        }),
        orbit.i18n.pick({
          fr: 'Tu pourras t’identifier plus tard, sur n’importe quel appareil.',
          en: 'You can identify later, from any device.',
        }),
      ];
      var create = orbit.i18n.pick({ fr: 'Créer mon profil', en: 'Create my profile' });
      var login = orbit.i18n.pick({ fr: 'J’ai déjà un compte', en: 'I already have an account' });
      var later = orbit.i18n.pick({ fr: 'Plus tard', en: 'Later' });
      var seeMore = orbit.i18n.pick({ fr: more ? 'Voir moins' : 'Voir plus', en: more ? 'See less' : 'See more' });
      var close = orbit.i18n.t('modals.closeButton');
      var dismissLater = function () {
        var ic = boxRef.current && boxRef.current.querySelector
          ? boxRef.current.querySelector('.guestprompt__ic')
          : boxRef.current;
        flyToBadge(ic || boxRef.current);
        markDismissed();
      };
      var openSettings = function () {
        markDismissed();
        var st = orbit.state.get();
        if (st && typeof st.openSettings === 'function') st.openSettings('compte');
        else if (st && typeof st.setModal === 'function') st.setModal('settings');
      };
      var openCreate = function () {
        markDismissed();
        try { sessionStorage.setItem('entrenous-account-tab', 'register'); } catch (e) { /* ignore */ }
        try { window.dispatchEvent(new Event('entrenous-account-tab')); } catch (e) { /* ignore */ }
        var st = orbit.state.get();
        if (st && typeof st.openSettings === 'function') st.openSettings('compte');
        else if (st && typeof st.setModal === 'function') st.setModal('settings');
      };
      var kids = [
        h('button', { type: 'button', className: 'guestprompt__x', onClick: dismissLater, 'aria-label': close }, '×'),
        h('div', { className: 'guestprompt__ic', 'aria-hidden': true }, '🔐'),
        h('h2', { id: 'guestprompt-title', className: 'guestprompt__title' }, title),
        h('p', { id: 'guestprompt-desc', className: 'guestprompt__txt' }, bodyLead, quotedNick(nick), bodyTail),
        h('button', {
          type: 'button',
          className: 'guestprompt__more',
          'aria-expanded': more ? 'true' : 'false',
          onClick: function () { setMore(function (v) { return !v; }); },
        }, seeMore),
      ];
      if (more) {
        kids.push(h('div', { className: 'guestprompt__extra' },
          h('p', null, extraFree),
          h('h3', null, extraWhy),
          h('ul', null, extraItems.map(function (item, i) {
            return h('li', { key: i }, item);
          }))
        ));
      }
      kids.push(
        h('div', { className: 'guestprompt__actions' },
          h('button', {
            type: 'button',
            className: 'guestprompt__primary',
            onClick: openCreate,
          }, create),
          h('button', { type: 'button', className: 'guestprompt__secondary', onClick: openSettings }, login)
        ),
        h('button', { type: 'button', className: 'guestprompt__later', onClick: dismissLater }, later)
      );
      return h('div', {
        ref: boxRef,
        className: 'guestprompt',
        role: 'dialog',
        'aria-labelledby': 'guestprompt-title',
        'aria-describedby': 'guestprompt-desc',
      }, kids);
    }

    function GuestBadge() {
      var s = useSyncExternalStore(subscribeUi, uiSnap, uiSnap);
      if (!s.guest || orbit.state.account()) return null;
      var title = orbit.i18n.pick({
        fr: 'Connecté en invité — clique pour en savoir plus',
        en: 'Connected as a guest — click to learn more',
      });
      var reopen = function (ev) {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        if (ev && ev.preventDefault) ev.preventDefault();
        if (s.nick || s.enforce || s.forced) return;
        setPromptNick(orbit.state.nick() || '…');
      };
      return h('button', {
        type: 'button',
        className: 'anope-guest-badge',
        title: title,
        'aria-label': title,
        onClick: reopen,
      }, '🔐');
    }

    function formatRemain(sec) {
      if (sec < 0) sec = 0;
      var m = Math.floor(sec / 60);
      var s = sec % 60;
      if (m <= 0) return s + ' s';
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function IdentifyPrompt() {
      var s = useSyncExternalStore(subscribeUi, uiSnap, uiSnap);
      var en = s.enforce;
      var pwState = useState('');
      var password = pwState[0];
      var setPassword = pwState[1];
      var tickState = useState(0);
      var setTick = tickState[1];
      var inputRef = useRef(null);
      var swapState = useState(false);
      var swap = swapState[0];
      var setSwap = swapState[1];
      var nextState = useState('');
      var nextNick = nextState[0];
      var setNextNick = nextState[1];
      var nickErrState = useState('');
      var nickErr = nickErrState[0];
      var setNickErr = nickErrState[1];

      useEffect(function () {
        if (!en || en.success) return undefined;
        var id = setInterval(function () { setTick(function (n) { return n + 1; }); }, 250);
        return function () { clearInterval(id); };
      }, [en && en.deadline, en && en.success]);

      useEffect(function () {
        if (!en || en.success) return;
        var el = inputRef.current;
        if (el && typeof el.focus === 'function') el.focus();
      }, [en && en.nick]);

      useEffect(function () {
        if (!en) setPassword('');
      }, [!en]);

      if (!en || s.forced || s.register) return null;
      var nick = en.nick || orbit.state.nick() || '';
      var remain = en.deadline ? Math.max(0, Math.ceil((en.deadline - Date.now()) / 1000)) : 0;
      var late = !!(en.deadline && remain <= 10);
      var title = orbit.i18n.pick({ fr: 'Identifie ton compte', en: 'Identify your account' });
      var bodyLead = orbit.i18n.pick({ fr: 'Le pseudo ', en: 'The nick ' });
      var bodyTail = en.deadline
        ? orbit.i18n.pick({
          fr: ' est protégé. Identifie-toi avant que NickServ ne le change.',
          en: ' is protected. Identify before NickServ changes it.',
        })
        : orbit.i18n.pick({
          fr: ' est enregistré. Saisis le mot de passe de ton compte Anope.',
          en: ' is registered. Enter your Anope account password.',
        });
      var timeHint = orbit.i18n.pick({
        fr: remain <= 0 ? 'Le délai indiqué est écoulé — identifie-toi tout de suite.' : 'Temps restant',
        en: remain <= 0 ? 'The given delay has elapsed — identify now.' : 'Time remaining',
      });
      var pwdLabel = orbit.i18n.pick({ fr: 'Mot de passe du compte', en: 'Account password' });
      var submitLbl = en.pending
        ? orbit.i18n.pick({ fr: 'Vérification…', en: 'Checking…' })
        : orbit.i18n.pick({ fr: 'Valider', en: 'Sign in' });
      var noPwd = orbit.i18n.pick({ fr: 'Je n’ai pas le mot de passe', en: 'I don’t have the password' });
      var swapLabel = orbit.i18n.pick({ fr: 'Nouveau pseudo', en: 'New nickname' });
      var swapHint = orbit.i18n.pick({
        fr: 'Choisis un autre pseudo pour continuer sans ce compte.',
        en: 'Pick another nick to continue without this account.',
      });
      var swapBtn = orbit.i18n.pick({ fr: 'Changer de pseudo', en: 'Change nickname' });
      var later = orbit.i18n.pick({ fr: 'Plus tard', en: 'Later' });
      var close = orbit.i18n.t('modals.closeButton');
      var okTxt = orbit.i18n.pick({ fr: 'Compte identifié.', en: 'Account identified.' });
      var onSubmit = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        sendIdentify(password);
      };
      var onSwap = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        var chosen = String(nextNick || '').trim();
        if (!/^[A-Za-z][\w^`\-\[\]]{1,29}$/.test(chosen)) {
          setNickErr(orbit.i18n.pick({ fr: 'Ce pseudo n’est pas valide.', en: 'This nick is not valid.' }));
          return;
        }
        if (foldNick(chosen) === foldNick(nick)) {
          setNickErr(orbit.i18n.pick({ fr: 'Choisis un pseudo différent.', en: 'Choose a different nick.' }));
          return;
        }
        try { orbit.irc.send('NICK ' + chosen); }
        catch (e) {
          setNickErr(orbit.i18n.pick({ fr: 'Impossible de changer de pseudo.', en: 'Could not change nick.' }));
          return;
        }
        dismissEnforce();
      };
      var kids = [
        h('button', { type: 'button', className: 'guestprompt__x', onClick: dismissEnforce, 'aria-label': close }, '×'),
        h('div', { className: 'guestprompt__ic', 'aria-hidden': true }, '🔑'),
        h('h2', { id: 'anope-id-title', className: 'guestprompt__title' }, title),
        h('p', { id: 'anope-id-desc', className: 'guestprompt__txt' }, bodyLead, quotedNick(nick), bodyTail),
      ];
      if (en.deadline) {
        kids.push(h('div', {
          className: 'anope-id__time' + (late ? ' is-late' : ''),
          'aria-live': 'polite',
        }, remain > 0 ? formatRemain(remain) : '0 s'));
        kids.push(h('p', { className: 'guestprompt__txt' }, timeHint));
      }
      if (en.success) {
        kids.push(h('p', { className: 'anope-id__ok', role: 'status' }, okTxt));
      } else {
        kids.push(h('form', { className: 'anope-id__form', onSubmit: onSubmit },
          h('label', { className: 'anope-id__label', htmlFor: 'anope-id-pw' }, pwdLabel),
          h('input', {
            id: 'anope-id-pw',
            ref: inputRef,
            type: 'password',
            className: 'anope-id__input',
            autoComplete: 'current-password',
            value: password,
            disabled: !!en.pending,
            onChange: function (e) { setPassword(e.target.value); },
          }),
          en.error ? h('p', { className: 'anope-id__err', role: 'alert' }, en.error) : null,
          h('div', { className: 'guestprompt__actions' },
            h('button', {
              type: 'submit',
              className: 'guestprompt__primary',
              disabled: !!en.pending || !String(password).length,
            }, submitLbl)
          )
        ));
        kids.push(h('button', {
          type: 'button',
          className: 'guestprompt__secondary anope-id__swap',
          onClick: function () { setSwap(function (v) { return !v; }); setNickErr(''); },
        }, noPwd));
        if (swap) {
          kids.push(h('form', { className: 'anope-id__form', onSubmit: onSwap },
            h('p', { className: 'guestprompt__txt' }, swapHint),
            h('label', { className: 'anope-id__label', htmlFor: 'anope-id-nick' }, swapLabel),
            h('input', {
              id: 'anope-id-nick',
              type: 'text',
              className: 'anope-id__input',
              autoComplete: 'username',
              maxLength: 30,
              value: nextNick,
              onChange: function (e) { setNextNick(e.target.value); setNickErr(''); },
            }),
            nickErr ? h('p', { className: 'anope-id__err', role: 'alert' }, nickErr) : null,
            h('div', { className: 'guestprompt__actions' },
              h('button', { type: 'submit', className: 'guestprompt__primary' }, swapBtn)
            )
          ));
        }
        kids.push(h('button', { type: 'button', className: 'guestprompt__later', onClick: dismissEnforce }, later));
      }
      return h('div', {
        className: 'guestprompt anope-id',
        role: 'dialog',
        'aria-labelledby': 'anope-id-title',
        'aria-describedby': 'anope-id-desc',
      }, kids);
    }

    function ForcedPrompt() {
      var s = useSyncExternalStore(subscribeUi, uiSnap, uiSnap);
      var forced = s.forced;
      if (!forced || s.register) return null;
      var nick = forced.nick || orbit.state.nick() || '';
      var title = orbit.i18n.pick({ fr: 'Pseudo modifié', en: 'Nickname changed' });
      var bodyLead = orbit.i18n.pick({
        fr: 'Ton pseudo a été changé en ',
        en: 'Your nick was changed to ',
      });
      var bodyTail = orbit.i18n.pick({
        fr: ' parce que tu ne t’es pas identifié sur le compte. Tu peux créer un compte EntreNous ici pour protéger ton pseudo.',
        en: ' because you did not identify to the account. You can create an EntreNous account here to protect your nick.',
      });
      var create = orbit.i18n.pick({ fr: 'Créer un compte', en: 'Create an account' });
      var login = orbit.i18n.pick({ fr: 'J’ai déjà un compte', en: 'I already have an account' });
      var later = orbit.i18n.pick({ fr: 'Plus tard', en: 'Later' });
      var close = orbit.i18n.t('modals.closeButton');
      var openSettings = function () {
        dismissForced();
        var st = orbit.state.get();
        if (st && typeof st.openSettings === 'function') st.openSettings('compte');
        else if (st && typeof st.setModal === 'function') st.setModal('settings');
      };
      return h('div', { className: 'guestprompt', role: 'dialog', 'aria-labelledby': 'anope-forced-title', 'aria-describedby': 'anope-forced-desc' },
        h('button', { type: 'button', className: 'guestprompt__x', onClick: dismissForced, 'aria-label': close }, '×'),
        h('div', { className: 'guestprompt__ic', 'aria-hidden': true }, '⚠️'),
        h('h2', { id: 'anope-forced-title', className: 'guestprompt__title' }, title),
        h('p', { id: 'anope-forced-desc', className: 'guestprompt__txt' }, bodyLead, quotedNick(nick), bodyTail),
        h('div', { className: 'guestprompt__actions' },
          h('button', {
            type: 'button',
            className: 'guestprompt__primary',
            onClick: function (ev) {
              if (ev && ev.preventDefault) ev.preventDefault();
              setRegister(true, nick);
            },
          }, create),
          h('button', { type: 'button', className: 'guestprompt__secondary', onClick: openSettings }, login)
        ),
        h('button', { type: 'button', className: 'guestprompt__later', onClick: dismissForced }, later)
      );
    }

    function splashGone() {
      return !document.querySelector('.splash');
    }

    function usePageReady() {
      var st = useState(splashGone);
      var ready = st[0];
      var setReady = st[1];
      useEffect(function () {
        if (ready) return undefined;
        function go() { setReady(true); }
        function check() {
          if (splashGone()) { go(); return true; }
          return false;
        }
        if (check()) return undefined;
        var off = orbit.on('boot:ready', go);
        var obs = new MutationObserver(check);
        obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        var iv = setInterval(check, 150);
        return function () {
          if (typeof off === 'function') off();
          obs.disconnect();
          clearInterval(iv);
        };
      }, [ready]);
      return ready;
    }

    function RegisterFrame() {
      var s = useSyncExternalStore(subscribeUi, uiSnap, uiSnap);
      var frameRef = useRef(null);
      if (!s.register) return null;
      var src = registerPage(s.registerNick);
      var title = orbit.i18n.pick({ fr: 'Créer un compte', en: 'Create an account' });
      var close = orbit.i18n.t('modals.closeButton');
      var onLoad = function () {
        var frame = frameRef.current;
        if (!frame || !frame.contentWindow) return;
        var origin = 'https://ieg.entrenous.chat';
        try { origin = new URL(src).origin; } catch (e) { /* keep default */ }
        postTheme(frame.contentWindow, origin);
      };
      return h('div', { className: 'anope-reg', role: 'presentation' },
        h('div', {
          className: 'anope-reg__box',
          role: 'dialog',
          'aria-label': title,
        },
          h('div', { className: 'anope-reg__bar' },
            h('span', null, title),
            h('button', {
              type: 'button',
              className: 'anope-reg__x',
              onClick: function () { setRegister(false); },
              'aria-label': close,
            }, '×')
          ),
          h('iframe', { ref: frameRef, src: src, title: title, onLoad: onLoad })
        )
      );
    }

    function Overlays() {
      var ready = usePageReady();
      if (!ready) return null;
      return h(React.Fragment, null, h(GuestPrompt), h(IdentifyPrompt), h(ForcedPrompt), h(RegisterFrame));
    }

    orbit.addUi('overlay', function () {
      return h(Overlays);
    });
    orbit.addUi('user_badge', function () {
      return h(GuestBadge);
    });
    log('anope notices → anope:unregistered | identified | registered | ghost | denied | enforce | forced');
  });
})();
