/*!
 * orbit-bornes — table 1000 Bornes visuelle pour le bot Limnoria MilleBornes
 * TAGMSG IRCv3 : +kb=v1 +ev=<event>
 * Commandes : @+kb=v1;+ev=cmd;+name=<cmd> TAGMSG #1000Bornes.chat
 */
(function () {
  'use strict';

  var BORNES_VER = 42;
  var KB = '+kb';
  var EV = '+ev';
  var VIEW_FULL = 'full';
  var VIEW_SPLIT = 'split';
  var VIEW_CHAT = 'chat';
  var STORAGE_VIEW = 'obnViewMode';
  var STORAGE_CARD = 'obnCardSize';
  var STORAGE_HINTS = 'obnHints';
  var STORAGE_RULES = 'obnRules';
  var HAZARDS = {
    RedLight: 1,
    MaxSpeed: 1,
    Accident: 1,
    Flat: 1,
    OutGas: 1
  };
  var HAZARD_BOTTE = {
    RedLight: 'Priority',
    MaxSpeed: 'Priority',
    Accident: 'AceDriver',
    Flat: 'Puncture-Proof',
    OutGas: 'Tank'
  };
  var DISTANCES = { '25': 1, '50': 1, '75': 1, '100': 1, '200': 1 };
  var TO_GREEN = { RedLight: 1, Repairing: 1, SpareWheel: 1, Gas: 1 };
  var CARDS = {
    '200': { name: '200 km', short: '200', kind: 'km' },
    '100': { name: '100 km', short: '100', kind: 'km' },
    '75': { name: '75 km', short: '75', kind: 'km' },
    '50': { name: '50 km', short: '50', kind: 'km' },
    '25': { name: '25 km', short: '25', kind: 'km' },
    GreenLight: { name: 'Feu vert', short: 'Feu vert', kind: 'go' },
    RedLight: { name: 'Feu rouge', short: 'Feu rouge', kind: 'stop' },
    MaxSpeed: { name: 'Limite 50', short: 'Limite', kind: 'stop' },
    EndMaxSpeed: { name: 'Fin de limite', short: 'Fin limite', kind: 'go' },
    Accident: { name: 'Accident', short: 'Accident', kind: 'stop' },
    Repairing: { name: 'Réparation', short: 'Répare', kind: 'go' },
    Flat: { name: 'Crevaison', short: 'Crevé', kind: 'stop' },
    SpareWheel: { name: 'Roue de secours', short: 'Roue', kind: 'go' },
    OutGas: { name: 'Panne d’essence', short: 'Panne', kind: 'stop' },
    Gas: { name: 'Essence', short: 'Essence', kind: 'go' },
    Priority: { name: 'Prioritaire', short: 'Prioritaire', kind: 'botte' },
    AceDriver: { name: 'As du volant', short: 'As', kind: 'botte' },
    'Puncture-Proof': { name: 'Increvable', short: 'Increvable', kind: 'botte' },
    Tank: { name: 'Citerne', short: 'Citerne', kind: 'botte' }
  };
  var STATUS = {
    RedLight: 'Feu rouge',
    GreenLight: 'Feu vert',
    Accident: 'Accident',
    Repairing: 'Réparation',
    Flat: 'Crevé',
    SpareWheel: 'Roue de secours',
    OutGas: 'Panne d’essence',
    Gas: 'Essence'
  };

  function boot(retry) {
    if (typeof Orbit === 'undefined' || !Orbit.plugin) {
      if (retry < 80) setTimeout(function () { boot(retry + 1); }, 50);
      else console.error('[orbit-bornes] Orbit API unavailable after retries');
      return;
    }
    if (window.__ORBIT_BORNES__ === BORNES_VER) return;
    window.__ORBIT_BORNES__ = BORNES_VER;

    var pluginOrbit = null;
    var store = { byChannel: {}, hands: {}, rev: 0, listeners: [] };
    var botPresenceAt = Object.create(null);
    var syncAt = Object.create(null);
    var syncWait = Object.create(null);
    var pendingCmd = Object.create(null);
    var pendingShowTimers = Object.create(null);
    var pendingRetryTimers = Object.create(null);
    var pendingGiveUpTimers = Object.create(null);
    var viewMode = VIEW_FULL;
    var chatUnread = 0;
    var chatBadgeArmed = false;
    var modalKind = '';
    var headMenuOpen = false;
    var feedbackPending = null;
    var filehostWait = null;
    var selectedCard = '';
    var selectedIndex = -1;
    var pickTarget = false;
    var throwMode = false;
    var urgeThrow = false;
    var dragCard = null;
    var suppressClick = false;
    var suppressClickTimer = 0;
    var panelPointer = false;
    var panelRenderPending = false;
    var moveFx = null;
    var fxQueue = [];
    var heldDraw = '';
    var heldHit = null;
    var heldPlace = null;
    var arenaPad = { top: 0, left: 0, right: 0 };

    function clearChoice() {
      selectedCard = '';
      selectedIndex = -1;
      pickTarget = false;
      throwMode = false;
      urgeThrow = false;
    }

    function subscribe(fn) {
      store.listeners.push(fn);
      return function () {
        store.listeners = store.listeners.filter(function (l) { return l !== fn; });
      };
    }

    function emit() {
      store.rev++;
      store.listeners.forEach(function (l) { l(); });
    }

    function pick(table) {
      if (pluginOrbit && pluginOrbit.i18n && pluginOrbit.i18n.pick) {
        return pluginOrbit.i18n.pick(table);
      }
      var lang = (document.documentElement.lang || 'fr').slice(0, 2);
      return table[lang] || table.fr || table.en || '';
    }

    function normChan(name) {
      var s = String(name || '').trim().toLowerCase();
      if (s && s.charAt(0) !== '#' && s.charAt(0) !== '&') s = '#' + s;
      return s;
    }

    function isChannelName(name) {
      var c = String(name || '').charAt(0);
      return c === '#' || c === '&';
    }

    function cfg(orbit) {
      var c = (orbit.config().bornes) || {};
      var channels = c.channels;
      if (!Array.isArray(channels) || !channels.length) channels = ['#1000Bornes.chat'];
      return {
        channels: channels.map(normChan),
        channelsAll: channels.some(function (ch) { return ch === '*'; }),
        showWhenIdle: c.showWhenIdle !== false,
        defaultCollapsed: !!c.defaultCollapsed,
        botNicks: Array.isArray(c.botNicks) && c.botNicks.length
          ? c.botNicks.map(function (n) { return String(n || '').toLowerCase(); })
          : ['borne01']
      };
    }

    function resolveChannelName(orbit, keyOrName) {
      if (!keyOrName) return '';
      var st = orbit.state.get();
      if (st && st.buffers && st.buffers[keyOrName] && st.buffers[keyOrName].name) {
        return st.buffers[keyOrName].name;
      }
      return keyOrName;
    }

    function isBornesChannel(orbit, channelKey) {
      if (!channelKey) return false;
      var name = String(resolveChannelName(orbit, channelKey) || '').trim();
      if (!isChannelName(name)) return false;
      var n = normChan(name);
      if (/1000bornes/i.test(n)) return true;
      var c = cfg(orbit);
      if (c.channelsAll) return true;
      return c.channels.indexOf(n) >= 0;
    }

    function memberNickKey(key, member) {
      var n = (member && (member.nick || member.name)) || key;
      return String(n || '').toLowerCase().replace(/^[@+%~&]/, '');
    }

    function findChannelBuffer(orbit, bufferKey) {
      var st = (orbit && orbit.state && orbit.state.get && orbit.state.get()) || {};
      var buffers = st.buffers || {};
      if (bufferKey && buffers[bufferKey]) return { st: st, buf: buffers[bufferKey] };
      var want = normChan(resolveChannelName(orbit, bufferKey) || bufferKey);
      var keys = Object.keys(buffers);
      for (var i = 0; i < keys.length; i++) {
        var buf = buffers[keys[i]] || {};
        var name = buf.name || keys[i];
        if (isChannelName(name) && normChan(name) === want) return { st: st, buf: buf };
      }
      return { st: st, buf: null };
    }

    function channelMemberNicks(buf) {
      var members = (buf && buf.members) || {};
      if (Array.isArray(members)) {
        return members.map(function (m) { return memberNickKey('', m); }).filter(Boolean);
      }
      return Object.keys(members).map(function (k) {
        return memberNickKey(k, members[k]);
      }).filter(Boolean);
    }

    function botPresence(orbit, bufferKey) {
      if (!orbit || !bufferKey) return 'unknown';
      var found = findChannelBuffer(orbit, bufferKey);
      var buf = found.buf;
      if (!buf) return 'unknown';
      var nicks = channelMemberNicks(buf);
      var bots = cfg(orbit).botNicks;
      if (nicks.some(function (n) { return bots.indexOf(n) >= 0; })) return 'present';
      var me = myNickKey(orbit);
      var hasMe = me && nicks.indexOf(me) >= 0;
      if (hasMe || (buf.joined && nicks.length > 0)) return 'absent';
      return 'unknown';
    }

    function botReady(orbit, bufferKey) {
      return botPresence(orbit, bufferKey) === 'present';
    }

    function noteBotPresence(orbit, bufferKey) {
      var key = normChan(resolveChannelName(orbit, bufferKey) || bufferKey);
      var presence = botPresence(orbit, bufferKey);
      var prev = botPresenceAt[key];
      botPresenceAt[key] = presence;
      if (presence === 'present' && prev && prev !== 'present') requestSync(orbit, bufferKey);
      return presence;
    }

    function isBouncerSession(orbit) {
      try {
        if (orbit.state.viaBouncer) return !!orbit.state.viaBouncer();
        return !!(orbit.state.get() || {}).viaBouncer;
      } catch (e) { return false; }
    }

    function myNick(orbit) {
      return String((orbit && orbit.state && orbit.state.nick && orbit.state.nick()) || '');
    }

    function myNickKey(orbit) {
      return myNick(orbit).toLowerCase();
    }

    function isServiceNick(nick) {
      var n = String(nick || '').toLowerCase().replace(/^[@+%~&]/, '');
      if (!n) return false;
      var bots = (pluginOrbit && cfg(pluginOrbit).botNicks) || [];
      if (bots.indexOf(n) >= 0) return true;
      if (n.length > 4 && n.slice(-4) === 'serv') return true;
      return n === 'botserv' || n === 'chanserv' || n === 'nickserv' || n === 'global';
    }

    function stripIrc(s) {
      return String(s || '')
        .replace(/\x03\d{0,2}(?:,\d{1,2})?/g, '')
        .replace(/[\x02\x0f\x16\x1d\x1e\x1f]/g, '');
    }

    function escHtml(s) {
      return stripIrc(s).replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
      });
    }

    function iconSvg(name) {
      if (name === 'chat') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/></svg>';
      }
      if (name === 'game') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="3"/><path d="M6 12h4M8 10v4M15 11h.01M18 13h.01"/></svg>';
      }
      if (name === 'split') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/></svg>';
      }
      if (name === 'full') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
      }
      if (name === 'gear') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
      }
      if (name === 'rules') {
        return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>';
      }
      return '';
    }

    function normalizeViewMode(mode) {
      var m = String(mode || '').toLowerCase();
      if (m === VIEW_FULL || m === VIEW_SPLIT || m === VIEW_CHAT) return m;
      return VIEW_FULL;
    }

    function getViewMode(orbit) {
      try {
        if (orbit) {
          var stored = orbit.storage.get(STORAGE_VIEW, '');
          if (stored) return normalizeViewMode(stored);
          if (cfg(orbit).defaultCollapsed) return VIEW_CHAT;
        }
      } catch (e) { /* ignore */ }
      return normalizeViewMode(viewMode);
    }

    function cardSize(orbit) {
      try {
        var s = orbit && orbit.storage.get(STORAGE_CARD, 'normal');
        return s === 'large' ? 'large' : 'normal';
      } catch (e) { return 'normal'; }
    }

    function hintsOn(orbit) {
      try { return orbit.storage.get(STORAGE_HINTS, '1') !== '0'; } catch (e) { return true; }
    }

    function localRules(orbit) {
      var raw = '';
      try { raw = String(orbit.storage.get(STORAGE_RULES, '') || ''); } catch (e) { raw = ''; }
      return {
        nogr: raw.indexOf('nogr') !== -1,
        over: raw.indexOf('over') !== -1,
        fromdisc: raw.indexOf('fromdisc') !== -1
      };
    }

    function saveLocalRules(orbit, rules) {
      var bits = [];
      if (rules && rules.nogr) bits.push('nogr');
      if (rules && rules.over) bits.push('over');
      if (rules && rules.fromdisc) bits.push('fromdisc');
      try { orbit.storage.set(STORAGE_RULES, bits.join(',')); } catch (e) { /* ignore */ }
    }

    function rulesArg(rules) {
      var bits = [];
      if (rules && rules.nogr) bits.push('nogr');
      if (rules && rules.over) bits.push('over');
      if (rules && rules.fromdisc) bits.push('fromdisc');
      return bits.join(',');
    }

    function sessionRules(game) {
      if (game && (game.phase === 'join' || game.phase === 'play')) {
        return { nogr: !!game.nogr, over: !!game.over, fromdisc: !!game.fromdisc };
      }
      return null;
    }

    function shownRules(orbit, game) {
      return sessionRules(game) || localRules(orbit);
    }

    function rulesSummary(orbit, game) {
      var rules = shownRules(orbit, game);
      return [
        rules.nogr
          ? pick({ fr: 'Parade sans feu vert', en: 'Remedy without green light' })
          : pick({ fr: 'Feu vert après parade', en: 'Green light after remedy' }),
        rules.over
          ? pick({ fr: 'Dépasser 1000 km gagne', en: 'Going over 1000 wins' })
          : pick({ fr: '1000 km pile', en: 'Exactly 1000 km' }),
        rules.fromdisc
          ? pick({ fr: 'Pioche dans la défausse', en: 'Draw from discard' })
          : pick({ fr: 'Pioche dans le talon', en: 'Draw from the deck' })
      ].join(' · ');
    }

    function isNarrowScreen() {
      return window.matchMedia('(max-width:880px)').matches;
    }

    function chromeBottom() {
      var vv = window.visualViewport;
      var vh = (vv && vv.height) || window.innerHeight || 0;
      var extra = 0;
      function consider(el) {
        if (!el || (el.closest && el.closest('#obn-dom-panel'))) return;
        var st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return;
        var r = el.getBoundingClientRect();
        if (r.height >= 36 && r.height <= 88 && r.width > vh * 0.4 && r.top > vh * 0.62 && r.bottom >= vh - 12) {
          extra = Math.max(extra, Math.ceil(vh - r.top));
        }
      }
      var nodes = document.querySelectorAll(
        'nav, footer, [role="navigation"], [role="tablist"], [class*="tabbar"], [class*="tab-bar"], [class*="bottombar"], [class*="bottom-bar"], [class*="dock"]'
      );
      for (var i = 0; i < nodes.length; i++) consider(nodes[i]);
      return Math.min(extra, 88);
    }

    function clearPanelBox(root, main) {
      if (root) {
        ['height', 'max-height', 'width', 'top', 'left', 'right', 'bottom', 'position', 'z-index', 'margin'].forEach(function (p) {
          root.style.removeProperty(p);
        });
      }
      if (main) {
        ['height', 'max-height', 'width', 'max-width', 'margin', 'padding', 'padding-left', 'padding-right'].forEach(function (p) {
          main.style.removeProperty(p);
        });
      }
    }

    function fitPanelToViewport() {
      var root = document.getElementById('obn-dom-panel');
      var main = document.querySelector('.main');
      if (!root) return;
      var full = document.body.classList.contains('obn-full');
      var split = document.body.classList.contains('obn-split');
      if (!full && !split) {
        clearPanelBox(root, main);
        fitArena(root, true);
        fitHand(root);
        fitMeBlock(root);
        return;
      }
      var topbar = null;
      if (main) {
        for (var ti = 0; ti < main.children.length; ti++) {
          if (main.children[ti].classList && main.children[ti].classList.contains('topbar')) {
            topbar = main.children[ti];
            break;
          }
        }
      }
      if (!topbar) topbar = document.querySelector('.topbar');
      var vv = window.visualViewport;
      var vh = Math.round((vv && vv.height) || window.innerHeight || 0);
      var top = 0;
      if (topbar) top = Math.round(topbar.getBoundingClientRect().bottom);
      else top = Math.round(root.getBoundingClientRect().top);
      if (vv) top -= Math.round(vv.offsetTop || 0);
      top = Math.max(0, top);
      var bottom = chromeBottom();
      var h = Math.floor(vh - top - bottom);
      if (split && !full && window.matchMedia('(max-width:999px)').matches) {
        h = Math.min(h, Math.floor(vh * 0.58));
      }
      if (full && isNarrowScreen()) {
        if (vv) top = Math.round(topbar ? topbar.getBoundingClientRect().bottom : top);
        top = Math.max(0, top);
        var kb = 0;
        if (vv) {
          var hidden = Math.round((window.innerHeight || 0) - vv.height - (vv.offsetTop || 0));
          if (hidden > 140) kb = hidden;
        }
        if (main) {
          main.style.setProperty('padding', '0', 'important');
          main.style.setProperty('margin', '0', 'important');
          main.style.setProperty('width', '100%', 'important');
          main.style.setProperty('max-width', 'none', 'important');
          main.style.setProperty('height', '100dvh', 'important');
          main.style.setProperty('max-height', '100dvh', 'important');
        }
        root.style.setProperty('position', 'fixed', 'important');
        root.style.setProperty('left', '0', 'important');
        root.style.setProperty('right', '0', 'important');
        root.style.setProperty('top', top + 'px', 'important');
        root.style.setProperty('bottom', kb + 'px', 'important');
        root.style.setProperty('height', 'auto', 'important');
        root.style.setProperty('max-height', 'none', 'important');
        root.style.setProperty('width', '100%', 'important');
        root.style.setProperty('margin', '0', 'important');
        root.style.setProperty('z-index', '40', 'important');
        fitArena(root, true);
        fitHand(root);
        fitMeBlock(root);
        return;
      }
      root.style.removeProperty('position');
      root.style.removeProperty('left');
      root.style.removeProperty('right');
      root.style.removeProperty('top');
      root.style.removeProperty('bottom');
      root.style.removeProperty('z-index');
      if (full && main) {
        main.style.setProperty('height', vh + 'px', 'important');
        main.style.setProperty('max-height', vh + 'px', 'important');
      }
      if (h > 80) {
        root.style.setProperty('height', h + 'px', 'important');
        root.style.setProperty('max-height', h + 'px', 'important');
        root.style.setProperty('width', '100%', 'important');
      }
      fitArena(root, true);
      fitHand(root);
      fitMeBlock(root);
    }

    function clearShellLayout() {
      document.body.classList.remove('obn-full', 'obn-split');
      document.documentElement.classList.remove('obn-full', 'obn-split');
      var root = document.getElementById('obn-dom-panel');
      var main = document.querySelector('.main');
      if (root) {
        root.style.display = 'none';
        root.classList.remove('obn-panel--full', 'obn-panel--split', 'obn-panel--chat');
      }
      clearPanelBox(root, main);
    }

    function applyViewMode(orbit, mode) {
      mode = normalizeViewMode(mode);
      viewMode = mode;
      var on = !!(orbit && isBornesChannel(orbit, orbit.state.active()) && !isBouncerSession(orbit));
      if (!on) {
        clearShellLayout();
        return;
      }
      var root = document.getElementById('obn-dom-panel');
      document.body.classList.toggle('obn-full', mode === VIEW_FULL);
      document.body.classList.toggle('obn-split', mode === VIEW_SPLIT);
      document.documentElement.classList.toggle('obn-full', mode === VIEW_FULL);
      document.documentElement.classList.toggle('obn-split', mode === VIEW_SPLIT);
      if (!root) return;
      root.hidden = false;
      root.classList.remove('obn-panel--full', 'obn-panel--split', 'obn-panel--chat');
      if (mode === VIEW_CHAT || mode === VIEW_SPLIT) {
        if (chatUnread) chatUnread = 0;
      }
      if (mode === VIEW_CHAT) {
        root.classList.add('obn-panel--chat');
        root.style.display = '';
        fitPanelToViewport();
        requestAnimationFrame(fitPanelToViewport);
        return;
      }
      root.style.display = '';
      root.classList.add(mode === VIEW_SPLIT ? 'obn-panel--split' : 'obn-panel--full');
      fitPanelToViewport();
      requestAnimationFrame(fitPanelToViewport);
    }

    function setViewMode(orbit, mode) {
      mode = normalizeViewMode(mode);
      viewMode = mode;
      try { if (orbit) orbit.storage.set(STORAGE_VIEW, mode); } catch (e) { /* ignore */ }
      applyViewMode(orbit, mode);
      emit();
    }

    function isHistoryReplay(msg) {
      var tags = (msg && msg.tags) || {};
      if (tags.batch) return true;
      var stamp = tags.time || tags['server-time'] || '';
      if (!stamp) return false;
      var ms = Date.parse(stamp);
      return Number.isFinite(ms) && (Date.now() - ms) > 12000;
    }

    function noteIncomingChat(orbit, msg) {
      if (!chatBadgeArmed) return;
      if (isHistoryReplay(msg)) return;
      if (getViewMode(orbit) !== VIEW_FULL) return;
      var buf = (orbit.state.active && orbit.state.active()) || '';
      if (!isBornesChannel(orbit, buf)) return;
      var target = (msg.params && msg.params[0]) || (msg.args && msg.args[0]) || '';
      var cmd = String(msg.command || '').toUpperCase();
      var onGameChan = isChannelName(target) && isBornesChannel(orbit, target);
      var personalNotice = cmd === 'NOTICE' && !isChannelName(target);
      if (!onGameChan && !personalNotice) return;
      var nick = String(msg.nick || '').toLowerCase();
      if (!nick || nick === myNickKey(orbit)) return;
      if (onGameChan && isServiceNick(nick)) return;
      var text = String((msg.params && msg.params[1]) || (msg.args && msg.args[1]) || '');
      if (text.charAt(0) === '\x01' && text.indexOf('ACTION ') !== 0) return;
      chatUnread = Math.min(99, chatUnread + 1);
      var btn = document.querySelector('#obn-dom-panel [data-act="view-chat"]');
      if (!btn) return;
      btn.classList.add('obn-head__btn--ping');
      var badge = btn.querySelector('.obn-head__unread');
      var label = chatUnread > 99 ? '99+' : String(chatUnread);
      if (badge) {
        badge.textContent = label;
        return;
      }
      badge = document.createElement('span');
      badge.className = 'obn-head__unread';
      badge.textContent = label;
      btn.appendChild(badge);
    }

    function defaultState() {
      return {
        phase: 'idle',
        mode: 'idle',
        nicks: [],
        players: [],
        turn: '',
        deck: 0,
        n: 0,
        left: 0,
        deadline: 0,
        joinOpen: false,
        starter: '',
        secs: 0,
        secsAt: 0,
        next: [],
        nextStarter: '',
        nnogr: false,
        nover: false,
        nfromdisc: false,
        last: '',
        lastNick: '',
        lastAct: '',
        target: '',
        toast: '',
        lastEvent: '',
        winner: '',
        winKm: 0,
        block: '',
        endWhy: '',
        endOut: '',
        endOutKm: 0,
        endSecs: 0,
        endScores: [],
        endBoard: null,
        endHand: [],
        playStartedAt: 0,
        bots: [],
        nogr: false,
        over: false,
        fromdisc: false,
        discard: '',
        awaitDraw: false,
        updatedAt: 0
      };
    }

    function getChannelState(channel) {
      return store.byChannel[normChan(channel)] || defaultState();
    }

    function setChannelState(channel, next) {
      store.byChannel[normChan(channel)] = next;
      emit();
    }

    function patchChannel(channel, patch) {
      var prev = getChannelState(channel);
      setChannelState(channel, Object.assign({}, prev, patch, { updatedAt: Date.now() }));
    }

    function getHand(channel) {
      return store.hands[normChan(channel)] || [];
    }

    function addedCard(prev, next) {
      if (!prev || !next || next.length !== prev.length + 1) return '';
      var bag = prev.slice();
      var extra = '';
      var extras = 0;
      for (var i = 0; i < next.length; i++) {
        var idx = bag.indexOf(next[i]);
        if (idx === -1) {
          extra = next[i];
          extras++;
        } else {
          bag.splice(idx, 1);
        }
      }
      return extras === 1 ? extra : '';
    }

    function visibleHand(channel) {
      var cards = getHand(channel).slice();
      if (!heldDraw) return cards;
      var idx = cards.lastIndexOf(heldDraw);
      if (idx >= 0) cards.splice(idx, 1);
      return cards;
    }

    function setHand(channel, cards) {
      var prev = getHand(channel);
      var next = cards || [];
      store.hands[normChan(channel)] = next;
      var drawn = addedCard(prev, next);
      if (drawn) {
        heldDraw = drawn;
        queueFx({ kind: 'draw', card: drawn, started: Date.now() });
      } else if (!next.length) {
        heldDraw = '';
      } else if (heldDraw && next.indexOf(heldDraw) === -1) {
        heldDraw = '';
      } else if (heldDraw && next.indexOf(heldDraw) >= 0) {
        queueFx({ kind: 'draw', card: heldDraw, started: Date.now() });
      }
      emit();
    }

    function tagVal(tags, name) {
      if (!tags) return '';
      if (Object.prototype.hasOwnProperty.call(tags, name)) return String(tags[name] || '');
      var alt = name.charAt(0) === '+' ? name.slice(1) : '+' + name;
      if (Object.prototype.hasOwnProperty.call(tags, alt)) return String(tags[alt] || '');
      return '';
    }

    function hasTag(tags, name) {
      if (!tags) return false;
      if (Object.prototype.hasOwnProperty.call(tags, name)) return true;
      var alt = name.charAt(0) === '+' ? name.slice(1) : '+' + name;
      return Object.prototype.hasOwnProperty.call(tags, alt);
    }

    function splitList(raw) {
      return String(raw || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    }

    function parsePlayers(tags, prevPlayers) {
      var nicks = splitList(tagVal(tags, '+nicks'));
      var counts = String(tagVal(tags, '+counts') || '').split(',');
      var kms = String(tagVal(tags, '+kms') || '').split(',');
      var sts = String(tagVal(tags, '+sts') || '').split(',');
      var lim = String(tagVal(tags, '+lim') || '').split(',');
      var bottes = String(tagVal(tags, '+bottes') || '').split(';');
      var miles = String(tagVal(tags, '+miles') || '').split(';');
      var keepBottes = !hasTag(tags, '+bottes');
      var keepMiles = !hasTag(tags, '+miles');
      return nicks.map(function (nick, i) {
        var before = null;
        var want = String(nick || '').toLowerCase();
        (prevPlayers || []).some(function (player) {
          if (String(player.nick || '').toLowerCase() === want) {
            before = player;
            return true;
          }
          return false;
        });
        return {
          nick: nick,
          count: hasTag(tags, '+counts') ? (Number(counts[i]) || 0) : Number(before && before.count) || 0,
          km: hasTag(tags, '+kms') ? (Number(kms[i]) || 0) : Number(before && before.km) || 0,
          status: hasTag(tags, '+sts') ? String(sts[i] || '').trim() : String((before && before.status) || ''),
          limited: hasTag(tags, '+lim') ? String(lim[i] || '') === '1' : !!(before && before.limited),
          bottes: keepBottes ? ((before && before.bottes) || []).slice() : splitList(bottes[i] || ''),
          miles: keepMiles ? ((before && before.miles) || []).slice() : splitList(miles[i] || '')
        };
      });
    }

    function remainingOf(game) {
      if (!game || !game.deadline) return Number(game && game.left) || 0;
      return Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
    }

    function elapsedOf(game) {
      var base = Number(game && game.secs) || 0;
      if (game && game.secsAt) base += Math.max(0, Math.floor((Date.now() - game.secsAt) / 1000));
      return base;
    }

    function nickIs(nick, other) {
      return String(nick || '').toLowerCase() === String(other || '').toLowerCase();
    }

    function isStarter(orbit, game) {
      if (!game || !game.starter) return false;
      return nickIs(game.starter, myNick(orbit));
    }

    function isNextStarter(orbit, game) {
      if (!game || !game.nextStarter) return false;
      return nickIs(game.nextStarter, myNick(orbit));
    }

    function inNext(game, nick) {
      return ((game && game.next) || []).some(function (n) { return nickIs(n, nick); });
    }

    function cardInfo(id) {
      return CARDS[id] || { name: id || '?', short: id || '?', kind: 'km' };
    }

    function statusLabel(id) {
      return STATUS[id] || id || '—';
    }

    function playerOf(game, nick) {
      var want = String(nick || '').toLowerCase();
      var rows = (game && game.players) || [];
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].nick || '').toLowerCase() === want) return rows[i];
      }
      return null;
    }

    function canPlayCard(card, player, game) {
      if (!player) return false;
      if (DISTANCES[card]) {
        if (player.status !== 'GreenLight') return false;
        if (player.limited && Number(card) > 50) return false;
        return true;
      }
      if (card === 'GreenLight') {
        if (game && game.nogr) return player.status === 'RedLight';
        return !!TO_GREEN[player.status];
      }
      if (card === 'EndMaxSpeed') return !!player.limited;
      if (card === 'Repairing') return player.status === 'Accident';
      if (card === 'SpareWheel') return player.status === 'Flat';
      if (card === 'Gas') return player.status === 'OutGas';
      if (HAZARDS[card]) return hazardTargets(card, game, player.nick).length > 0;
      if (card === 'Priority' || card === 'AceDriver' || card === 'Puncture-Proof' || card === 'Tank') {
        return true;
      }
      return false;
    }

    function hazardTargets(card, game, me) {
      var botte = HAZARD_BOTTE[card];
      var meKey = String(me || '').toLowerCase();
      return ((game && game.players) || []).filter(function (other) {
        if (String(other.nick || '').toLowerCase() === meKey) return false;
        if (botte && (other.bottes || []).indexOf(botte) !== -1) return false;
        if (card === 'MaxSpeed') return !other.limited;
        return other.status === 'GreenLight';
      });
    }

    function noteIncomingAttack(prev, players, ev) {
      if (ev === 'state_sync' || !prev || prev.phase !== 'play') return;
      var me = myNick(pluginOrbit);
      var before = playerOf(prev, me);
      var after = null;
      var want = String(me || '').toLowerCase();
      for (var i = 0; i < (players || []).length; i++) {
        if (String(players[i].nick || '').toLowerCase() === want) after = players[i];
      }
      if (!before || !after || !before.status) return;
      var card = '';
      if (!before.limited && after.limited) card = 'MaxSpeed';
      else if (HAZARDS[after.status] && after.status !== 'MaxSpeed' && after.status !== before.status) {
        card = after.status;
      }
      if (!card) return;
      heldHit = {
        card: card,
        status: before.status || 'RedLight',
        limited: !!before.limited
      };
      queueFx({
        kind: 'hit',
        card: card,
        nick: '',
        act: 'play',
        target: me,
        started: Date.now()
      });
    }

    function holdPlacement(prev, act, card, nick, target) {
      if (heldPlace || !prev || (act !== 'play' && act !== 'throw') || !card || !nick) return;
      heldPlace = {
        act: act,
        card: card,
        nick: nick,
        target: target || '',
        discard: prev.discard || '',
        players: (prev.players || []).map(function (p) {
          return Object.assign({}, p, {
            bottes: (p.bottes || []).slice(),
            miles: (p.miles || []).slice()
          });
        })
      };
    }

    function notePlacement(prev, tags, ev) {
      if (ev === 'state_sync' || !prev) return;
      var mode = tagVal(tags, '+mode') || prev.mode || '';
      if (mode !== 'play' && prev.phase !== 'play') return;
      var act = tagVal(tags, '+lastact');
      var card = tagVal(tags, '+last');
      var nick = tagVal(tags, '+lastnick');
      var target = tagVal(tags, '+target');
      if ((act !== 'play' && act !== 'throw') || !card || !nick) return;
      var me = String(myNick(pluginOrbit) || '').toLowerCase();
      if (act === 'play' && HAZARDS[card] && target &&
          String(target).toLowerCase() === me &&
          String(nick).toLowerCase() !== me) {
        return;
      }
      if (prev.lastAct === act && prev.last === card &&
          String(prev.lastNick || '').toLowerCase() === String(nick).toLowerCase() &&
          String(prev.target || '') === String(target || '')) {
        return;
      }
      holdPlacement(prev, act, card, nick, target);
      queueFx({
        kind: act === 'throw' ? 'throw' : 'play',
        card: card,
        nick: nick,
        act: act,
        target: target,
        started: Date.now()
      });
    }

    function shownGame(game) {
      if (!game) return game;
      var next = game;
      if (heldPlace) {
        var players = (game.players || []).map(function (p) {
          var key = String(p.nick || '').toLowerCase();
          var actor = String(heldPlace.nick || '').toLowerCase();
          var victim = String(heldPlace.target || '').toLowerCase();
          if (key !== actor && key !== victim) return p;
          var before = null;
          for (var i = 0; i < heldPlace.players.length; i++) {
            if (String(heldPlace.players[i].nick || '').toLowerCase() === key) before = heldPlace.players[i];
          }
          return before ? Object.assign({}, before) : p;
        });
        next = Object.assign({}, game, {
          players: players,
          discard: heldPlace.act === 'throw' ? heldPlace.discard : game.discard
        });
      }
      if (!heldHit) return next;
      var me = String(myNick(pluginOrbit) || '').toLowerCase();
      var masked = (next.players || []).map(function (p) {
        if (String(p.nick || '').toLowerCase() !== me) return p;
        return Object.assign({}, p, { status: heldHit.status, limited: heldHit.limited });
      });
      return Object.assign({}, next, { players: masked });
    }

    function applyTable(channel, tags, ev) {
      var prev = getChannelState(channel);
      var mode = tagVal(tags, '+mode') || prev.mode || 'idle';
      if (ev === 'table' && mode !== 'play' && mode !== 'join' && prev.lastEvent === 'game_end') {
        return;
      }
      var left = Number(tagVal(tags, '+left') || 0);
      var phase = mode === 'join' || mode === 'play' ? mode : 'idle';
      var players = parsePlayers(tags, prev.players);
      var nicks = players.map(function (p) { return p.nick; });
      if (!nicks.length) nicks = splitList(tagVal(tags, '+nicks'));
      noteIncomingAttack(prev, players, ev);
      notePlacement(prev, tags, ev);
      var turn = hasTag(tags, '+turn') ? tagVal(tags, '+turn') : (prev.turn || '');
      var bots = hasTag(tags, '+bots') ? splitList(tagVal(tags, '+bots')) : (prev.bots || []);
      patchChannel(channel, {
        lastEvent: ev,
        mode: mode,
        phase: phase,
        nicks: nicks,
        players: players,
        turn: turn,
        deck: hasTag(tags, '+deck') ? Number(tagVal(tags, '+deck') || 0) : Number(prev.deck || 0),
        n: Number(tagVal(tags, '+n') || nicks.length || 0),
        left: hasTag(tags, '+left') ? left : Number(prev.left || 0),
        deadline: hasTag(tags, '+left')
          ? (left > 0 ? Date.now() + left * 1000 : 0)
          : (prev.deadline || 0),
        joinOpen: hasTag(tags, '+join') ? tagVal(tags, '+join') === '1' : !!prev.joinOpen,
        starter: hasTag(tags, '+starter') ? tagVal(tags, '+starter') : (prev.starter || ''),
        secs: hasTag(tags, '+secs') ? Number(tagVal(tags, '+secs') || 0) : Number(prev.secs || 0),
        secsAt: hasTag(tags, '+secs') ? Date.now() : (prev.secsAt || 0),
        next: hasTag(tags, '+next') ? splitList(tagVal(tags, '+next')) : (prev.next || []),
        nextStarter: hasTag(tags, '+nextstarter') ? tagVal(tags, '+nextstarter') : (prev.nextStarter || ''),
        nnogr: hasTag(tags, '+nnogr') ? tagVal(tags, '+nnogr') === '1' : !!prev.nnogr,
        nover: hasTag(tags, '+nover') ? tagVal(tags, '+nover') === '1' : !!prev.nover,
        nfromdisc: hasTag(tags, '+nfromdisc') ? tagVal(tags, '+nfromdisc') === '1' : !!prev.nfromdisc,
        last: hasTag(tags, '+last') ? tagVal(tags, '+last') : (prev.last || ''),
        lastNick: hasTag(tags, '+lastnick') ? tagVal(tags, '+lastnick') : (prev.lastNick || ''),
        lastAct: hasTag(tags, '+lastact') ? tagVal(tags, '+lastact') : (prev.lastAct || ''),
        target: hasTag(tags, '+target') ? tagVal(tags, '+target') : (prev.target || ''),
        bots: bots,
        nogr: hasTag(tags, '+nogr') ? tagVal(tags, '+nogr') === '1' : !!prev.nogr,
        over: hasTag(tags, '+over') ? tagVal(tags, '+over') === '1' : !!prev.over,
        fromdisc: hasTag(tags, '+fromdisc') ? tagVal(tags, '+fromdisc') === '1' : !!prev.fromdisc,
        discard: hasTag(tags, '+discard') ? tagVal(tags, '+discard') : (prev.discard || ''),
        awaitDraw: hasTag(tags, '+await') ? tagVal(tags, '+await') === '1' : !!prev.awaitDraw,
        block: '',
        toast: phaseToast(phase, turn, bots)
      });
    }

    function applyBoard(channel, tags) {
      var prev = getChannelState(channel);
      var players = (prev.players || []).map(function (player) {
        return Object.assign({}, player, {
          bottes: (player.bottes || []).slice(),
          miles: (player.miles || []).slice()
        });
      });
      function paint(nick, miles, bottes) {
        var want = String(nick || '').toLowerCase();
        players.forEach(function (player) {
          if (String(player.nick || '').toLowerCase() !== want) return;
          if (miles !== null) player.miles = splitList(miles);
          if (bottes !== null) player.bottes = splitList(bottes);
        });
      }
      var one = tagVal(tags, '+nick');
      if (one) {
        paint(
          one,
          hasTag(tags, '+miles') ? tagVal(tags, '+miles') : null,
          hasTag(tags, '+bottes') ? tagVal(tags, '+bottes') : null
        );
      } else {
        var nicks = splitList(tagVal(tags, '+nicks'));
        var miles = String(tagVal(tags, '+miles') || '').split(';');
        var bottes = String(tagVal(tags, '+bottes') || '').split(';');
        nicks.forEach(function (nick, i) {
          paint(nick, miles[i] || '', bottes[i] || '');
        });
      }
      patchChannel(channel, { lastEvent: 'board', players: players });
    }

    function isAiNick(game, nick) {
      var n = String(nick || '').toLowerCase();
      if (!n) return false;
      var bots = (game && game.bots) || [];
      if (bots.some(function (b) { return String(b).toLowerCase() === n; })) return true;
      return n === 'ia' || /^ia\d+$/.test(n);
    }

    function humanCount(game) {
      return ((game && game.nicks) || []).filter(function (n) {
        return !isAiNick(game, n);
      }).length;
    }

    function canForceAi(orbit, game) {
      if (!game || game.phase !== 'join') return false;
      var humans = ((game && game.nicks) || []).filter(function (n) {
        return !isAiNick(game, n);
      });
      if (humans.length !== 1) return false;
      return String(humans[0] || '').toLowerCase() === String(myNick(orbit) || '').toLowerCase();
    }

    function phaseToast(phase, turn, bots) {
      if (phase === 'join') return pick({ fr: 'Inscriptions ouvertes', en: 'Join now' });
      if (phase === 'play' && turn) {
        if (isAiNick({ bots: bots || [] }, turn)) {
          return pick({ fr: 'Tour de l’IA', en: 'AI turn' });
        }
        return pick({ fr: 'Tour de ', en: 'Turn: ' }) + turn;
      }
      return '';
    }

    function pendingKey(channel) {
      return normChan(channel);
    }

    function clearPendingCmd(channel) {
      var key = pendingKey(channel);
      if (pendingShowTimers[key]) clearTimeout(pendingShowTimers[key]);
      if (pendingRetryTimers[key]) clearTimeout(pendingRetryTimers[key]);
      if (pendingGiveUpTimers[key]) clearTimeout(pendingGiveUpTimers[key]);
      pendingShowTimers[key] = 0;
      pendingRetryTimers[key] = 0;
      pendingGiveUpTimers[key] = 0;
      delete pendingCmd[key];
    }

    function launchPending(name) {
      return name === 'go' || name === 'solo' || name === 'start' || name === 'join';
    }

    function settlePendingCmd(channel, ev, tags) {
      var pending = pendingCmd[pendingKey(channel)];
      if (!pending) return;
      if (ev === 'sync') return;
      if (ev === 'state_sync' || ev === 'table') {
        var mode = tagVal(tags, '+mode') || '';
        if (launchPending(pending.name)) {
          if (pending.name === 'start') {
            if (mode === 'play') clearPendingCmd(channel);
          } else if (mode === 'join' || mode === 'play') {
            clearPendingCmd(channel);
          }
          return;
        }
        clearPendingCmd(channel);
        return;
      }
      if (ev === 'hand' || ev === 'draw') {
        if (!launchPending(pending.name)) clearPendingCmd(channel);
        return;
      }
      clearPendingCmd(channel);
    }

    function markPendingCmd(orbit, buffer, name, arg) {
      var channel = resolveChannelName(orbit, buffer) || buffer;
      var key = pendingKey(channel);
      clearPendingCmd(channel);
      pendingCmd[key] = {
        channel: channel,
        buffer: buffer,
        name: name || '',
        arg: arg,
        shown: false,
        tries: 1
      };
      pendingShowTimers[key] = setTimeout(function () {
        if (!pendingCmd[key]) return;
        pendingCmd[key].shown = true;
        emit();
      }, 280);
      pendingRetryTimers[key] = setTimeout(function () {
        var pending = pendingCmd[key];
        if (!pending || pending.tries > 1 || !launchPending(pending.name)) return;
        var game = getChannelState(pending.channel);
        if (game.phase === 'join' || game.phase === 'play') {
          clearPendingCmd(pending.channel);
          return;
        }
        pending.tries = 2;
        sendCmd(orbit, pending.buffer || pending.channel, pending.name, pending.arg, true);
      }, 4000);
      pendingGiveUpTimers[key] = setTimeout(function () {
        if (!pendingCmd[key]) return;
        clearPendingCmd(channel);
        patchChannel(channel, {
          toast: pick({
            fr: 'Le bot n’a pas encore répondu. Tu peux recliquer.',
            en: 'The bot has not answered yet. You can click again.'
          })
        });
      }, 15000);
    }

    function armSuppressClick() {
      suppressClick = true;
      if (suppressClickTimer) clearTimeout(suppressClickTimer);
      suppressClickTimer = setTimeout(function () {
        suppressClick = false;
        suppressClickTimer = 0;
      }, 400);
    }

    function waitBotHtml(channel) {
      var pending = pendingCmd[pendingKey(channel)];
      if (!pending || !pending.shown) return '';
      return '<div class="obn-waitbot" role="status" aria-live="polite">' +
        '<svg class="obn-waitbot__glass" viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="M7 3h10v2.2c0 2.3-1.4 4.2-3.4 5.3L12 12l1.6 1.5c2 1.1 3.4 3 3.4 5.3V21H7v-2.2c0-2.3 1.4-4.2 3.4-5.3L12 12l-1.6-1.5C8.4 9.4 7 7.5 7 5.2V3z"/>' +
          '<path class="obn-waitbot__sand" d="M9 5.2h6c0 1.4-.8 2.6-2 3.3L12 9.2l-1-0.7C9.8 7.8 9 6.6 9 5.2z"/>' +
        '</svg>' +
        '<span>' + escHtml(pick({
          fr: 'Demande prise en compte, en attente du bot…',
          en: 'Request received, waiting for the bot…'
        })) + '</span></div>';
    }

    function handleEvent(channel, tags) {
      if (tagVal(tags, KB) !== 'v1') return;
      var ev = tagVal(tags, EV);
      settlePendingCmd(channel, ev, tags);
      switch (ev) {
        case 'game_start':
          clearChoice();
          moveFx = null;
          fxQueue = [];
          heldDraw = '';
          arenaPad = { top: 0, left: 0, right: 0 };
          var ending = getChannelState(channel);
          var keepEnd = ending.endBoard ? {
            winner: ending.winner,
            winKm: ending.winKm,
            endWhy: ending.endWhy,
            endOut: ending.endOut,
            endOutKm: ending.endOutKm,
            endSecs: ending.endSecs,
            endScores: ending.endScores,
            endBoard: ending.endBoard,
            endHand: ending.endHand
          } : {};
          patchChannel(channel, Object.assign(defaultState(), keepEnd, {
            phase: 'join',
            mode: 'join',
            starter: tagVal(tags, '+starter'),
            lastEvent: ev,
            toast: pick({ fr: 'Partie lancée', en: 'Game started' })
          }));
          break;
        case 'join':
          patchChannel(channel, {
            lastEvent: ev,
            n: Number(tagVal(tags, '+n') || getChannelState(channel).n),
            toast: (tagVal(tags, '+nick') || '') + pick({ fr: ' a rejoint', en: ' joined' })
          });
          break;
        case 'join_open':
          patchChannel(channel, {
            lastEvent: ev,
            phase: 'join',
            mode: 'join',
            joinOpen: true,
            n: Number(tagVal(tags, '+n') || getChannelState(channel).n),
            left: Number(tagVal(tags, '+left') || 0),
            deadline: Number(tagVal(tags, '+left') || 0) > 0
              ? Date.now() + Number(tagVal(tags, '+left') || 0) * 1000
              : 0,
            toast: pick({ fr: 'Inscriptions ouvertes', en: 'Join now' })
          });
          break;
        case 'table':
        case 'state_sync':
          markSyncDone(channel);
          if (ev === 'state_sync') {
            var before = getChannelState(channel);
            var nextMode = tagVal(tags, '+mode') || 'idle';
            applyTable(channel, tags, ev);
            if (nextMode !== 'play' && nextMode !== 'join') {
              setHand(channel, []);
              if (before.phase === 'play' || before.phase === 'join') {
                patchChannel(channel, {
                  toast: pick({
                    fr: 'La partie a été interrompue. L’état a été remis à zéro.',
                    en: 'The game was interrupted. The table was reset.'
                  })
                });
              }
            }
          } else {
            applyTable(channel, tags, ev);
          }
          break;
        case 'board':
          applyBoard(channel, tags);
          break;
        case 'game_begin':
          clearChoice();
          patchChannel(channel, {
            lastEvent: ev,
            phase: 'play',
            mode: 'play',
            n: Number(tagVal(tags, '+players') || getChannelState(channel).n),
            playStartedAt: Date.now(),
            toast: pick({ fr: 'La partie commence', en: 'Game started' })
          });
          break;
        case 'turn':
          patchChannel(channel, {
            lastEvent: ev,
            turn: tagVal(tags, '+nick'),
            toast: pick({ fr: 'Tour de ', en: 'Turn: ' }) + (tagVal(tags, '+nick') || '')
          });
          break;
        case 'play':
        case 'throw':
          clearChoice();
          var played = tagVal(tags, '+card');
          var actor = tagVal(tags, '+nick');
          var victim = tagVal(tags, '+target');
          var me = myNick(pluginOrbit);
          var hitMe = ev === 'play' && HAZARDS[played] && victim &&
            String(victim).toLowerCase() === String(me || '').toLowerCase() &&
            String(actor || '').toLowerCase() !== String(me || '').toLowerCase();
          var beforePlay = getChannelState(channel);
          var mine = playerOf(beforePlay, me);
          if (!hitMe) holdPlacement(beforePlay, ev, played, actor, victim);
          if (hitMe) {
            if (!heldHit) {
              heldHit = {
                card: played,
                status: (mine && mine.status) || 'GreenLight',
                limited: !!(mine && mine.limited)
              };
            }
            queueFx({
              kind: 'hit',
              card: played,
              nick: actor,
              act: ev,
              target: victim,
              started: Date.now()
            });
          } else {
            queueFx({
              kind: ev === 'throw' ? 'throw' : 'play',
              card: played,
              nick: actor,
              act: ev,
              target: victim,
              started: Date.now()
            });
          }
          patchChannel(channel, {
            lastEvent: ev,
            last: tagVal(tags, '+card'),
            lastNick: tagVal(tags, '+nick'),
            lastAct: ev,
            target: tagVal(tags, '+target'),
            toast: playToast(ev, tagVal(tags, '+nick'), tagVal(tags, '+card'), tagVal(tags, '+target'))
          });
          break;
        case 'timeout':
          patchChannel(channel, {
            lastEvent: ev,
            toast: pick({
              fr: (tagVal(tags, '+nick') || 'Un joueur') + ' n’a pas joué à temps et est éliminé.',
              en: (tagVal(tags, '+nick') || 'A player') + ' did not play in time and is out.'
            })
          });
          break;
        case 'out':
          patchChannel(channel, {
            lastEvent: ev,
            toast: outToast(tagVal(tags, '+nick'), Number(tagVal(tags, '+km') || 0), tagVal(tags, '+why'))
          });
          break;
        case 'game_end':
          if (tagVal(tags, '+why') === 'empty') {
            clearChoice();
            heldDraw = '';
            heldHit = null;
            heldPlace = null;
            moveFx = null;
            fxQueue = [];
            setHand(channel, []);
            setChannelState(channel, Object.assign(defaultState(), {
              lastEvent: ev,
              toast: pick({ fr: 'On joue ?', en: 'Shall we play?' })
            }));
            break;
          }
          clearChoice();
          heldDraw = '';
          heldHit = null;
          heldPlace = null;
          moveFx = null;
          fxQueue = [];
          arenaPad = { top: 0, left: 0, right: 0 };
          var endHand = getHand(channel).slice();
          setHand(channel, []);
          var ended = getChannelState(channel);
          var endSecs = Number(tagVal(tags, '+secs') || 0);
          if (!endSecs && ended.playStartedAt) {
            endSecs = Math.max(0, Math.round((Date.now() - ended.playStartedAt) / 1000));
          }
          setChannelState(channel, Object.assign(defaultState(), {
            lastEvent: ev,
            winner: tagVal(tags, '+winner'),
            winKm: Number(tagVal(tags, '+km') || 0),
            endWhy: tagVal(tags, '+why') || (tagVal(tags, '+by') ? 'stop' : ''),
            endOut: tagVal(tags, '+out'),
            endOutKm: Number(tagVal(tags, '+outkm') || 0),
            endSecs: endSecs,
            endScores: endScoresFrom(tags, ended),
            endBoard: snapshotBoard(ended),
            endHand: endHand,
            toast: tagVal(tags, '+why') === 'reload'
              ? pick({
                fr: 'Le bot a redémarré. La partie a été interrompue.',
                en: 'The bot restarted. The game was interrupted.'
              })
              : endToast(tags)
          }));
          break;
        case 'feedback_ok':
          applyFeedbackResult(true, tagVal(tags, '+kind') || 'suggestion', 'ok');
          break;
        case 'cmd_err':
          if (tagVal(tags, '+name') === 'bug' || tagVal(tags, '+name') === 'suggestion') {
            applyFeedbackResult(false, tagVal(tags, '+name'), tagVal(tags, '+text') || 'unknown');
            break;
          }
          patchChannel(channel, {
            lastEvent: ev,
            toast: pick({ fr: 'Commande inconnue', en: 'Unknown command' })
          });
          break;
        default:
          break;
      }
    }

    function playToast(ev, nick, card, target) {
      var name = cardInfo(card).name;
      if (ev === 'throw') {
        return pick({ fr: (nick || '') + ' jette ' + name, en: (nick || '') + ' discards ' + name });
      }
      var text = pick({ fr: (nick || '') + ' joue ' + name, en: (nick || '') + ' plays ' + name });
      if (target) text += pick({ fr: ' sur ', en: ' on ' }) + target;
      if (DISTANCES[card]) text += ' · +' + card + ' km';
      else if (card === 'Priority' || card === 'AceDriver' || card === 'Puncture-Proof' || card === 'Tank') {
        text += pick({ fr: ' · +100 km', en: ' · +100 km' });
      }
      return text;
    }

    function outToast(nick, km, why) {
      var who = nick || pick({ fr: 'Un joueur', en: 'A player' });
      if (why === 'overshoot') {
        return pick({
          fr: who + ' a dépassé 1000 bornes' + (km ? ' (' + km + ' km)' : '') + ' et est éliminé.',
          en: who + ' went over 1000 miles' + (km ? ' (' + km + ' km)' : '') + ' and is out.'
        });
      }
      return pick({ fr: who + ' est éliminé.', en: who + ' is out.' });
    }

    function endScoresFrom(tags, prev) {
      var nicks = splitList(tagVal(tags, '+nicks'));
      var kms = String(tagVal(tags, '+kms') || '').split(',');
      var scores = [];
      if (nicks.length) {
        scores = nicks.map(function (nick, i) {
          return { nick: nick, km: Number(kms[i]) || 0, out: false };
        });
      } else {
        scores = ((prev && prev.players) || []).map(function (player) {
          return { nick: player.nick, km: Number(player.km) || 0, out: false };
        });
      }
      var outNick = tagVal(tags, '+out');
      if (outNick && !scores.some(function (row) {
        return String(row.nick || '').toLowerCase() === outNick.toLowerCase();
      })) {
        scores.push({ nick: outNick, km: Number(tagVal(tags, '+outkm') || 0), out: true });
      }
      scores.sort(function (a, b) { return (b.km || 0) - (a.km || 0); });
      return scores;
    }

    function formatSecs(secs) {
      secs = Math.max(0, Number(secs) || 0);
      var min = Math.floor(secs / 60);
      var sec = secs % 60;
      if (!min) return sec + ' s';
      return min + ' min ' + sec + ' s';
    }

    function endReason(game) {
      if (game.endWhy === 'overshoot' && game.endOut) {
        return outToast(game.endOut, game.endOutKm, 'overshoot');
      }
      if (game.endWhy === 'reload') {
        return pick({
          fr: 'Le bot a redémarré. La partie a été interrompue.',
          en: 'The bot restarted. The game was interrupted.'
        });
      }
      if (game.endWhy === 'empty') {
        return pick({ fr: 'Plus personne n’est inscrit.', en: 'Nobody is signed up anymore.' });
      }
      if (game.endWhy === 'stop') {
        return game.toast || pick({ fr: 'La partie a été arrêtée.', en: 'The game was stopped.' });
      }
      if (game.winner) {
        return pick({
          fr: game.winner + ' arrive à ' + (game.winKm || 1000) + ' km.',
          en: game.winner + ' reaches ' + (game.winKm || 1000) + ' km.'
        });
      }
      return pick({ fr: 'Personne n’a gagné.', en: 'Nobody won.' });
    }

    function iWon(game, me) {
      return !!(game && game.winner && String(game.winner).toLowerCase() === String(me || '').toLowerCase());
    }

    function sparklesHtml() {
      var spots = [
        [8, 16], [18, 72], [27, 28], [36, 84], [44, 12], [53, 64],
        [61, 22], [70, 78], [79, 34], [88, 58], [14, 46], [92, 18],
        [48, 90], [66, 8], [32, 52], [84, 88], [6, 90], [74, 48]
      ];
      return '<div class="obn-sparkles" aria-hidden="true">' + spots.map(function (spot, i) {
        return '<i style="left:' + spot[0] + '%;top:' + spot[1] + '%;animation-delay:' + ((i % 7) * 0.16) + 's"></i>';
      }).join('') + '</div>';
    }

    function snapshotBoard(game) {
      if (!game || game.phase !== 'play') return null;
      return {
        phase: 'play',
        mode: 'play',
        nicks: (game.nicks || []).slice(),
        players: (game.players || []).map(function (player) {
          return Object.assign({}, player, {
            bottes: (player.bottes || []).slice(),
            miles: (player.miles || []).slice()
          });
        }),
        turn: '',
        deck: Number(game.deck || 0),
        n: Number(game.n || 0),
        left: 0,
        deadline: 0,
        last: game.last || '',
        lastNick: game.lastNick || '',
        lastAct: game.lastAct || '',
        target: game.target || '',
        bots: (game.bots || []).slice(),
        nogr: !!game.nogr,
        over: !!game.over,
        fromdisc: !!game.fromdisc,
        discard: game.discard || '',
        awaitDraw: false
      };
    }

    function endHtml(game) {
      var me = myNick(pluginOrbit);
      var scores = (game.endScores || []).map(function (row) {
        var win = game.winner && String(row.nick || '').toLowerCase() === String(game.winner).toLowerCase();
        return '<li class="obn-end__row' + (win ? ' obn-end__row--win' : '') + (row.out ? ' obn-end__row--out' : '') + '">' +
          '<span>' + escHtml(row.nick) + (row.out ? ' · ' + escHtml(pick({ fr: 'éliminé', en: 'out' })) : '') + '</span>' +
          '<b>' + (row.km || 0) + ' km</b></li>';
      }).join('');
      return '<div class="obn-end">' +
        '<p class="obn-end__kicker">' + escHtml(pick({ fr: 'Fin de partie', en: 'Game over' })) + '</p>' +
        (game.winner
          ? '<p class="obn-idle__ask">' + escHtml(game.winner + ' ' + pick({ fr: 'gagne', en: 'wins' })) + '</p>'
          : '') +
        (game.winner && me && inGame(game.endBoard || game, me) && !iWon(game, me)
          ? '<p class="obn-end__lost">' + escHtml(pick({ fr: 'Tu as perdu.', en: 'You lost.' })) + '</p>'
          : '') +
        '<p class="obn-end__reason">' + escHtml(endReason(game)) + '</p>' +
        (game.endSecs ? '<p class="obn-end__meta">' + escHtml(pick({ fr: 'Durée', en: 'Duration' })) + ' · ' + escHtml(formatSecs(game.endSecs)) + '</p>' : '') +
        (scores ? '<ul class="obn-end__scores">' + scores + '</ul>' : '') +
        '</div>';
    }

    function endToast(tags) {
      if (tagVal(tags, '+why') === 'overshoot' && tagVal(tags, '+out')) {
        var line = outToast(tagVal(tags, '+out'), Number(tagVal(tags, '+outkm') || 0), 'overshoot');
        var winner = tagVal(tags, '+winner');
        if (winner) line += ' ' + winner + pick({ fr: ' gagne', en: ' wins' });
        return line;
      }
      var winner = tagVal(tags, '+winner');
      if (winner) return pick({ fr: winner + ' gagne', en: winner + ' wins' });
      if (tagVal(tags, '+why') === 'need2') {
        return pick({ fr: 'Il faut au moins deux joueurs.', en: 'At least two players are needed.' });
      }
      if (tagVal(tags, '+by')) {
        return pick({ fr: 'Partie arrêtée par ' + tagVal(tags, '+by'), en: 'Game stopped by ' + tagVal(tags, '+by') });
      }
      return pick({ fr: 'Partie terminée', en: 'Game over' });
    }

    function handlePrivate(tags) {
      if (tagVal(tags, KB) !== 'v1') return;
      var ev = tagVal(tags, EV);
      var chan = tagVal(tags, '+chan');
      if (!chan) return;
      settlePendingCmd(chan, ev, tags);
      if (ev === 'hand') {
        setHand(chan, splitList(tagVal(tags, '+cards')));
        return;
      }
      if (ev === 'draw') {
        var drawnCard = tagVal(tags, '+card');
        if (drawnCard) {
          heldDraw = drawnCard;
          queueFx({
            kind: 'draw',
            card: drawnCard,
            started: Date.now()
          });
          emit();
        }
        return;
      }
      if (ev === 'block') {
        var text = stripIrc(tagVal(tags, '+text'));
        urgeThrow = true;
        patchChannel(chan, { block: text, toast: text });
      }
    }

    function escapeIrcTag(val) {
      return String(val || '')
        .replace(/\\/g, '\\\\')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/;/g, '\\:')
        .replace(/ /g, '\\s');
    }

    function sendIrc(orbit, line) {
      try {
        if (orbit && orbit.irc && orbit.irc.msg) orbit.irc.msg(orbit.state.active(), line);
        else if (orbit && orbit.irc && orbit.irc.send) orbit.irc.send('PRIVMSG ' + orbit.state.active() + ' :' + line);
      } catch (e) { /* ignore */ }
    }

    function sendCmd(orbit, buffer, name, arg, retry) {
      if (!orbit || !buffer || !name) return;
      if (name !== 'sync' && !botReady(orbit, buffer)) {
        var waiting = botPresence(orbit, buffer) === 'unknown';
        patchChannel(buffer, {
          toast: waiting
            ? pick({ fr: 'Recherche du bot 1000 Bornes…', en: 'Looking for the 1000 Bornes bot…' })
            : pick({ fr: 'Le bot 1000 Bornes est absent du salon.', en: 'The 1000 Bornes bot is offline.' })
        });
        return;
      }
      var target = resolveChannelName(orbit, buffer) || buffer;
      var tags = '+kb=v1;+ev=cmd;+name=' + escapeIrcTag(name);
      if (arg != null && String(arg) !== '') tags += ';+arg=' + escapeIrcTag(arg);
      if (name !== 'sync' && !retry) markPendingCmd(orbit, buffer, name, arg);
      try {
        if (orbit.irc && orbit.irc.send) {
          orbit.irc.send('@' + tags + ' TAGMSG ' + target);
          return;
        }
      } catch (e) { /* ignore */ }
      var fallback = {
        go: '!go',
        start: '!start',
        solo: '!solo',
        play: '!j ' + (arg || ''),
        throw: '!jeter ' + (arg || ''),
        abandon: '!abandon',
        stop: '!stop',
        sync: ''
      };
      if (fallback[name]) sendIrc(orbit, fallback[name]);
      else if (name !== 'sync') clearPendingCmd(buffer);
    }

    function requestSync(orbit, buffer) {
      if (!botReady(orbit, buffer)) return;
      var key = normChan(resolveChannelName(orbit, buffer) || buffer);
      var now = Date.now();
      if (syncAt[key] && now - syncAt[key] < 2500) return;
      syncAt[key] = now;
      syncWait[key] = now;
      sendCmd(orbit, buffer, 'sync');
      setTimeout(function () {
        if (syncWait[key] !== now) return;
        delete syncWait[key];
        if (!botReady(orbit, buffer)) return;
        patchChannel(buffer, {
          toast: pick({
            fr: 'Le bot n’a pas renvoyé l’état de la partie.',
            en: 'The bot did not send the game state back.'
          })
        });
      }, 4000);
    }

    function markSyncDone(channel) {
      var key = normChan(channel);
      delete syncWait[key];
    }

    function recoverGame(orbit, buffer) {
      if (!buffer || !isBornesChannel(orbit, buffer)) return;
      requestSync(orbit, buffer);
    }

    function phaseBadge(game) {
      if (game.phase === 'join') return pick({ fr: 'Inscription', en: 'Join' });
      if (game.phase === 'play') return pick({ fr: 'Partie', en: 'Game' });
      return pick({ fr: 'En attente', en: 'Idle' });
    }

    function viewBtns(mode) {
      var layoutAct = mode === VIEW_SPLIT ? 'view-full' : 'view-split';
      var layoutIcon = mode === VIEW_SPLIT ? 'full' : 'split';
      var layoutTitle = mode === VIEW_SPLIT
        ? pick({ fr: 'Jeu en plein écran', en: 'Fullscreen game' })
        : pick({ fr: 'Jeu + tchat', en: 'Game + chat' });
      var paneAct = mode === VIEW_CHAT ? 'view-full' : 'view-chat';
      var paneIcon = mode === VIEW_CHAT ? 'game' : 'chat';
      var paneTitle = mode === VIEW_CHAT
        ? pick({ fr: 'Afficher le jeu', en: 'Show game' })
        : pick({ fr: 'Afficher le tchat', en: 'Show chat' });
      var chatBtn = '<button type="button" class="obn-head__btn' + (mode === VIEW_CHAT ? ' obn-head__btn--on' : '') +
          (mode !== VIEW_CHAT && chatUnread ? ' obn-head__btn--ping' : '') +
          '" data-act="' + paneAct + '" title="' + escHtml(paneTitle) + '">' + iconSvg(paneIcon) +
          (mode !== VIEW_CHAT && chatUnread ? '<span class="obn-head__unread">' +
            (chatUnread > 99 ? '99+' : String(chatUnread)) + '</span>' : '') +
          '</button>';
      return '<div class="obn-head__actions">' +
        '<button type="button" class="obn-head__btn obn-head__desk" data-act="help" title="' +
          escHtml(pick({ fr: 'Aide', en: 'Help' })) + '">?</button>' +
        '<button type="button" class="obn-head__btn obn-head__desk" data-act="suggest" title="' +
          escHtml(pick({ fr: 'Proposer une amélioration', en: 'Suggest an improvement' })) + '">💡</button>' +
        '<button type="button" class="obn-head__btn obn-head__desk" data-act="bug" title="' +
          escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '">🐞</button>' +
        '<button type="button" class="obn-head__btn obn-head__desk" data-act="rules" title="' +
          escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '">' + iconSvg('rules') + '</button>' +
        '<button type="button" class="obn-head__btn obn-head__desk" data-act="settings" title="' +
          escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '">' + iconSvg('gear') + '</button>' +
        '<button type="button" class="obn-head__btn obn-head__desk' + (mode === VIEW_SPLIT ? ' obn-head__btn--on' : '') +
          '" data-act="' + layoutAct + '" title="' + escHtml(layoutTitle) + '">' + iconSvg(layoutIcon) + '</button>' +
        chatBtn +
        '<button type="button" class="obn-head__btn obn-head__more' + (headMenuOpen ? ' obn-head__btn--on' : '') +
          '" data-act="head-menu" aria-expanded="' + (headMenuOpen ? 'true' : 'false') + '" title="' +
          escHtml(pick({ fr: 'Menu', en: 'Menu' })) + '">⋯</button>' +
        '</div>' +
        (headMenuOpen
          ? '<div class="obn-head__menu" role="menu">' +
            '<button type="button" role="menuitem" data-act="help">? ' + escHtml(pick({ fr: 'Aide', en: 'Help' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="suggest">💡 ' + escHtml(pick({ fr: 'Proposer une amélioration', en: 'Suggest an improvement' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="bug">🐞 ' + escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="rules">' + iconSvg('rules') + ' ' + escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="settings">' + iconSvg('gear') + ' ' + escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="' + layoutAct + '">' + iconSvg(layoutIcon) + ' ' + escHtml(layoutTitle) + '</button>' +
            '</div>'
          : '');
    }

    function svgCard(inner) {
      return '<svg viewBox="0 0 100 140" aria-hidden="true">' + inner + '</svg>';
    }

    function cardFont() {
      return 'font-family="Arial Black, Impact, sans-serif"';
    }

    function cardTitles(top, fill) {
      var safe = escHtml(top);
      var size = safe.length > 14 ? '5.4' : '6.6';
      return '<text x="50" y="12" text-anchor="middle" fill="' + fill + '" font-size="' + size + '" font-weight="800" ' + cardFont() + '>' + safe + '</text>' +
        '<g transform="rotate(180 50 70)"><text x="50" y="12" text-anchor="middle" fill="' + fill + '" font-size="' + size + '" font-weight="800" ' + cardFont() + '>' + safe + '</text></g>';
    }

    function roadCar(fill, x, y, scale) {
      return '<g transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
        '<path d="M10 12 H36 L32 4 H16 Z" fill="#e0f2fe" stroke="#0f172a" stroke-width="1"/>' +
        '<path d="M4 12 H42 V20 H4 Z" fill="' + fill + '" stroke="#0f172a" stroke-width="1"/>' +
        '<circle cx="13" cy="21" r="3.4" fill="#111827"/>' +
        '<circle cx="33" cy="21" r="3.4" fill="#111827"/>' +
        '<circle cx="13" cy="21" r="1.3" fill="#e5e7eb"/>' +
        '<circle cx="33" cy="21" r="1.3" fill="#e5e7eb"/>' +
        '</g>';
    }

    function mileVehicle(id) {
      if (id === '25') {
        return '<g transform="translate(24 34)">' +
          '<circle cx="10" cy="22" r="7" fill="none" stroke="#1d4ed8" stroke-width="2.4"/>' +
          '<circle cx="34" cy="22" r="7" fill="none" stroke="#1d4ed8" stroke-width="2.4"/>' +
          '<path d="M10 22 L20 10 H30 L34 22 M20 10 L16 4 H24" fill="none" stroke="#1e3a8a" stroke-width="2.2"/>' +
          '</g>';
      }
      if (id === '50') {
        return roadCar('#dc2626', 24, 32, 1.15);
      }
      if (id === '75') {
        return '<g transform="translate(20 30)">' +
          '<rect x="4" y="8" width="46" height="16" rx="3" fill="#111827"/>' +
          '<rect x="10" y="2" width="22" height="10" rx="2" fill="#e5e7eb"/>' +
          '<circle cx="14" cy="26" r="4" fill="#111827"/>' +
          '<circle cx="40" cy="26" r="4" fill="#111827"/>' +
          '</g>';
      }
      if (id === '100') {
        return roadCar('#1d4ed8', 22, 30, 1.25);
      }
      return '<g transform="translate(18 28)">' +
        '<path d="M6 18 H52 L46 8 H18 Z" fill="#fecaca" stroke="#7f1d1d" stroke-width="1"/>' +
        '<path d="M2 18 H58 V26 H2 Z" fill="#dc2626"/>' +
        '<path d="M48 10 L62 6 L56 16 Z" fill="#991b1b"/>' +
        '<circle cx="14" cy="28" r="4.2" fill="#111827"/>' +
        '<circle cx="44" cy="28" r="4.2" fill="#111827"/>' +
        '</g>';
    }

    function mileScene(id) {
      var pal = {
        '25': { sky: '#dbeafe', hill: '#86efac', road: '#78716c', ink: '#1d4ed8' },
        '50': { sky: '#fee2e2', hill: '#fde68a', road: '#57534e', ink: '#dc2626' },
        '75': { sky: '#f3f4f6', hill: '#bef264', road: '#44403c', ink: '#111827' },
        '100': { sky: '#dbeafe', hill: '#93c5fd', road: '#334155', ink: '#1d4ed8' },
        '200': { sky: '#fef3c7', hill: '#fda4af', road: '#1f2937', ink: '#1d4ed8' }
      }[id] || { sky: '#e5e7eb', hill: '#86efac', road: '#44403c', ink: '#111827' };
      return '<rect width="100" height="70" fill="' + pal.sky + '"/>' +
        '<circle cx="82" cy="16" r="7" fill="#fde68a"/>' +
        '<ellipse cx="16" cy="48" rx="28" ry="16" fill="' + pal.hill + '"/>' +
        '<ellipse cx="86" cy="50" rx="30" ry="18" fill="' + pal.hill + '"/>' +
        '<rect y="52" width="100" height="18" fill="' + pal.road + '"/>' +
        '<path d="M6 61 H94" stroke="#f8fafc" stroke-width="1.6" stroke-dasharray="7 5"/>' +
        mileVehicle(id) +
        '<text x="6" y="12" fill="' + pal.ink + '" font-size="8" font-weight="800" ' + cardFont() + '>' + escHtml(id) + '</text>';
    }

    function mileNumber(id) {
      if (id === '100') {
        return '<text x="40" y="118" text-anchor="middle" font-size="42" font-weight="800" ' + cardFont() + '>' +
          '<tspan fill="#dc2626">1</tspan><tspan fill="#1d4ed8">00</tspan></text>' +
          '<text x="80" y="116" fill="#1d4ed8" font-size="9" font-weight="800" ' + cardFont() + '>km</text>';
      }
      if (id === '200') {
        return '<text x="40" y="118" text-anchor="middle" font-size="42" font-weight="800" ' + cardFont() + '>' +
          '<tspan fill="#1d4ed8">2</tspan><tspan fill="#dc2626">00</tspan></text>' +
          '<text x="80" y="116" fill="#dc2626" font-size="9" font-weight="800" ' + cardFont() + '>km</text>';
      }
      var ink = id === '25' ? '#1d4ed8' : (id === '75' ? '#111827' : '#dc2626');
      return '<text x="40" y="118" text-anchor="middle" fill="' + ink + '" font-size="46" font-weight="800" ' + cardFont() + '>' + escHtml(id) + '</text>' +
        '<text x="78" y="116" fill="' + ink + '" font-size="9" font-weight="800" ' + cardFont() + '>km</text>';
    }

    function lightFace(go) {
      var ink = go ? '#15803d' : '#b91c1c';
      var title = go ? 'FEU VERT' : 'FEU ROUGE';
      var disc = go ? '#16a34a' : '#dc2626';
      return cardTitles(title, ink) +
        '<circle cx="32" cy="70" r="20" fill="' + disc + '"/>' +
        '<text x="32" y="74" text-anchor="middle" fill="#fff" font-size="7.5" font-weight="800" ' + cardFont() + '>' + (go ? 'GO' : 'STOP') + '</text>' +
        '<rect x="62" y="32" width="22" height="62" rx="7" fill="#1f2937"/>' +
        '<circle cx="73" cy="46" r="6.5" fill="' + (go ? '#450a0a' : '#ef4444') + '"/>' +
        '<circle cx="73" cy="63" r="6.5" fill="#a16207"/>' +
        '<circle cx="73" cy="80" r="6.5" fill="' + (go ? '#22c55e' : '#14532d') + '"/>' +
        '<rect x="70" y="94" width="6" height="10" fill="#374151"/>';
    }

    function limitFace(end) {
      var ink = end ? '#15803d' : '#b91c1c';
      return cardTitles(end ? 'FIN DE LIMITE' : 'LIMITE DE VITESSE', ink) +
        '<rect x="16" y="22" width="30" height="14" rx="2" fill="' + (end ? '#86efac' : '#fecaca') + '"/>' +
        '<rect x="54" y="22" width="30" height="14" rx="2" fill="' + (end ? '#bbf7d0' : '#bfdbfe') + '"/>' +
        '<circle cx="50" cy="72" r="26" fill="#fff" stroke="' + (end ? '#64748b' : '#dc2626') + '" stroke-width="6"/>' +
        '<text x="50" y="80" text-anchor="middle" fill="#111827" font-size="22" font-weight="800" ' + cardFont() + '>50</text>' +
        (end ? '<path d="M30 92 L70 52" stroke="#111827" stroke-width="4.5"/>' : '');
    }

    function pumpFace(kind) {
      var ink = kind === 'OutGas' ? '#b91c1c' : '#1d4ed8';
      var title = kind === 'OutGas' ? 'PANNE D’ESSENCE' : 'ESSENCE';
      return cardTitles(title, ink) +
        '<rect x="18" y="28" width="30" height="48" rx="4" fill="' + ink + '"/>' +
        '<rect x="24" y="34" width="18" height="14" rx="2" fill="#fff"/>' +
        '<rect x="27" y="54" width="12" height="10" rx="1" fill="' + (kind === 'OutGas' ? '#fecaca' : '#fde68a') + '"/>' +
        (kind === 'OutGas' ? '<path d="M28 56 L38 62" stroke="#7f1d1d" stroke-width="2"/>' : '') +
        '<path d="M48 42 H60 Q68 42 68 52 V70" fill="none" stroke="' + ink + '" stroke-width="3"/>' +
        '<rect x="64" y="68" width="8" height="7" rx="1" fill="' + ink + '"/>' +
        roadCar(kind === 'OutGas' ? '#1d4ed8' : '#65a30d', 26, 86, 1.05);
    }

    function tireFace(kind) {
      var ink = kind === 'Flat' ? '#b91c1c' : '#1d4ed8';
      var title = kind === 'Flat' ? 'CREVÉ' : (kind === 'Puncture-Proof' ? 'INCREVABLE' : 'ROUE DE SECOURS');
      if (kind === 'Flat') {
        return cardTitles(title, ink) +
          '<path d="M18 92 Q22 62 50 58 Q78 62 82 92 Q78 104 50 106 Q22 104 18 92 Z" fill="#111827"/>' +
          '<path d="M28 90 Q32 70 50 68 Q68 70 72 90" fill="none" stroke="#4b5563" stroke-width="5"/>' +
          '<ellipse cx="50" cy="86" rx="14" ry="8" fill="#e5e7eb"/>' +
          '<circle cx="50" cy="86" r="4" fill="#111827"/>' +
          '<path d="M38 74 L62 96" stroke="#dc2626" stroke-width="3.2"/>' +
          '<path d="M30 98 H70" stroke="#9ca3af" stroke-width="2"/>';
      }
      return (kind === 'Puncture-Proof' ? '' : cardTitles(title, ink)) +
        '<circle cx="50" cy="72" r="28" fill="#111827"/>' +
        '<circle cx="50" cy="72" r="20" fill="#1e3a8a"/>' +
        '<circle cx="50" cy="72" r="12" fill="#e5e7eb"/>' +
        '<circle cx="50" cy="72" r="4.5" fill="#111827"/>' +
        '<path d="M50 44 V53 M50 91 V100 M22 72 H31 M69 72 H78" stroke="#93c5fd" stroke-width="2.6"/>';
    }

    function carFace(repair) {
      if (repair) {
        return cardTitles('RÉPARATIONS', '#15803d') +
          roadCar('#2563eb', 24, 78, 1.15) +
          '<path d="M24 40 L42 60" stroke="#166534" stroke-width="4.5"/>' +
          '<circle cx="22" cy="36" r="7" fill="none" stroke="#166534" stroke-width="3.2"/>' +
          '<path d="M76 38 L62 58" stroke="#ca8a04" stroke-width="4.5"/>' +
          '<rect x="72" y="32" width="12" height="8" rx="1" fill="#ca8a04"/>';
      }
      return cardTitles('ACCIDENT', '#b91c1c') +
        '<g transform="translate(2 40) rotate(-12 24 16)">' + roadCar('#2563eb', 0, 0, 1.05) + '</g>' +
        '<g transform="translate(46 68) rotate(14 24 16)">' + roadCar('#dc2626', 0, 0, 1.05) + '</g>' +
        '<path d="M44 58 L52 68 L46 70 L56 82" fill="none" stroke="#f59e0b" stroke-width="3"/>';
    }

    function botteBand() {
      return '<rect width="100" height="140" fill="#f8fafc"/>' +
        '<rect y="0" width="100" height="18" fill="#f8fafc"/>' +
        '<polygon points="0,40 100,18 100,100 0,122" fill="#16a34a"/>' +
        '<rect y="122" width="100" height="18" fill="#f8fafc"/>';
    }

    function botteTitles(top) {
      var safe = escHtml(top);
      var size = safe.length > 12 ? '5.2' : '6.4';
      return '<text x="50" y="13" text-anchor="middle" fill="#14532d" font-size="' + size + '" font-weight="800" ' + cardFont() + '>' + safe + '</text>' +
        '<g transform="rotate(180 50 70)"><text x="50" y="13" text-anchor="middle" fill="#14532d" font-size="' + size + '" font-weight="800" ' + cardFont() + '>' + safe + '</text></g>';
    }

    function cardArt(id) {
      if (DISTANCES[id]) {
        return svgCard(
          '<rect width="100" height="140" fill="#fff"/>' +
          mileScene(id) +
          mileNumber(id)
        );
      }
      if (id === 'RedLight' || id === 'GreenLight') {
        return svgCard('<rect width="100" height="140" fill="#fff"/>' + lightFace(id === 'GreenLight'));
      }
      if (id === 'MaxSpeed' || id === 'EndMaxSpeed') {
        return svgCard('<rect width="100" height="140" fill="#fff"/>' + limitFace(id === 'EndMaxSpeed'));
      }
      if (id === 'OutGas' || id === 'Gas') {
        return svgCard('<rect width="100" height="140" fill="#fff"/>' + pumpFace(id));
      }
      if (id === 'Flat' || id === 'SpareWheel') {
        return svgCard('<rect width="100" height="140" fill="#fff"/>' + tireFace(id));
      }
      if (id === 'Accident' || id === 'Repairing') {
        return svgCard('<rect width="100" height="140" fill="#fff"/>' + carFace(id === 'Repairing'));
      }
      if (id === 'Priority') {
        return svgCard(
          botteBand() + botteTitles('PRIORITAIRE') +
          roadCar('#dc2626', 22, 58, 1.2) +
          '<rect x="74" y="52" width="12" height="34" rx="3" fill="#14532d"/>' +
          '<circle cx="80" cy="62" r="3" fill="#fecaca"/>' +
          '<circle cx="80" cy="76" r="3" fill="#86efac"/>'
        );
      }
      if (id === 'Tank') {
        return svgCard(
          botteBand() + botteTitles('CITERNE') +
          '<rect x="16" y="60" width="54" height="26" rx="12" fill="#2563eb"/>' +
          '<rect x="66" y="66" width="18" height="18" rx="2" fill="#1d4ed8"/>' +
          '<circle cx="32" cy="90" r="6" fill="#111827"/>' +
          '<circle cx="60" cy="90" r="6" fill="#111827"/>' +
          '<rect x="26" y="66" width="18" height="8" rx="1" fill="#dbeafe"/>'
        );
      }
      if (id === 'Puncture-Proof') {
        return svgCard(
          botteBand() + botteTitles('INCREVABLE') +
          '<circle cx="50" cy="74" r="26" fill="#111827"/>' +
          '<circle cx="50" cy="74" r="16" fill="#e5e7eb"/>' +
          '<circle cx="50" cy="74" r="5" fill="#111827"/>' +
          '<path d="M34 58 L66 90" stroke="#f8fafc" stroke-width="3"/>' +
          '<circle cx="68" cy="54" r="7" fill="#f8fafc"/>' +
          '<path d="M64 54 H72 M68 50 V58" stroke="#16a34a" stroke-width="2"/>'
        );
      }
      if (id === 'AceDriver') {
        return svgCard(
          botteBand() + botteTitles('AS DU VOLANT') +
          '<circle cx="50" cy="74" r="26" fill="none" stroke="#f8fafc" stroke-width="6"/>' +
          '<circle cx="50" cy="74" r="7" fill="#f8fafc"/>' +
          '<path d="M50 48 V66 M50 82 V100 M24 74 H42 M58 74 H76" stroke="#f8fafc" stroke-width="4.5"/>'
        );
      }
      return svgCard('<rect width="100" height="140" fill="#fff"/><circle cx="50" cy="70" r="16" fill="#94a3b8"/>');
    }

    function cardBackArt() {
      return svgCard(
        '<rect width="100" height="140" fill="#b91c1c"/>' +
        '<rect x="6" y="6" width="88" height="128" rx="5" fill="#fff7e6"/>' +
        '<rect x="11" y="11" width="78" height="118" rx="4" fill="none" stroke="#b91c1c" stroke-width="2"/>' +
        '<text x="50" y="68" text-anchor="middle" fill="#b91c1c" font-size="22" font-weight="800" ' + cardFont() + '>1000</text>' +
        '<text x="50" y="86" text-anchor="middle" fill="#9a3412" font-size="11" font-weight="800" ' + cardFont() + '>BORNES</text>'
      );
    }

    function bannerLabel(id, info) {
      if (info.kind === 'km') return pick({ fr: 'Étape', en: 'Miles' });
      if (info.kind === 'go') return pick({ fr: 'Parade', en: 'Remedy' });
      if (info.kind === 'stop') return pick({ fr: 'Attaque', en: 'Hazard' });
      if (info.kind === 'botte') return pick({ fr: 'Botte', en: 'Safety' });
      return '';
    }

    function cardHtml(id, opts) {
      opts = opts || {};
      if (opts.back) {
        var backCls = 'obn-card obn-card--back' + (opts.hero ? ' obn-card--hero' : '') +
          (opts.playable ? ' obn-card--play' : '');
        var backInner = '<span class="obn-card__art">' + cardBackArt() + '</span>';
        if (opts.act) {
          return '<button type="button" class="' + backCls + '" data-act="' + opts.act +
            '" title="' + escHtml(pick({ fr: 'Pioche', en: 'Draw' })) + '">' + backInner + '</button>';
        }
        return '<div class="' + backCls + '" aria-hidden="true">' + backInner + '</div>';
      }
      var info = cardInfo(id);
      var cls = 'obn-card obn-card--' + info.kind + (opts.hero ? ' obn-card--hero' : '');
      if (opts.playable) cls += ' obn-card--play';
      if (opts.dim) cls += ' obn-card--dim';
      if (opts.selected) cls += ' obn-card--on';
      var inner = '<span class="obn-card__art">' + cardArt(id) + '</span>';
      if (opts.act) {
        return '<button type="button" class="' + cls + '" data-act="' + opts.act + '" data-card="' +
          escHtml(id) + '"' + (opts.index == null ? '' : ' data-index="' + opts.index + '"') +
          (opts.drag ? ' draggable="true"' : '') +
          ' title="' + escHtml(info.name) + '">' + inner + '</button>';
      }
      return '<div class="' + cls + '" title="' + escHtml(info.name) + '">' + inner + '</div>';
    }

    function kindLabel(kind) {
      if (kind === 'km') return 'km';
      if (kind === 'go') return pick({ fr: 'parade', en: 'remedy' });
      if (kind === 'stop') return pick({ fr: 'attaque', en: 'hazard' });
      if (kind === 'botte') return 'botte';
      return '';
    }

    function seatSlots(n) {
      if (n <= 1) return ['top'];
      if (n === 2) return ['left', 'right'];
      if (n === 3) return ['left', 'top', 'right'];
      if (n === 4) return ['left', 'tl', 'tr', 'right'];
      return ['left', 'tl', 'top', 'tr', 'right'];
    }

    function othersFromMe(game, me) {
      var rows = (game && game.players) || [];
      var meKey = String(me || '').toLowerCase();
      var mine = rows.some(function (p) { return String(p.nick || '').toLowerCase() === meKey; });
      if (!mine) return rows.slice();
      return rows.filter(function (p) { return String(p.nick || '').toLowerCase() !== meKey; });
    }

    function meterHtml(km) {
      var n = Math.max(0, Number(km) || 0);
      var pct = Math.min(100, n / 10);
      return '<div class="obn-meter" title="' + n + ' / 1000 km">' +
        '<span style="width:' + pct + '%"></span><b>' + n + ' km</b></div>';
    }

    function milesHtml(player) {
      var miles = (player && player.miles) || [];
      var last = miles.length ? miles[miles.length - 1] : '';
      var face = last
        ? cardHtml(last)
        : '<div class="obn-card obn-card--empty" aria-hidden="true"></div>';
      return '<div class="obn-tableau__pile obn-tableau__pile--pts"><small>' +
        escHtml(pick({ fr: 'Points', en: 'Miles' })) +
        (miles.length ? ' · ' + miles.length : '') + '</small>' + face + '</div>';
    }

    function tableauHtml(player) {
      var battle = player.status || 'RedLight';
      var piles = milesHtml(player) +
        '<div class="obn-tableau__pile"><small>' +
        escHtml(pick({ fr: 'Bataille', en: 'Battle' })) + '</small>' +
        cardHtml(battle) + '</div>';
      if (player.limited) {
        piles += '<div class="obn-tableau__pile"><small>' +
          escHtml(pick({ fr: 'Vitesse', en: 'Speed' })) + '</small>' +
          cardHtml('MaxSpeed') + '</div>';
      }
      (player.bottes || []).forEach(function (botte) {
        piles += '<div class="obn-tableau__pile"><small>' +
          escHtml(pick({ fr: 'Botte', en: 'Safety' })) + '</small>' +
          cardHtml(botte) + '</div>';
      });
      return '<div class="obn-tableau">' + piles + '</div>';
    }

    function playerCardHtml(player, opts) {
      opts = opts || {};
      return '<article class="obn-seat' + (opts.turn ? ' obn-seat--turn' : '') + (opts.me ? ' obn-seat--me' : '') +
        (opts.seat ? ' obn-seat--' + opts.seat : '') +
        (opts.target ? ' obn-seat--pick' : '') + '"' +
        ' data-nick="' + escHtml(player.nick) + '"' +
        (opts.target
          ? ' data-act="target" role="button" tabindex="0" title="' +
            escHtml(pick({ fr: 'Attaquer ', en: 'Attack ' }) + player.nick) + '"'
          : '') + '>' +
        '<header><strong>' + escHtml(player.nick) +
        (opts.ai ? ' <span class="obn-ai">' + escHtml(pick({ fr: 'IA', en: 'AI' })) + '</span>' : '') +
        '</strong>' +
        (opts.target
          ? '<em class="obn-seat__aim">' + escHtml(pick({ fr: 'Cible', en: 'Target' })) + '</em>'
          : (opts.turn ? '<em>' + escHtml(pick({ fr: 'à jouer', en: 'to play' })) + '</em>' : '')) +
        '<span>' + (player.count || 0) + ' ' + escHtml(pick({ fr: 'cartes', en: 'cards' })) + '</span></header>' +
        meterHtml(player.km) +
        '<p>' + escHtml(statusLabel(player.status)) +
        (player.limited ? ' · ' + escHtml(pick({ fr: 'limité 50', en: 'limited 50' })) : '') +
        '</p>' +
        tableauHtml(player) +
        '</article>';
    }

    function offlineHtml(presence) {
      if (presence === 'unknown') {
        return '<div class="obn-idle obn-offline" role="status">' +
          '<div class="obn-idle__logo">1000</div>' +
          '<p>' + escHtml(pick({ fr: 'Connexion au jeu…', en: 'Connecting to the game…' })) + '</p>' +
          '<p class="obn-offline__txt">' + escHtml(pick({
            fr: 'Recherche du bot 1000 Bornes dans le salon…',
            en: 'Looking for the 1000 Bornes bot in the channel…'
          })) + '</p></div>';
      }
      return '<div class="obn-idle obn-offline" role="status">' +
        '<div class="obn-idle__logo">1000</div>' +
        '<span class="obn-offline__badge">' + escHtml(pick({ fr: 'Bot absent', en: 'Bot offline' })) + '</span>' +
        '<p>' + escHtml(pick({
          fr: 'Le jeu n’est pas disponible actuellement',
          en: 'The game is not available right now'
        })) + '</p>' +
        '<p class="obn-offline__txt">' + escHtml(pick({
          fr: 'Le bot 1000 Bornes n’est pas dans le salon. La partie reprendra quand il sera reconnecté.',
          en: 'The 1000 Bornes bot is not in the channel. The game will resume when it reconnects.'
        })) + '</p></div>';
    }

    function brandCreditHtml() {
      return '<div class="obn-by">' +
        '<span class="obn-by__par">' + escHtml(pick({ fr: 'par', en: 'by' })) + '</span>' +
        '<span class="obn-by__logo">' +
          '<img src="/app/plugins/third/orbit-bornes/assets/logo-mark.png" alt="">' +
          '<span class="obn-by__name">EntreNous</span>' +
          '<span class="obn-by__chat">.chat</span>' +
        '</span></div>';
    }

    function modalHtml(orbit, game) {
      if (!modalKind) return '';
      var body = '';
      if (modalKind === 'help') {
        body = '<h3>' + escHtml(pick({ fr: 'Aide 1000 Bornes', en: '1000 Bornes help' })) + '</h3>' +
          '<ul class="obn-modal__list">' +
          '<li><b>Lancer</b> — bouton ou <code>!go</code> : le premier joueur est inscrit et le chrono démarre</li>' +
          '<li><b>Rejoindre</b> — d’autres joueurs peuvent s’inscrire avant la fin du chrono</li>' +
          '<li><b>Jouer sans attendre contre IA</b> — si tu es seul, la partie part tout de suite contre l’IA</li>' +
          '<li><b>Lancer maintenant</b> — avec au moins deux joueurs, seul celui qui a lancé la partie peut démarrer sans attendre</li>' +
          '<li><b>Pendant une partie</b> — un joueur arrivé sur le salon peut s’inscrire pour la suivante, et voit le temps déjà joué</li>' +
          '<li><b>Jouer</b> — clique une carte pour la sélectionner, puis reclique-la pour la jouer. Une attaque se glisse sur le joueur visé, ou se clique puis se pose sur lui</li>' +
          '<li><b>Jeter</b> — glisse la carte sur la défausse, ou clique Jeter. Une carte jouée va sur un tapis, pas dans la défausse</li>' +
          '<li><b>Pioche</b> — au début du tour, la carte du talon arrive toute seule. Si l’option défausse est active et qu’une carte y est posée, choisis le talon ou la défausse</li>' +
          '<li><code>!abandon</code> pour quitter · ops : <code>!stop</code></li>' +
          '<li>💡 propose une amélioration · 🐞 signale un bug. Le message part à l’équipe, pas dans le tchat.</li>' +
          '</ul>';
      } else if (modalKind === 'rules') {
        body = '<h3>' + escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '</h3>' +
          '<ul class="obn-modal__list">' +
          '<li>' + escHtml(shownRules(orbit, game).over
            ? pick({
              fr: 'Le but est d’atteindre 1000 km. Dépasser 1000 fait aussi gagner. S’il n’y a qu’un joueur, une IA peut prendre la place du second.',
              en: 'The goal is to reach 1000 km. Going over 1000 also wins. If only one player joins, an AI can take the second seat.'
            })
            : pick({
              fr: 'Le but est d’atteindre exactement 1000 km. Au-delà, le joueur est éliminé. S’il n’y a qu’un joueur, une IA peut prendre la place du second.',
              en: 'The goal is exactly 1000 km. Going over eliminates the player. If only one player joins, an AI can take the second seat.'
            })) + '</li>' +
          '<li>' + escHtml(shownRules(orbit, game).fromdisc
            ? pick({
              fr: 'Au début du tour, on pioche le talon, sauf si une carte est en défausse : alors on choisit le talon ou cette carte. Ensuite on joue une carte, ou on en jette une.',
              en: 'At the start of the turn the deck draw is automatic, unless a card is on the discard pile: then choose the deck or that card. Then play a card, or throw one.'
            })
            : pick({
              fr: 'Au début du tour, la pioche du talon est automatique. Ensuite on joue une carte, ou on en jette une. Les cartes jouées restent sur les tapis ; seules les cartes jetées vont à la défausse.',
              en: 'At the start of the turn the deck draw is automatic. Then play a card, or throw one. Played cards stay on the mats; only thrown cards go to the discard pile.'
            })) + '</li>' +
          '<li>Pour avancer, il faut être en feu vert. On part en feu rouge : il faut d’abord poser un feu vert.</li>' +
          '<li>Feu rouge, accident, crevaison et panne ne visent qu’un joueur déjà en feu vert, et seulement s’il n’a pas la botte correspondante déjà posée.</li>' +
          '<li>La limite 50 peut viser n’importe quel adversaire pas encore limité. Tant qu’elle est posée, 75, 100 et 200 sont refusés.</li>' +
          '<li>' + escHtml(shownRules(orbit, game).nogr
            ? pick({
              fr: 'Après accident, crevaison ou panne, la parade suffit : on repart sans reposer de feu vert. Le feu rouge se lève avec un feu vert.',
              en: 'After an accident, puncture or empty tank, the remedy is enough: you restart without a green light. A red light still needs a green light.'
            })
            : pick({
              fr: 'Après accident, crevaison ou panne : d’abord la parade, puis un feu vert. Le feu rouge se lève directement avec un feu vert.',
              en: 'After an accident, puncture or empty tank: first the remedy, then a green light. A red light is lifted directly with a green light.'
            })) + '</li>' +
          '<li>Une botte se pose à tout moment : +100 km, et elle reste visible. En main, elle peut contrer l’attaque : coup fourré, bonus, puis le joueur saute son prochain tour.</li>' +
          '<li>Prioritaire posée : plus de feu rouge ni de limite, et on repart sans reposer de feu vert.</li>' +
          '</ul>';
      } else if (modalKind === 'settings') {
        var size = cardSize(orbit);
        var hints = hintsOn(orbit);
        var rules = game && game.phase === 'play'
          ? { nogr: !!game.nnogr, over: !!game.nover, fromdisc: !!game.nfromdisc }
          : shownRules(orbit, game);
        var live = game && (game.phase === 'join' || game.phase === 'play');
        var canEditRules = !game || game.phase === 'idle' ||
          (game.phase === 'join' && isStarter(orbit, game)) ||
          (game.phase === 'play' && isNextStarter(orbit, game));
        body = '<h3>' + escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '</h3>' +
          '<div class="obn-set">' +
          '<div class="obn-set__row"><span>' + escHtml(pick({ fr: 'Taille des cartes', en: 'Card size' })) + '</span>' +
          '<div class="obn-set__opts">' +
          '<button type="button" class="obn-btn ghost' + (size === 'normal' ? ' obn-btn--on' : '') + '" data-act="card-normal">Normal</button>' +
          '<button type="button" class="obn-btn ghost' + (size === 'large' ? ' obn-btn--on' : '') + '" data-act="card-large">Grandes</button>' +
          '</div></div>' +
          '<div class="obn-set__row"><span>' + escHtml(pick({ fr: 'Surligner les cartes jouables', en: 'Highlight playable cards' })) + '</span>' +
          '<button type="button" class="obn-btn ghost' + (hints ? ' obn-btn--on' : '') + '" data-act="toggle-hints">' +
          (hints ? 'Oui' : 'Non') + '</button></div>' +
          '<div class="obn-set__row"><span>' + escHtml(pick({
            fr: 'Feu vert après une parade',
            en: 'Green light after a remedy'
          })) + '</span>' +
          '<button type="button" class="obn-btn ghost' + (!rules.nogr ? ' obn-btn--on' : '') + '" data-act="rule-nogr"' +
          (canEditRules ? '' : ' disabled') + '>' +
          escHtml(!rules.nogr
            ? pick({ fr: 'Demandé', en: 'Required' })
            : pick({ fr: 'Pas demandé', en: 'Not required' })) + '</button></div>' +
          '<div class="obn-set__row"><span>' + escHtml(pick({
            fr: 'Dépasser 1000 km',
            en: 'Go over 1000 km'
          })) + '</span>' +
          '<button type="button" class="obn-btn ghost' + (rules.over ? ' obn-btn--on' : '') + '" data-act="rule-over"' +
          (canEditRules ? '' : ' disabled') + '>' +
          escHtml(rules.over
            ? pick({ fr: 'Gagne', en: 'Wins' })
            : pick({ fr: 'Élimine', en: 'Out' })) + '</button></div>' +
          '<div class="obn-set__row"><span>' + escHtml(pick({
            fr: 'Piocher dans la défausse',
            en: 'Draw from the discard pile'
          })) + '</span>' +
          '<button type="button" class="obn-btn ghost' + (rules.fromdisc ? ' obn-btn--on' : '') + '" data-act="rule-fromdisc"' +
          (canEditRules ? '' : ' disabled') + '>' +
          escHtml(rules.fromdisc
            ? pick({ fr: 'Autorisé', en: 'Allowed' })
            : pick({ fr: 'Interdit', en: 'Off' })) + '</button></div>' +
          (live && game.phase === 'play'
            ? '<p class="obn-hint">' + escHtml(canEditRules
              ? pick({
                fr: 'Ces règles s’appliqueront à la prochaine partie.',
                en: 'These rules will apply to the next game.'
              })
              : pick({
                fr: 'Seul celui qui lancera la prochaine partie peut changer ces règles.',
                en: 'Only the player who will start the next game can change these rules.'
              })) + '</p>'
            : '<p class="obn-hint">' + escHtml(canEditRules
              ? pick({
                fr: 'Ces règles s’appliquent à la partie que tu lances.',
                en: 'These rules apply to the game you start.'
              })
              : pick({
                fr: 'Seul celui qui a lancé la partie peut changer ces règles.',
                en: 'Only the player who started the game can change these rules.'
              })) + '</p>') +
          '</div>';
      }
      return '<div class="obn-modal" data-act="modal-close">' +
        '<div class="obn-modal__box" data-stop="1">' + body +
        '<button type="button" class="obn-btn" data-act="modal-close">' +
        escHtml(pick({ fr: 'Fermer', en: 'Close' })) + '</button></div></div>';
    }

    function inGame(game, nick) {
      var want = String(nick || '').toLowerCase();
      return ((game && game.nicks) || []).some(function (n) {
        return String(n).toLowerCase() === want;
      });
    }

    function canStartNow(orbit, game) {
      if (!game || game.phase !== 'join' || humanCount(game) < 2) return false;
      if (game.starter) return isStarter(orbit, game);
      return inGame(game, myNick(orbit));
    }

    function waitNextHtml(orbit, game) {
      var me = myNick(orbit);
      var queued = inNext(game, me);
      var chips = (game.next || []).map(function (n) {
        return '<span class="obn-chip">' + escHtml(n) + '</span>';
      }).join('');
      var turn = game.turn
        ? (isAiNick(game, game.turn)
          ? pick({ fr: 'Tour de l’IA', en: 'AI turn' })
          : pick({ fr: 'Tour de ', en: 'Turn: ' }) + game.turn)
        : '';
      return '<div class="obn-waitnext">' +
        '<p class="obn-waitnext__title">' + escHtml(pick({
          fr: 'Une partie est en cours',
          en: 'A game is in progress'
        })) + '</p>' +
        '<p class="obn-elapsed">' + escHtml(pick({ fr: 'Temps écoulé', en: 'Elapsed' })) +
          ' · ' + escHtml(formatSecs(elapsedOf(game))) + '</p>' +
        (turn ? '<p class="obn-hint">' + escHtml(turn) +
          (game.deck ? ' · ' + escHtml(pick({ fr: 'Pioche', en: 'Deck' })) + ' ' + game.deck : '') +
          '</p>' : '') +
        '<p>' + escHtml(queued
          ? pick({ fr: 'Tu es inscrit pour la prochaine partie.', en: 'You are signed up for the next game.' })
          : pick({ fr: 'Tu peux t’inscrire pour la prochaine partie.', en: 'You can sign up for the next game.' })) + '</p>' +
        '<div class="obn-chips">' + (chips || escHtml(pick({ fr: 'Personne pour la suivante', en: 'Nobody yet for the next game' }))) + '</div>' +
        '<div class="obn-row">' +
          (queued
            ? '<button type="button" class="obn-btn ghost" data-act="leave">' +
              escHtml(pick({ fr: 'Se désinscrire', en: 'Leave' })) + '</button>'
            : '<button type="button" class="obn-btn" data-act="join">' +
              escHtml(pick({ fr: 'S’inscrire pour la prochaine', en: 'Sign up for the next game' })) + '</button>') +
          '<button type="button" class="obn-btn ghost" data-act="rules">' +
            escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '</button>' +
          '<button type="button" class="obn-btn ghost" data-act="settings">' +
            escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '</button>' +
        '</div></div>';
    }

    function welcomeCardsHtml() {
      return '<div class="obn-welcome" aria-hidden="true">' +
        cardHtml('', { back: true }) +
        cardHtml('200') +
        cardHtml('GreenLight') +
        cardHtml('Priority') +
        cardHtml('RedLight') +
        '</div>';
    }

    function prepCardsHtml() {
      return '<div class="obn-prep" aria-hidden="true">' +
        '<div class="obn-prep__deck">' + cardHtml('', { back: true }) + '</div>' +
        '<div class="obn-prep__fan">' +
          cardHtml('', { back: true }) +
          cardHtml('200') +
          cardHtml('GreenLight') +
          cardHtml('Priority') +
          cardHtml('100') +
        '</div></div>';
    }

    function stageHtml(orbit, game, hand) {
      var me = myNick(orbit);
      var mine = inGame(game, me);
      var myTurn = game.phase === 'play' && String(game.turn || '').toLowerCase() === me.toLowerCase();
      var hints = hintsOn(orbit);
      var mePlayer = playerOf(game, me);
      var left = remainingOf(game);

      var frozen = false;
      var endGame = null;
      if ((game.phase === 'idle' || game.phase === 'join') && game.endBoard && (game.winner || game.endWhy) && inGame(game.endBoard, me)) {
        frozen = true;
        endGame = game;
        hand = game.endHand || [];
        game = game.endBoard;
        mine = inGame(game, me);
        myTurn = false;
        mePlayer = playerOf(game, me);
        left = 0;
      }

      if (game.phase === 'idle') {
        var won = iWon(game, me);
        return '<div class="obn-idle' + (won ? ' obn-idle--win' : '') + '">' +
          (won ? sparklesHtml() : '') +
          '<div class="obn-brand"><div class="obn-idle__logo">1000 Bornes</div>' + brandCreditHtml() + '</div>' +
          welcomeCardsHtml() +
          ((game.winner || game.endWhy)
            ? endHtml(game)
            : '<p class="obn-idle__ask">' + escHtml(game.toast || pick({ fr: 'On joue ?', en: 'Shall we play?' })) + '</p>') +
          '<button type="button" class="obn-btn obn-btn--start" data-act="start">' +
            escHtml((game.winner || game.endWhy)
              ? pick({ fr: 'On recommence une partie ?', en: 'Shall we play again?' })
              : pick({ fr: 'Lancer une partie de 1000 Bornes', en: 'Start a 1000 Bornes game' })) +
          '</button></div>';
      }

      if (game.phase === 'join') {
        var chips = (game.nicks || []).map(function (n) {
          return '<span class="obn-chip' + (isAiNick(game, n) ? ' obn-chip--ai' : '') + '">' +
            escHtml(n) +
            (isAiNick(game, n) ? ' <span class="obn-ai">' + escHtml(pick({ fr: 'IA', en: 'AI' })) + '</span>' : '') +
            '</span>';
        }).join('');
        var alone = humanCount(game) < 2;
        return '<div class="obn-idle">' +
          '<div class="obn-idle__logo">1000 Bornes</div>' +
          prepCardsHtml() +
          (left ? '<div class="obn-count"><span>' + left + '</span><small>s</small></div>' : '') +
          '<p>' + escHtml(mine
            ? (alone
              ? pick({
                fr: 'Tu es inscrit. Si personne d’autre ne rejoint, la partie partira contre l’IA.',
                en: 'You are in. If nobody else joins, the game starts against the AI.'
              })
              : (isStarter(orbit, game) || !game.starter
                ? pick({ fr: 'Tu es inscrit. Tu peux lancer la partie, ou attendre la fin du chrono.', en: 'You are in. You can start the game, or wait for the timer.' })
                : pick({ fr: 'Tu es inscrit. Seul celui qui a lancé la partie peut la démarrer.', en: 'You are in. Only the player who started can launch it.' })))
            : pick({ fr: 'Une partie est ouverte. Rejoins-la.', en: 'A game is open. Join it.' })) + '</p>' +
          '<div class="obn-chips">' + (chips || escHtml(pick({ fr: 'Personne pour l’instant', en: 'Nobody yet' }))) + '</div>' +
          '<p class="obn-hint">' + escHtml(rulesSummary(orbit, game)) + '</p>' +
          '<div class="obn-row">' +
            (mine
              ? '<button type="button" class="obn-btn ghost" data-act="leave">' +
                escHtml(pick({ fr: 'Se désinscrire', en: 'Leave' })) + '</button>'
              : '<button type="button" class="obn-btn" data-act="join">' +
                escHtml(pick({ fr: 'Rejoindre la partie', en: 'Join game' })) + '</button>') +
            (canForceAi(orbit, game)
              ? '<button type="button" class="obn-btn obn-btn--solo" data-act="solo">' +
                escHtml(pick({ fr: 'Jouer sans attendre contre IA', en: 'Play the AI without waiting' })) + '</button>'
              : '') +
            (canStartNow(orbit, game)
              ? '<button type="button" class="obn-btn" data-act="go">' +
                escHtml(pick({ fr: 'Lancer maintenant', en: 'Start now' })) + '</button>'
              : '') +
          '</div></div>';
      }

      var others = othersFromMe(game, me);
      var seats = seatSlots(others.length);
      var oppHtml = others.map(function (p, i) {
        return playerCardHtml(p, {
          seat: seats[i] || 'top',
          ai: isAiNick(game, p.nick),
          turn: String(game.turn || '').toLowerCase() === String(p.nick).toLowerCase(),
          target: pickTarget && myTurn
        });
      }).join('');

      var canAct = myTurn && !game.awaitDraw && !drawPending() && !fxBusy();
      var canDraw = myTurn && game.awaitDraw;
      if (selectedIndex >= 0 && (!hand || hand[selectedIndex] !== selectedCard)) {
        selectedCard = '';
        selectedIndex = -1;
        pickTarget = false;
        urgeThrow = false;
      }
      var handHtml = (hand || []).map(function (card, index) {
        var ok = hints && canAct && canPlayCard(card, mePlayer, game);
        return cardHtml(card, {
          act: mine && canAct ? 'select' : '',
          index: index,
          drag: mine && canAct,
          dim: hints && canAct && !ok,
          selected: selectedIndex === index
        });
      }).join('');

      var discard = game.discard
        ? cardHtml(game.discard, {
          hero: true,
          act: canDraw && game.fromdisc ? 'draw-disc' : '',
          playable: canDraw && game.fromdisc
        })
        : '<div class="obn-card obn-card--hero obn-card--empty" aria-hidden="true"></div>';
      var lastNote = '<p class="obn-lastnote">' + (game.last
        ? escHtml(playToast(game.lastAct || 'play', game.lastNick, game.last, game.target))
        : '') + '</p>';

      var actions = '';
      if (canDraw) {
        actions = '<p class="obn-hint">' + escHtml(game.fromdisc && game.discard
          ? pick({
            fr: 'Pioche dans le talon, ou clique la défausse.',
            en: 'Draw from the deck, or click the discard pile.'
          })
          : pick({ fr: 'Clique la pioche pour tirer une carte.', en: 'Click the deck to draw a card.' })) + '</p>';
      } else if (myTurn && (drawPending() || fxBusy())) {
        actions = '<p class="obn-hint">' + escHtml(pick({
          fr: 'Tu pioches. La carte entre dans ta main avant de jouer.',
          en: 'You draw. The card enters your hand before you play.'
        })) + '</p>';
      } else if (myTurn && throwMode) {
        actions = '<p class="obn-hint">' + escHtml(pick({
          fr: 'Clique la carte à jeter.',
          en: 'Click the card to discard.'
        })) + '</p>' +
          '<div class="obn-row"><button type="button" class="obn-btn ghost" data-act="throw">' +
          escHtml(pick({ fr: 'Annuler', en: 'Cancel' })) + '</button></div>';
      } else if (myTurn && pickTarget) {
        actions = '<div class="obn-aim" role="status">' + escHtml(pick({
          fr: 'Attaque : passe sur un joueur, puis clique-le pour lancer ' + cardInfo(selectedCard).name + '.',
          en: 'Attack: hover a player, then click them to play ' + cardInfo(selectedCard).name + '.'
        })) + '</div>' +
          '<div class="obn-row"><button type="button" class="obn-btn ghost" data-act="throw">' +
          escHtml(pick({ fr: 'Jeter', en: 'Discard' })) + '</button></div>';
      } else if (canAct) {
        actions = '<p class="obn-hint">' + escHtml(urgeThrow
          ? pick({
            fr: 'Cette carte ne peut pas partir. Clique Jeter pour la défausser.',
            en: 'This card cannot be played. Click Discard to throw it.'
          })
          : pick({
            fr: selectedIndex >= 0
              ? 'Carte sélectionnée. Clique-la encore pour la jouer, ou glisse-la.'
              : 'À toi. Clique une carte, glisse les points sur ton jeu, une attaque sur un joueur, ou une carte sur la défausse.',
            en: selectedIndex >= 0
              ? 'Card selected. Click it again to play it, or drag it.'
              : 'Your turn. Click a card, or drag an attack onto a player and a card onto the discard pile.'
          })) + '</p>' +
          '<div class="obn-row"><button type="button" class="obn-btn' +
          (urgeThrow ? ' obn-btn--urge' : ' ghost') + '" data-act="throw">' +
          escHtml(pick({ fr: 'Jeter', en: 'Discard' })) + '</button></div>';
      }

      var meHtml = '';
      if (mine && mePlayer) {
        var shownMe = (heldDraw || drawPending())
          ? Object.assign({}, mePlayer, { count: hand.length })
          : mePlayer;
        meHtml = '<div class="obn-me">' + playerCardHtml(shownMe, {
          me: true,
          turn: myTurn
        }) + '</div>';
      }

      var tableHtml = '<div class="obn-table' + (pickTarget && myTurn ? ' obn-table--aim' : '') + '">' +
        '<div class="obn-arena obn-arena--' + Math.max(1, others.length) + '">' +
          '<div class="obn-opps">' + (oppHtml || '') + '</div>' +
          '<div class="obn-felt">' +
            '<div class="obn-piles">' +
              '<div class="obn-pile' + (canDraw ? ' obn-pile--draw' : '') + '">' +
                '<div class="obn-pile__label">' + escHtml(pick({ fr: 'Pioche', en: 'Draw' })) +
                  ' · ' + (game.deck || 0) + '</div>' +
                cardHtml('', { back: true, hero: true, act: canDraw ? 'draw-deck' : '', playable: canDraw }) +
              '</div>' +
              '<div class="obn-pile obn-pile--discard" data-drop="discard">' +
                '<div class="obn-pile__label">' + escHtml(pick({ fr: 'Défausse', en: 'Discard' })) + '</div>' +
                discard +
              '</div>' +
            '</div>' +
            '<div class="obn-status">' +
              lastNote +
              '<div class="obn-clockline">' + (left
                ? escHtml(pick({ fr: 'Temps pour jouer', en: 'Time to play' })) + ' · ' + left + 's'
                : '') + '</div>' +
              (game.block ? '<div class="obn-block" role="status">' + escHtml(game.block) + '</div>' : '') +
              '<div class="obn-actions">' + actions + '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="obn-handwrap">' +
          (mine
            ? meHtml +
              '<div class="obn-hand__label">' + escHtml(pick({ fr: 'Ta main', en: 'Your hand' })) +
                (hand.length ? ' · ' + hand.length : '') + '</div>' +
              '<div class="obn-hand">' + (handHtml || '<span class="obn-more">—</span>') + '</div>'
            : waitNextHtml(orbit, game)) +
        '</div>' +
        '</div>';
      if (!frozen) return tableHtml;
      var wonEnd = iWon(endGame, me);
      return '<div class="obn-endstage">' +
        tableHtml +
        '<div class="obn-endoverlay' + (wonEnd ? ' obn-endoverlay--win' : '') + '">' +
          (wonEnd ? sparklesHtml() : '') +
          '<div class="obn-endcard">' +
            endHtml(endGame) +
            '<button type="button" class="obn-btn obn-btn--start" data-act="start">' +
              escHtml(pick({ fr: 'On recommence une partie ?', en: 'Shall we play again?' })) +
            '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    function fitArena(root, fresh) {
      var arena = root && root.querySelector('.obn-arena');
      var felt = arena && arena.querySelector('.obn-felt');
      if (!arena || !felt) return;
      var box = arena.getBoundingClientRect();
      if (!box.height) return;
      if (fresh) arenaPad = { top: 0, left: 0, right: 0 };
      var padTop = 10;
      var padLeft = 10;
      var padRight = 10;
      arena.querySelectorAll('.obn-seat--top, .obn-seat--tl, .obn-seat--tr').forEach(function (seat) {
        var rect = seat.getBoundingClientRect();
        padTop = Math.max(padTop, Math.ceil(rect.bottom - box.top + 12));
      });
      var left = arena.querySelector('.obn-seat--left');
      var right = arena.querySelector('.obn-seat--right');
      if (left) padLeft = Math.max(padLeft, Math.ceil(left.getBoundingClientRect().right - box.left + 10));
      if (right) padRight = Math.max(padRight, Math.ceil(box.right - right.getBoundingClientRect().left + 10));
      arenaPad.top = Math.max(arenaPad.top, padTop);
      arenaPad.left = Math.max(arenaPad.left, padLeft);
      arenaPad.right = Math.max(arenaPad.right, padRight);
      felt.style.paddingTop = arenaPad.top + 'px';
      felt.style.paddingLeft = arenaPad.left + 'px';
      felt.style.paddingRight = arenaPad.right + 'px';
    }

    function fitHand(root) {
      if (!root) return;
      var hand = root.querySelector('.obn-hand');
      if (!hand) return;
      var cards = Array.prototype.slice.call(hand.querySelectorAll('.obn-card'));
      hand.style.removeProperty('--obn-shift');
      if (cards.length < 2) return;
      if (!window.matchMedia('(max-width:720px)').matches) return;
      var style = window.getComputedStyle(hand);
      var pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      var avail = Math.max(0, hand.clientWidth - pad - 4);
      var cw = cards[0].getBoundingClientRect().width;
      var n = cards.length;
      if (!cw || !avail) return;
      var shift = n * cw > avail ? (n * cw - avail) / (n - 1) : 0;
      var maxShift = Math.max(0, cw - 24);
      if (shift > maxShift) shift = maxShift;
      hand.style.setProperty('--obn-shift', (-Math.max(0, shift)).toFixed(2) + 'px');
    }

    function fitMeBlock(root) {
      var wrap = root && root.querySelector('.obn-handwrap');
      var hand = wrap && wrap.querySelector('.obn-hand');
      var me = wrap && wrap.querySelector('.obn-me');
      if (!wrap || !hand || !me) return;
      hand.style.paddingLeft = '';
      hand.style.removeProperty('overflow-x');
      hand.style.removeProperty('justify-content');
      var card = hand.querySelector('.obn-card');
      if (!card) return;
      var meWidth = me.getBoundingClientRect().width;
      var need = meWidth + 20;
      var wrapBox = wrap.getBoundingClientRect();
      var cardBox = card.getBoundingClientRect();
      var space = cardBox.left - wrapBox.left;
      if (space < need) {
        hand.style.justifyContent = 'flex-start';
        hand.style.paddingLeft = Math.round(need) + 'px';
        hand.style.overflowX = 'auto';
        hand.scrollLeft = 0;
        cardBox = card.getBoundingClientRect();
      }
      var left = cardBox.left - wrapBox.left - meWidth - 12;
      if (left < 8) left = 8;
      me.style.left = Math.round(left) + 'px';
    }

    function paintElapsed(root, game) {
      if (!root || !game || game.phase !== 'play') return;
      var line = root.querySelector('.obn-elapsed');
      if (!line) return;
      line.textContent = pick({ fr: 'Temps écoulé', en: 'Elapsed' }) + ' · ' + formatSecs(elapsedOf(game));
    }

    function paintCountdown(root, left) {
      if (!root) return;
      var head = root.querySelector('.obn-clock');
      if (head) {
        head.textContent = left ? left + 's' : '';
        head.hidden = !left;
      }
      var line = root.querySelector('.obn-clockline');
      if (line && left) {
        line.textContent = pick({ fr: 'Temps pour jouer', en: 'Time to play' }) + ' · ' + left + 's';
      }
      var box = root.querySelector('.obn-count span');
      if (box && left) box.textContent = String(left);
    }

    function injectStyles() {
      var el = document.getElementById('orbit-bornes-css');
      if (!el) {
        el = document.createElement('style');
        el.id = 'orbit-bornes-css';
        document.head.appendChild(el);
      }
      el.textContent = [
        '.obn-panel{position:relative;flex:0 0 auto;width:100%;z-index:20;border-bottom:1px solid rgba(14,116,144,.35);background:#0f2740;color:#f8fafc;font-size:13px;font-family:var(--font,system-ui,sans-serif);display:flex;flex-direction:column;min-height:0;overflow:hidden;box-sizing:border-box}',
        '.obn-panel[hidden]{display:none!important}',
        '.obn-panel--full,.obn-panel--split{flex:1 1 auto;min-height:0;max-height:100%;border-bottom:0}',
        '.obn-panel--chat{flex:0 0 auto;min-height:0;height:auto!important;max-height:none!important}',
        '.obn-panel--chat .obn-stage{display:none!important}',
        'html.obn-full,html.obn-full body,body.obn-full{overflow:hidden;width:100%;max-width:100%;margin:0;padding:0;height:100%;min-height:100svh;min-height:100dvh}',
        'body.obn-full .main{display:flex!important;flex-direction:column;overflow:hidden;min-height:0;width:100%!important;max-width:none!important;margin:0!important;padding:0!important;height:100svh!important;height:100dvh!important;max-height:100svh!important;max-height:100dvh!important}',
        'html.obn-full .chan-hero,html.obn-full .messages,html.obn-full .composer,html.obn-full .main__room-bg,html.obn-full .empty,body.obn-full .chan-hero,body.obn-full .messages,body.obn-full .composer,body.obn-full .main__room-bg,body.obn-full .empty,body.obn-full .composer textarea,body.obn-full form.composer{display:none!important;height:0!important;min-height:0!important;max-height:0!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important;opacity:0!important;margin:0!important;padding:0!important;border:0!important;flex:none!important;resize:none!important}',
        'body.obn-full #obn-dom-panel{flex:1 1 0;min-height:0;width:100%;max-width:none;margin:0;overflow:hidden;display:flex;flex-direction:column;box-sizing:border-box}',
        'body.obn-full .modal,body.obn-split .modal{z-index:400}',
        '@media(max-width:880px){body.obn-full .app,body.obn-full #app,body.obn-full .shell,body.obn-full .layout{width:100%!important;max-width:none!important;margin:0!important;padding:0!important;height:100%!important;min-height:100svh!important}body.obn-full .topbar{z-index:60!important;position:relative}body.obn-full .sidebar,body.obn-full .side,body.obn-full .rail,body.obn-full aside.sidebar,body.obn-full .members,body.obn-full .memberlist,body.obn-split .sidebar,body.obn-split .side,body.obn-split .rail,body.obn-split aside.sidebar,body.obn-split .members,body.obn-split .memberlist{z-index:90!important}body.obn-full .nav-backdrop,body.obn-split .nav-backdrop{z-index:80!important}}',
        '@media(min-width:1000px){body.obn-split .main{display:grid!important;grid-template-columns:minmax(28rem,1.25fr) minmax(14rem,.7fr);grid-template-rows:auto auto 1fr auto;align-items:stretch;overflow:hidden}body.obn-split .topbar{grid-column:1/-1;grid-row:1}body.obn-split .main__room-bg{grid-column:2;grid-row:2/4;height:auto!important}body.obn-split #obn-dom-panel{grid-column:1;grid-row:2/-1;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column;border-bottom:0;border-right:1px solid rgba(14,116,144,.35)}body.obn-split .chan-hero{grid-column:2;grid-row:2}body.obn-split .messages{grid-column:2;grid-row:3;min-height:0}body.obn-split .composer{grid-column:2;grid-row:4}body.obn-split .main>:not(.topbar):not(#obn-dom-panel):not(.main__room-bg):not(.chan-hero):not(.messages):not(.composer){grid-column:2}}',
        '@media(max-width:999px){body.obn-split .main{display:flex;flex-direction:column;overflow:hidden}body.obn-split #obn-dom-panel{flex:0 1 auto;min-height:0;max-height:min(58vh,calc(100dvh - 12rem));overflow:hidden}body.obn-split .messages{flex:1 1 auto;min-height:8rem}}',
        '.obn-head{position:relative;display:flex;align-items:center;gap:.45rem;padding:.42rem .7rem;background:#0e7490;color:#fff;flex:0 0 auto;z-index:30;min-width:0}',
        '.obn-head__logo{min-width:34px;height:28px;padding:0 .35rem;border-radius:8px;background:#fbbf24;color:#111;font-weight:900;display:inline-flex;align-items:center;justify-content:center;font-size:.68rem;flex:0 0 auto}',
        '.obn-head__title{font-weight:800;font-size:.92rem;letter-spacing:.04em;flex:0 0 auto}',
        '.obn-head__badge{font-size:.68rem;font-weight:800;padding:.16rem .6rem;border-radius:999px;background:rgba(255,255,255,.16);flex:0 0 auto;white-space:nowrap}',
        '.obn-head__actions{margin-left:auto;display:flex;gap:.28rem;flex:0 0 auto}',
        '.obn-head__btn.obn-head__more,.obn-head__menu{display:none}',
        '.obn-head__menu{position:absolute;top:calc(100% + 6px);right:.45rem;z-index:50;min-width:12.5rem;padding:.35rem;border-radius:12px;background:#102033;color:#fff;border:1px solid rgba(255,255,255,.14);box-shadow:0 14px 28px rgba(0,0,0,.35);flex-direction:column;gap:.2rem}',
        '.obn-head__menu button{display:flex;align-items:center;gap:.55rem;width:100%;border:0;border-radius:9px;background:transparent;color:#fff;padding:.55rem .65rem;font-weight:800;text-align:left;cursor:pointer}',
        '.obn-head__btn{position:relative;border:0;background:rgba(255,255,255,.16);color:#fff;min-width:36px;min-height:34px;border-radius:9px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;font-weight:800}',
        '.obn-head__unread{position:absolute;top:-5px;right:-5px;min-width:1.15rem;height:1.15rem;padding:0 .22rem;border-radius:999px;background:#dc2626;color:#fff;font-size:.62rem;font-weight:800;line-height:1.15rem;text-align:center}',
        '.obn-head__btn--ping{box-shadow:0 0 0 2px rgba(250,204,21,.8)}',
        '.obn-head__btn--on{background:rgba(250,204,21,.38)}',
        '.obn-head__btn svg{width:18px;height:18px;display:block}',
        '.obn-toast{flex:1;min-width:0;opacity:.92;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.obn-clock{font-variant-numeric:tabular-nums;background:#082f49;border:1px solid #fbbf24;border-radius:999px;padding:.15rem .55rem;color:#fde68a;flex:0 0 auto}',
        '.obn-waitbot{display:flex;align-items:center;justify-content:center;gap:.45rem;margin:.4rem .6rem 0;padding:.38rem .7rem;border-radius:999px;background:#082f49;border:1px solid #fbbf24;color:#fde68a;font-weight:800;font-size:.82rem;align-self:center}',
        '.obn-waitbot__glass{width:18px;height:18px;flex:0 0 auto;fill:#fbbf24;animation:obn-glass 1.1s ease-in-out infinite}',
        '.obn-waitbot__sand{fill:#fff3a3}',
        '@keyframes obn-glass{0%,100%{transform:rotate(0deg)}45%{transform:rotate(180deg)}55%{transform:rotate(180deg)}}',
        '.obn-stage{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:auto}',
        '.obn-idle{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.8rem;padding:1.2rem;text-align:center;overflow:hidden}',
        '.obn-idle--win .obn-brand,.obn-idle--win .obn-welcome,.obn-idle--win .obn-end,.obn-idle--win .obn-btn{position:relative;z-index:3}',
        '.obn-sparkles{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}',
        '.obn-sparkles i{position:absolute;width:9px;height:9px;margin:-4px 0 0 -4px;border-radius:50%;background:#FFD100;box-shadow:0 0 10px 3px rgba(255,209,0,.85);animation:obn-spark 1.35s ease-in-out infinite}',
        '.obn-sparkles i:nth-child(3n){width:5px;height:5px;background:#fff6bf}',
        '.obn-sparkles i:nth-child(4n){width:12px;height:12px}',
        '@keyframes obn-spark{0%,100%{transform:scale(.35);opacity:.15}45%{transform:scale(1.15);opacity:1}70%{transform:scale(.7);opacity:.45}}',
        '.obn-idle__logo{font-size:clamp(2rem,7vw,3.6rem);font-weight:900;letter-spacing:.04em;color:#fbbf24;text-shadow:3px 3px 0 #082f49}',
        '.obn-idle__ask{margin:0;font-size:clamp(1.2rem,3vw,1.8rem);font-weight:900;color:#fde68a}',
        '.obn-end{display:flex;flex-direction:column;align-items:center;gap:.45rem;width:min(26rem,100%)}',
        '.obn-end__kicker{margin:0;font-size:.78rem;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:#fbbf24}',
        '.obn-end__reason,.obn-end__meta{margin:0;font-weight:800;color:#f8fafc}',
        '.obn-end__meta{opacity:.86;font-size:.92rem}',
        '.obn-end__scores{list-style:none;margin:.2rem 0 0;padding:0;width:100%;display:flex;flex-direction:column;gap:.28rem}',
        '.obn-end__row{display:flex;justify-content:space-between;gap:.8rem;padding:.38rem .7rem;border-radius:10px;background:rgba(255,255,255,.08);font-weight:800}',
        '.obn-end__row--win{background:rgba(251,191,36,.2);color:#fde68a}',
        '.obn-end__row--out{opacity:.78}',
        '.obn-end__lost{margin:0;font-size:1.15rem;font-weight:900;color:#fecaca}',
        '.obn-endstage{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}',
        '.obn-endstage .obn-table{filter:brightness(.48) saturate(.8);pointer-events:none}',
        '.obn-endoverlay{position:absolute;inset:0;z-index:8;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(2,8,16,.46)}',
        '.obn-endcard{position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:.7rem;width:min(28rem,100%);padding:1.05rem 1.1rem 1.15rem;border-radius:18px;background:#10243c;border:1px solid rgba(251,191,36,.55);box-shadow:0 18px 40px rgba(0,0,0,.5);text-align:center}',
        '.obn-endoverlay .obn-sparkles{z-index:1}',
        '.obn-brand{display:flex;align-items:center;justify-content:center;gap:.55rem .7rem;flex-wrap:wrap}',
        '.obn-by{display:inline-flex;align-items:center;gap:.28rem;color:#dbeafe;font-size:.78rem;font-weight:700}',
        '.obn-by__logo{display:inline-flex;align-items:center;gap:.22rem;background:#fff;border-radius:999px;padding:.16rem .38rem .16rem .22rem}',
        '.obn-by__logo img{width:22px;height:24px;object-fit:contain;display:block}',
        '.obn-by__name{font-style:italic;font-weight:800;color:#1557d6}',
        '.obn-by__chat{font-weight:800;font-size:.72em;color:#fff;background:#1d4ed8;border-radius:.4rem;padding:.08rem .28rem}',
        '.obn-offline__badge{font-size:.78rem;font-weight:800;padding:.2rem .7rem;border-radius:999px;background:#b91c1c;color:#fff}',
        '.obn-offline__txt{max-width:28rem;opacity:.88;line-height:1.4}',
        '.obn-count{display:flex;align-items:baseline;gap:.2rem;padding:.2rem .9rem;border-radius:16px;background:#082f49;border:3px solid #fbbf24}',
        '.obn-count span{font-size:2.6rem;font-weight:900;color:#fbbf24;font-variant-numeric:tabular-nums}',
        '.obn-chips,.obn-row{display:flex;flex-wrap:wrap;gap:.45rem;justify-content:center}',
        '.obn-chip{padding:.28rem .7rem;border-radius:999px;background:rgba(255,255,255,.12);font-weight:800}',
        '.obn-btn{border:0;border-radius:10px;background:#fbbf24;color:#111;font-weight:800;padding:.55rem .9rem;cursor:pointer}',
        '.obn-btn.ghost{background:rgba(255,255,255,.12);color:#fff}',
        '.obn-btn--urge{background:#fbbf24;color:#111;box-shadow:0 0 0 4px rgba(251,191,36,.45),0 8px 18px rgba(0,0,0,.35);animation:obn-pulse 1.05s ease-in-out infinite}',
        '.obn-btn--on{outline:2px solid #fbbf24}',
        '.obn-btn--start{animation:obn-pulse 1.4s ease-in-out infinite}',
        '@keyframes obn-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.04)}}',
        '.obn-btn--solo{background:#0e7490;color:#fff;border:2px solid #082f49;box-shadow:0 3px 0 #082f49}',
        '.obn-btn--solo:hover,.obn-btn--solo:focus-visible{background:#0891b2;transform:translateY(-1px);outline:none}',
        '.obn-ai{display:inline-flex;align-items:center;padding:.05rem .35rem;border-radius:999px;background:#fbbf24;color:#111;font-size:.62rem;font-weight:900;letter-spacing:.04em}',
        '.obn-chip--ai{background:rgba(251,191,36,.22)}',
        '.obn-welcome{display:flex;align-items:flex-end;justify-content:center;height:9.6rem;margin:.1rem 0}',
        '.obn-welcome .obn-card{--cw:78px;--ch:112px;margin-left:-16px;box-shadow:0 12px 22px rgba(0,0,0,.38)}',
        '.obn-welcome .obn-card__banner,.obn-welcome .obn-card__name,.obn-prep .obn-card__banner,.obn-prep .obn-card__name{display:none}',
        '.obn-welcome .obn-card__back b,.obn-prep .obn-card__back b{font-size:.72rem}',
        '.obn-welcome .obn-card:first-child{margin-left:0}',
        '.obn-welcome .obn-card:nth-child(1){transform:rotate(-18deg) translateY(10px)}',
        '.obn-welcome .obn-card:nth-child(2){transform:rotate(-8deg) translateY(3px)}',
        '.obn-welcome .obn-card:nth-child(3){transform:translateY(-8px);z-index:2}',
        '.obn-welcome .obn-card:nth-child(4){transform:rotate(9deg) translateY(3px)}',
        '.obn-welcome .obn-card:nth-child(5){transform:rotate(18deg) translateY(10px)}',
        '.obn-prep{position:relative;width:min(22rem,94%);height:8.2rem;margin:.05rem 0 .1rem}',
        '.obn-prep__deck{position:absolute;left:.2rem;bottom:.35rem;z-index:1}',
        '.obn-prep__deck .obn-card{--cw:50px;--ch:74px;box-shadow:0 8px 16px rgba(0,0,0,.34)}',
        '.obn-prep__fan{position:absolute;left:50%;bottom:0;display:flex;align-items:flex-end;justify-content:center;transform:translateX(-42%)}',
        '.obn-prep__fan .obn-card{--cw:62px;--ch:90px;margin-left:-14px;box-shadow:0 10px 18px rgba(0,0,0,.36);animation:obn-deal 3.4s ease-in-out infinite}',
        '.obn-prep__fan .obn-card:first-child{margin-left:0}',
        '.obn-prep__fan .obn-card:nth-child(1){--r:-16deg;--y:8px;animation-delay:0s}',
        '.obn-prep__fan .obn-card:nth-child(2){--r:-7deg;--y:2px;animation-delay:.18s}',
        '.obn-prep__fan .obn-card:nth-child(3){--r:0deg;--y:-8px;animation-delay:.36s;z-index:2}',
        '.obn-prep__fan .obn-card:nth-child(4){--r:8deg;--y:2px;animation-delay:.54s}',
        '.obn-prep__fan .obn-card:nth-child(5){--r:16deg;--y:8px;animation-delay:.72s}',
        '@keyframes obn-deal{0%{opacity:0;transform:translate(-78px,16px) rotate(-26deg) scale(.82)}16%{opacity:1}38%,72%{opacity:1;transform:rotate(var(--r,0deg)) translateY(var(--y,0))}100%{opacity:.15;transform:translate(10px,-8px) rotate(10deg) scale(.9)}}',
        '.obn-table{flex:1;display:flex;flex-direction:column;min-height:0;gap:.2rem;padding:.35rem .45rem .45rem}',
        '.obn-arena{position:relative;flex:1 1 auto;min-height:0;overflow:hidden}',
        '.obn-opps{position:absolute;inset:0;z-index:3;pointer-events:none}',
        '.obn-seat{background:rgba(8,32,51,.88);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:.42rem .55rem .48rem;pointer-events:auto}',
        '.obn-seat--top,.obn-seat--left,.obn-seat--right,.obn-seat--tl,.obn-seat--tr{position:absolute;min-width:9.2rem;max-width:15rem}',
        '.obn-seat--top{top:.45rem;left:50%;transform:translateX(-50%)}',
        '.obn-seat--left{left:.45rem;top:46%;transform:translateY(-50%)}',
        '.obn-seat--right{right:.45rem;top:46%;transform:translateY(-50%)}',
        '.obn-seat--tl{top:.45rem;left:18%}',
        '.obn-seat--tr{top:.45rem;right:18%}',
        '.obn-seat--turn{outline:2px solid #fbbf24}',
        '.obn-seat--me{background:#1b4668;width:max-content;min-width:min(13.5rem,100%);max-width:min(17.5rem,42vw);padding:.55rem .7rem .62rem}',
        '.obn-seat--pick{cursor:pointer;outline:3px solid #fbbf24;box-shadow:0 0 0 4px rgba(251,191,36,.28);animation:obn-aim 1.1s ease-in-out infinite}',
        '.obn-seat--pick:hover,.obn-seat--pick:focus{background:#4a3208;border-color:#fde68a;outline:3px solid #fff7cc;box-shadow:0 0 0 6px rgba(253,230,138,.55),0 0 22px rgba(251,191,36,.7);z-index:5}',
        '.obn-seat__aim{font-style:normal;color:#111827;background:#fbbf24;border-radius:999px;padding:.05rem .38rem;font-weight:900;font-size:.68rem}',
        '.obn-table--aim .obn-seat--me{opacity:.72}',
        '.obn-table--aim .obn-hand{opacity:.78}',
        '@keyframes obn-aim{0%,100%{box-shadow:0 0 0 3px rgba(251,191,36,.28)}50%{box-shadow:0 0 0 7px rgba(251,191,36,.5)}}',
        '.obn-aim{padding:.45rem .7rem;border-radius:10px;background:#92400e;color:#fff7cc;font-weight:800;text-align:center}',
        '.obn-seat header{display:flex;gap:.4rem;align-items:baseline;justify-content:space-between}',
        '.obn-seat strong{font-size:.95rem}',
        '.obn-seat header span{font-size:.78rem}',
        '.obn-seat em{font-style:normal;color:#fbbf24;font-weight:800;font-size:.74rem}',
        '.obn-seat p{margin:.12rem 0 0;opacity:.9;font-size:.84rem}',
        '.obn-seat--me strong{font-size:1.08rem}',
        '.obn-seat--me header span{font-size:.86rem}',
        '.obn-seat--me p{font-size:.95rem}',
        '.obn-meter{position:relative;height:.95rem;margin-top:.22rem;border-radius:999px;background:#082033;overflow:hidden}',
        '.obn-meter span{display:block;height:100%;background:linear-gradient(90deg,#22c55e,#fbbf24)}',
        '.obn-meter b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:.7rem}',
        '.obn-seat--me .obn-meter{height:1.15rem}',
        '.obn-seat--me .obn-meter b{font-size:.8rem}',
        '.obn-tableau{display:flex;flex-wrap:wrap;gap:.22rem;margin-top:.28rem;align-items:flex-end}',
        '.obn-tableau__pile{display:flex;flex-direction:column;align-items:center;gap:.06rem}',
        '.obn-tableau__pile small{font-size:.58rem;font-weight:800;opacity:.75;letter-spacing:.03em}',
        '.obn-panel .obn-tableau .obn-card,.obn-panel--large .obn-tableau .obn-card{--cw:40px;--ch:56px;border-width:1px;border-radius:6px;padding:.04rem;box-shadow:0 2px 6px rgba(0,0,0,.28)}',
        '.obn-tableau .obn-card__banner,.obn-tableau .obn-card__name{display:none}',
        '.obn-panel .obn-seat--me .obn-tableau .obn-card,.obn-panel--large .obn-seat--me .obn-tableau .obn-card{--cw:52px;--ch:74px}',
        '.obn-felt{height:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.4rem;padding:.6rem;box-sizing:border-box}',
        '.obn-arena--1 .obn-felt{padding-top:12.5rem}',
        '.obn-arena--2 .obn-felt,.obn-arena--3 .obn-felt,.obn-arena--4 .obn-felt,.obn-arena--5 .obn-felt{padding-left:10.6rem;padding-right:10.6rem}',
        '.obn-arena--3 .obn-felt,.obn-arena--4 .obn-felt,.obn-arena--5 .obn-felt{padding-top:8.2rem}',
        '.obn-piles{display:flex;gap:1.1rem;align-items:flex-end;justify-content:center}',
        '.obn-fly{position:absolute;inset:0;pointer-events:none;z-index:35;overflow:hidden}',
        '.obn-fly__card{position:absolute;animation:obn-fly .85s ease forwards}',
        '.obn-panel .obn-fly__card .obn-card{--cw:56px;--ch:80px}',
        '.obn-fly--close{display:flex;align-items:center;justify-content:center;background:rgba(2,8,16,.42)}',
        '.obn-fly__show{display:flex;flex-direction:column;align-items:center;gap:.55rem;animation:obn-closeup 1.2s ease forwards}',
        '.obn-panel .obn-fly__show .obn-card,.obn-panel--large .obn-fly__show .obn-card{--cw:132px;--ch:188px}',
        '.obn-fly__label{font-weight:900;color:#fde68a;text-shadow:0 2px 8px rgba(0,0,0,.55)}',
        '.obn-panel .obn-fly__card--big .obn-card,.obn-panel--large .obn-fly__card--big .obn-card{--cw:92px;--ch:132px}',
        '@keyframes obn-closeup{0%{opacity:0;transform:scale(.55)}14%{opacity:1;transform:scale(1.04)}24%{transform:scale(1)}100%{opacity:1;transform:scale(1)}}',
        '@keyframes obn-fly{to{transform:translate(var(--dx),var(--dy)) scale(.72);opacity:.2}}',
        '.obn-pile{display:flex;flex-direction:column;align-items:center;gap:.28rem}',
        '.obn-pile--draw .obn-pile__label{color:#fde68a;opacity:1}',
        '.obn-pile--draw .obn-card{outline:4px solid #fbbf24;box-shadow:0 0 0 6px rgba(251,191,36,.38),0 0 24px rgba(251,191,36,.62);animation:obn-pulse 1.05s ease-in-out infinite;transform:scale(1.06)}',
        '.obn-pile__label,.obn-lastnote,.obn-hint,.obn-clockline{margin:0;font-weight:700;text-align:center}',
        '.obn-pile__label{font-size:.72rem;letter-spacing:.04em;opacity:.88}',
        '.obn-block{padding:.4rem .7rem;border-radius:10px;background:#7f1d1d;font-weight:800}',
        '.obn-me{position:absolute;left:.45rem;bottom:.45rem;z-index:4;padding:0}',
        '.obn-handwrap{position:relative;flex:0 0 auto;display:flex;flex-direction:column;align-items:center;padding:.1rem .35rem .35rem}',
        '.obn-hand__label{font-size:.72rem;font-weight:800;opacity:.85;margin:0 0 .2rem;text-align:center}',
        '.obn-waitnext{width:min(34rem,100%);margin:.2rem auto .45rem;padding:.7rem .85rem .8rem;border-radius:14px;background:rgba(8,32,51,.72);text-align:center}',
        '.obn-waitnext__title{margin:0 0 .25rem;font-weight:800}',
        '.obn-elapsed{margin:.15rem 0 .35rem;font-weight:800;color:#fde68a}',
        '.obn-waitnext .obn-row{justify-content:center;flex-wrap:wrap}',
        '.obn-hand{display:flex;align-items:flex-end;justify-content:center;overflow-x:auto;overflow-y:hidden;width:100%;padding:1.9rem .45rem .55rem;min-height:168px;box-sizing:border-box}',
        '.obn-panel--large .obn-hand{min-height:188px}',
        '.obn-hand .obn-card{margin-left:var(--obn-shift,.28rem)}',
        '.obn-hand .obn-card:first-child{margin-left:0}',
        '.obn-card{--cw:78px;--ch:112px;width:var(--cw);height:var(--ch);border-radius:7px;border:1px solid #d6d3d1;background:#fff;color:#1f2937;display:inline-flex;flex-direction:column;align-items:stretch;justify-content:stretch;padding:0;box-sizing:border-box;font:inherit;cursor:default;flex:0 0 auto;box-shadow:0 6px 12px rgba(0,0,0,.28);overflow:hidden}',
        'button.obn-card{cursor:pointer}',
        '.obn-panel--large .obn-card{--cw:92px;--ch:130px}',
        '.obn-card--hero{--cw:86px;--ch:122px}',
        '.obn-panel--large .obn-card--hero{--cw:100px;--ch:142px}',
        '.obn-card__banner{display:block;font-size:.52rem;font-weight:900;letter-spacing:.06em;text-align:center;text-transform:uppercase;border-radius:6px;padding:.08rem .1rem;color:#fff}',
        '.obn-card--km .obn-card__banner{background:#1d4ed8}',
        '.obn-card--go .obn-card__banner{background:#15803d}',
        '.obn-card--stop .obn-card__banner{background:#b91c1c}',
        '.obn-card--botte .obn-card__banner{background:#a16207}',
        '.obn-card__art{flex:1 1 auto;display:block;width:100%;height:100%;min-height:0}',
        '.obn-card__art svg{width:100%;height:100%;display:block}',
        '.obn-card__name{font-size:.58rem;font-weight:800;text-align:center;line-height:1.05;color:#1f2937}',
        '.obn-card--back{background:#b91c1c;border-color:#991b1b;color:#9a3412;align-items:stretch;justify-content:stretch;padding:0}',
        '.obn-card--empty{background:rgba(255,255,255,.06);border-style:dashed;border-color:rgba(255,255,255,.28);box-shadow:none}',
        '.obn-card--play{outline:3px solid #fbbf24}',
        '.obn-card--on{transform:translateY(-14px) scale(1.06);outline:4px solid #fde68a;box-shadow:0 0 0 5px rgba(253,230,138,.5),0 16px 24px rgba(0,0,0,.42);z-index:3}',
        '.obn-status{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:.28rem;width:min(42rem,100%);min-height:8.4rem}',
        '.obn-lastnote{font-size:1.15rem;font-weight:900;color:#fde68a;height:2.7rem;line-height:1.3;overflow:hidden}',
        '.obn-clockline{height:1.15rem;line-height:1.15rem}',
        '.obn-actions{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:.35rem;width:100%;height:5.1rem}',
        '.obn-hint{height:2.5rem;overflow:hidden}',
        '.obn-fly__label{font-size:1.45rem;line-height:1.2}',
        '.obn-card--dim{opacity:.82;filter:saturate(.9)}',
        '.obn-card--drag{opacity:.35}',
        '.obn-hand .obn-card{-webkit-user-drag:element;touch-action:none}',
        '.obn-drag-ghost,.obn-drag-ghost *{pointer-events:none}',
        '.obn-drag-ghost{position:fixed;z-index:90;transform:translate(-50%,-60%) scale(1.04);filter:drop-shadow(0 10px 16px rgba(0,0,0,.4))}',
        '.obn-drag-ghost .obn-card{--cw:92px;--ch:132px}',
        '.obn-pile--drop .obn-card,.obn-seat--drop{outline:4px solid #fde68a;box-shadow:0 0 0 5px rgba(253,230,138,.45)}',
        '#obn-feedback-overlay{position:fixed;inset:0;z-index:420;background:rgba(15,23,42,.48);display:flex;align-items:center;justify-content:center;padding:1rem}',
        '#obn-feedback-overlay .obn-fb{width:min(34rem,100%);background:#fff;color:#1f2937;border-radius:16px;box-shadow:0 22px 50px rgba(15,23,42,.28);padding:1rem 1.05rem 1.05rem;display:flex;flex-direction:column;gap:.7rem}',
        '#obn-feedback-overlay .obn-fb__head{display:flex;align-items:center;justify-content:space-between;gap:.6rem}',
        '#obn-feedback-overlay h3{margin:0;font-size:1.05rem}',
        '#obn-feedback-overlay .obn-fb__x{border:0;background:transparent;color:#64748b;font-size:1.1rem;cursor:pointer}',
        '#obn-feedback-overlay .obn-fb__hint,#obn-feedback-overlay .obn-fb__note{margin:0;color:#475569;line-height:1.4;font-size:.86rem}',
        '#obn-feedback-overlay textarea{width:100%;min-height:7.2rem;resize:vertical;border:1px solid #67c3d4;border-radius:10px;padding:.65rem .7rem;font:inherit;box-sizing:border-box}',
        '#obn-feedback-overlay .obn-fb__attach{display:inline-flex;align-items:center;gap:.35rem;color:#0e7490;font-weight:800;cursor:pointer}',
        '#obn-feedback-overlay .obn-fb__attach input{display:none}',
        '#obn-feedback-overlay .obn-fb__attach--off{opacity:.45;pointer-events:none}',
        '#obn-feedback-overlay .obn-fb-thumbs{display:flex;gap:.4rem;flex-wrap:wrap}',
        '#obn-feedback-overlay .obn-fb-thumb{position:relative;width:64px;height:64px;border-radius:8px;overflow:hidden;background:#f1f5f9}',
        '#obn-feedback-overlay .obn-fb-thumb img{width:100%;height:100%;object-fit:cover;display:block}',
        '#obn-feedback-overlay .obn-fb-thumb button{position:absolute;top:2px;right:2px;border:0;border-radius:999px;width:18px;height:18px;background:#111827;color:#fff;cursor:pointer}',
        '#obn-feedback-overlay .obn-fb__status{margin:0;font-weight:800;font-size:.84rem}',
        '#obn-feedback-overlay .obn-fb__status--err{color:#b91c1c}',
        '#obn-feedback-overlay .obn-fb__status--ok{color:#047857}',
        '#obn-feedback-overlay form{display:flex;flex-direction:column;gap:.65rem}',
        '#obn-feedback-overlay .obn-fb__send{border:0;border-radius:999px;background:#0e7490;color:#fff;font-weight:800;padding:.7rem 1rem;cursor:pointer;width:100%}',
        '#obn-feedback-overlay .obn-fb__send:disabled{opacity:.6;cursor:default}',
        '.obn-modal{position:absolute;inset:0;background:rgba(2,8,16,.62);display:flex;align-items:center;justify-content:center;z-index:40;padding:1rem}',
        '.obn-modal__box{width:min(34rem,100%);background:#102033;border-radius:14px;padding:1rem;display:flex;flex-direction:column;gap:.7rem}',
        '.obn-modal__list{margin:0;padding-left:1.1rem;line-height:1.45}',
        '.obn-set__row{display:flex;justify-content:space-between;gap:.6rem;align-items:center;margin:.4rem 0}',
        '.obn-set__opts{display:flex;gap:.35rem}',
        '@media(max-width:720px){.obn-head__desk{display:none}.obn-head__btn.obn-head__more{display:inline-flex}.obn-head__menu{display:flex}.obn-card__name{display:none}.obn-welcome{height:7.8rem}.obn-welcome .obn-card{--cw:62px;--ch:90px;margin-left:-12px}.obn-prep{height:7.2rem}.obn-prep__deck .obn-card{--cw:42px;--ch:62px}.obn-prep__fan .obn-card{--cw:50px;--ch:74px;margin-left:-10px}.obn-hand{min-height:148px;padding-top:1.7rem;overflow-x:hidden}.obn-hand .obn-card{--cw:64px;--ch:94px}.obn-card--hero{--cw:68px;--ch:98px}.obn-seat--top,.obn-seat--left,.obn-seat--right,.obn-seat--tl,.obn-seat--tr{min-width:6.2rem;max-width:8rem;padding:.2rem .26rem}.obn-arena--1 .obn-felt{padding-top:6.4rem}.obn-arena--2 .obn-felt{padding-top:6.2rem;padding-left:.5rem;padding-right:.5rem}.obn-panel .obn-tableau .obn-card,.obn-panel--large .obn-tableau .obn-card{--cw:32px;--ch:46px}.obn-panel .obn-seat--me .obn-tableau .obn-card,.obn-panel--large .obn-seat--me .obn-tableau .obn-card{--cw:40px;--ch:56px}.obn-seat--left,.obn-seat--right{top:.4rem;transform:none}.obn-seat--left{left:.35rem}.obn-seat--right{right:.35rem}.obn-arena--2 .obn-seat--left,.obn-arena--2 .obn-seat--right{top:.4rem}.obn-me .obn-seat{width:max-content;max-width:100%}}',
        '@media(max-width:720px){.obn-seat--me{min-width:7.2rem;max-width:9.4rem;padding:.35rem .4rem .4rem}.obn-seat--me strong{font-size:.86rem}.obn-me{left:.3rem;bottom:.35rem}}',
        '@media (prefers-reduced-motion:reduce){.obn-btn--start,.obn-prep__fan .obn-card,.obn-seat--pick,.obn-fly__card,.obn-fly__show,.obn-pile--draw .obn-card,.obn-sparkles i{animation:none}.obn-prep__fan .obn-card{opacity:1;transform:rotate(var(--r,0deg)) translateY(var(--y,0))}.obn-sparkles i{opacity:.7}}'
      ].join('');
    }

    function clearDragUi(root) {
      if (!root) return;
      root.querySelectorAll('.obn-pile--drop, .obn-seat--drop, .obn-card--drag').forEach(function (el) {
        el.classList.remove('obn-pile--drop', 'obn-seat--drop', 'obn-card--drag');
      });
      var ghost = document.querySelector('.obn-drag-ghost');
      if (ghost) ghost.remove();
    }

    function hitBox(el, x, y) {
      if (!el) return false;
      var r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }

    function dropSpot(root, x, y) {
      var discard = root.querySelector('[data-drop="discard"]');
      if (hitBox(discard, x, y)) return { kind: 'discard' };
      var seats = root.querySelectorAll('.obn-seat[data-nick]');
      for (var i = 0; i < seats.length; i++) {
        var seat = seats[i];
        if (hitBox(seat, x, y)) {
          return {
            kind: seat.classList.contains('obn-seat--me') ? 'me' : 'seat',
            nick: seat.getAttribute('data-nick') || '',
            el: seat
          };
        }
      }
      return null;
    }

    function paintDropHints(root, card) {
      var game = getChannelState(orbitBuffer(root));
      var me = myNick(pluginOrbit);
      var mePlayer = playerOf(game, me);
      var targets = HAZARDS[card] ? hazardTargets(card, game, me) : [];
      var mineOk = !HAZARDS[card] && canPlayCard(card, mePlayer, game);
      root.querySelectorAll('.obn-seat[data-nick]').forEach(function (seat) {
        if (seat.classList.contains('obn-seat--me')) {
          seat.classList.toggle('obn-seat--drop', mineOk);
          return;
        }
        var nick = String(seat.getAttribute('data-nick') || '').toLowerCase();
        var ok = targets.some(function (p) { return String(p.nick || '').toLowerCase() === nick; });
        seat.classList.toggle('obn-seat--drop', ok);
      });
      var discard = root.querySelector('[data-drop="discard"]');
      if (discard) discard.classList.add('obn-pile--drop');
    }

    function orbitBuffer(root) {
      return (pluginOrbit && pluginOrbit.state && pluginOrbit.state.active && pluginOrbit.state.active()) || '';
    }

    function finishDrop(orbit, buffer, card, spot) {
      if (!card || !spot || drawPending()) return;
      if (spot.kind === 'discard') {
        sendCmd(orbit, buffer, 'throw', card);
        clearChoice();
        return;
      }
      if (spot.kind === 'me') {
        var ownGame = getChannelState(buffer);
        var ownPlayer = playerOf(ownGame, myNick(orbit));
        if (HAZARDS[card] || !canPlayCard(card, ownPlayer, ownGame)) {
          patchChannel(buffer, {
            toast: pick({
              fr: 'Cette carte ne peut pas aller sur ton jeu.',
              en: 'This card cannot go on your board.'
            })
          });
          return;
        }
        sendCmd(orbit, buffer, 'play', card);
        clearChoice();
        return;
      }
      if (spot.kind !== 'seat' || !HAZARDS[card]) {
        patchChannel(buffer, {
          toast: pick({
            fr: 'Glisse les points sur ton jeu, une attaque sur un joueur, ou une carte sur la défausse.',
            en: 'Drag miles onto your board, an attack onto a player, or a card onto the discard pile.'
          })
        });
        return;
      }
      var game = getChannelState(buffer);
      var allowed = hazardTargets(card, game, myNick(orbit)).some(function (p) {
        return String(p.nick || '').toLowerCase() === String(spot.nick || '').toLowerCase();
      });
      if (!allowed) {
        patchChannel(buffer, {
          block: pick({
            fr: 'Cette attaque ne peut pas viser ' + spot.nick + '.',
            en: 'This attack cannot target ' + spot.nick + '.'
          })
        });
        return;
      }
      sendCmd(orbit, buffer, 'play', card + ' ' + spot.nick);
      clearChoice();
    }

    function bindCardDrag(orbit, root, buffer) {
      var htmlDrag = false;
      root.ondragstart = function (ev) {
        var cardEl = ev.target.closest('.obn-hand .obn-card[data-card]');
        if (!cardEl) return;
        htmlDrag = true;
        dragCard = cardEl.getAttribute('data-card') || '';
        cardEl.classList.add('obn-card--drag');
        if (ev.dataTransfer) {
          ev.dataTransfer.setData('text/plain', dragCard);
          ev.dataTransfer.effectAllowed = 'move';
        }
        paintDropHints(root, dragCard);
      };
      root.ondragover = function (ev) {
        if (!dragCard) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      };
      root.ondrop = function (ev) {
        if (!dragCard) return;
        ev.preventDefault();
        var card = dragCard;
        var spot = dropSpot(root, ev.clientX, ev.clientY);
        dragCard = null;
        htmlDrag = false;
        armSuppressClick();
        clearDragUi(root);
        finishDrop(orbit, buffer, card, spot);
      };
      root.ondragend = function () {
        dragCard = null;
        htmlDrag = false;
        clearDragUi(root);
      };

      root.onpointerdown = function (ev) {
        var cardEl = ev.target.closest('.obn-hand .obn-card[data-card]');
        if (!cardEl || ev.button) return;
        var startX = ev.clientX;
        var startY = ev.clientY;
        var card = cardEl.getAttribute('data-card') || '';
        var moved = false;
        function stop() {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', stop);
        }
        function move(e) {
          if (htmlDrag) {
            stop();
            return;
          }
          if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 8) return;
          moved = true;
          dragCard = card;
          cardEl.classList.add('obn-card--drag');
          paintDropHints(root, card);
          var ghost = document.querySelector('.obn-drag-ghost');
          if (!ghost) {
            ghost = document.createElement('div');
            ghost.className = 'obn-drag-ghost';
            ghost.innerHTML = cardHtml(card, { hero: true });
            document.body.appendChild(ghost);
          }
          ghost.style.left = e.clientX + 'px';
          ghost.style.top = e.clientY + 'px';
        }
        function up(e) {
          stop();
          if (htmlDrag || !moved) return;
          armSuppressClick();
          dragCard = null;
          clearDragUi(root);
          finishDrop(orbit, buffer, card, dropSpot(root, e.clientX, e.clientY));
        }
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', stop);
      };
    }

    function isOrbitAccount(orbit) {
      try {
        if (orbit && orbit.state && typeof orbit.state.account === 'function') {
          var account = String(orbit.state.account() || '').trim();
          if (account && account !== '0' && account !== '*') return true;
        }
        if (orbit && orbit.state && typeof orbit.state.get === 'function') {
          var st = orbit.state.get();
          var stored = String((st && st.account) || '').trim();
          if (stored && stored !== '0' && stored !== '*') return true;
        }
      } catch (eAcc) { /* ignore */ }
      return false;
    }

    function feedbackOverlay() {
      return document.getElementById('obn-feedback-overlay');
    }

    function setFeedbackStatus(text, isErr) {
      var overlay = feedbackOverlay();
      var el = overlay && overlay.querySelector('[data-obn-fb-status]');
      if (!el) return;
      el.hidden = !text;
      el.textContent = text || '';
      el.className = 'obn-fb__status' + (isErr ? ' obn-fb__status--err' : ' obn-fb__status--ok');
    }

    function closeFeedbackModal() {
      var overlay = feedbackOverlay();
      if (!overlay) return;
      (overlay.__obnFbImages || []).forEach(function (item) {
        if (item && item.preview) try { URL.revokeObjectURL(item.preview); } catch (eRev) { /* ignore */ }
      });
      if (overlay.__obnEsc) document.removeEventListener('keydown', overlay.__obnEsc);
      overlay.remove();
    }

    function applyFeedbackResult(ok, kind, code) {
      if (feedbackPending && feedbackPending.timer) {
        try { clearTimeout(feedbackPending.timer); } catch (eT) { /* ignore */ }
      }
      feedbackPending = null;
      var msg;
      if (ok) {
        msg = kind === 'bug'
          ? pick({ fr: 'Merci, le bug a bien été signalé.', en: 'Thanks, the bug has been reported.' })
          : pick({ fr: 'Merci, ta suggestion a bien été enregistrée.', en: 'Thanks, your suggestion has been saved.' });
        setFeedbackStatus(msg, false);
        try { if (pluginOrbit) pluginOrbit.notify('1000 Bornes', msg); } catch (eN) { /* ignore */ }
        setTimeout(closeFeedbackModal, 700);
        return;
      }
      if (code === 'empty') {
        msg = pick({ fr: 'Écris un message avant d’envoyer.', en: 'Write a message before sending.' });
      } else if (code === 'unknown') {
        msg = pick({
          fr: 'Le bot n’a pas reconnu la commande. Recharge le plugin MilleBornes, puis réessaie.',
          en: 'The bot did not recognize the command. Reload the MilleBornes plugin, then try again.'
        });
      } else {
        msg = pick({ fr: 'Envoi impossible. Réessaie dans un instant.', en: 'Could not send. Try again in a moment.' });
      }
      setFeedbackStatus(msg, true);
      var sendBtn = feedbackOverlay() && feedbackOverlay().querySelector('[type="submit"]');
      if (sendBtn) sendBtn.disabled = false;
    }

    function sendFeedbackCmd(orbit, buffer, kind, text, images) {
      if (!orbit || !buffer || !kind) return false;
      if (!botReady(orbit, buffer)) {
        applyFeedbackResult(false, kind, botPresence(orbit, buffer) === 'unknown' ? 'timeout' : 'offline');
        setFeedbackStatus(botPresence(orbit, buffer) === 'unknown'
          ? pick({ fr: 'Recherche du bot 1000 Bornes…', en: 'Looking for the 1000 Bornes bot…' })
          : pick({ fr: 'Le bot 1000 Bornes est absent du salon.', en: 'The 1000 Bornes bot is offline.' }), true);
        return false;
      }
      var target = resolveChannelName(orbit, buffer) || buffer;
      var tags = '+kb=v1;+ev=cmd;+name=' + escapeIrcTag(kind) + ';+arg=' + escapeIrcTag(text);
      if (images) tags += ';+images=' + escapeIrcTag(images);
      try {
        if (orbit.irc && orbit.irc.send) {
          orbit.irc.send('@' + tags + ' TAGMSG ' + target);
          return true;
        }
      } catch (eSend) { /* ignore */ }
      return false;
    }

    function guessImageType(file) {
      var type = String((file && file.type) || '').toLowerCase();
      if (type.indexOf('image/') === 0) return type;
      var name = String((file && file.name) || '').toLowerCase();
      if (/\.png$/i.test(name)) return 'image/png';
      if (/\.gif$/i.test(name)) return 'image/gif';
      if (/\.webp$/i.test(name)) return 'image/webp';
      if (/\.(jpe?g|jfif)$/i.test(name)) return 'image/jpeg';
      if (/\.(heic|heif)$/i.test(name)) return 'image/heic';
      return '';
    }

    function isLikelyImageFile(file) {
      return !!guessImageType(file) || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(String((file && file.name) || ''));
    }

    function makeNamedFile(bits, name, type) {
      try { return new File(bits, name, { type: type }); } catch (eF) {
        var blob = new Blob(bits, { type: type });
        try { blob.name = name; } catch (eN) { /* ignore */ }
        return blob;
      }
    }

    function copyPickedFile(file) {
      var type = guessImageType(file) || 'image/jpeg';
      var name = String(file.name || '').trim() || 'image.jpg';
      if (typeof file.arrayBuffer === 'function') {
        return file.arrayBuffer().then(function (buf) { return makeNamedFile([buf], name, type); });
      }
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('read_failed')); };
        reader.onload = function () { resolve(makeNamedFile([reader.result], name, type)); };
        reader.readAsArrayBuffer(file);
      });
    }

    function transcodeToJpeg(file) {
      var max = 1920;
      function fromBitmap(bmp) {
        var w = bmp.width;
        var h = bmp.height;
        if (w > max || h > max) {
          var scale = Math.min(max / w, max / h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('transcode');
        ctx.drawImage(bmp, 0, 0, w, h);
        if (bmp.close) try { bmp.close(); } catch (eC) { /* ignore */ }
        return new Promise(function (resolve, reject) {
          canvas.toBlob(function (blob) {
            if (!blob) { reject(new Error('transcode')); return; }
            resolve(makeNamedFile([blob], 'image.jpg', 'image/jpeg'));
          }, 'image/jpeg', 0.85);
        });
      }
      if (typeof createImageBitmap === 'function') return createImageBitmap(file).then(fromBitmap);
      return Promise.reject(new Error('invalid_type'));
    }

    function prepareFeedbackImage(file) {
      return copyPickedFile(file).then(function (copied) {
        var type = String(copied.type || '').toLowerCase();
        var ok = type === 'image/jpeg' || type === 'image/png' || type === 'image/gif' || type === 'image/webp';
        var needsJpeg = !ok || copied.size > 5 * 1024 * 1024;
        if (!needsJpeg) return copied;
        return transcodeToJpeg(copied).catch(function () {
          if (ok) return copied;
          throw new Error('invalid_type');
        });
      });
    }

    function requestFilehostToken(orbit) {
      return new Promise(function (resolve, reject) {
        if (filehostWait && filehostWait.cancel) filehostWait.cancel();
        var done = false;
        var unsub = null;
        var timer = setTimeout(function () { finish(new Error('timeout')); }, 10000);
        function finish(err, token) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          filehostWait = null;
          if (unsub) try { unsub(); } catch (eUn) { /* ignore */ }
          if (err) reject(err);
          else resolve(token);
        }
        try {
          unsub = orbit.on('raw', function (msg) {
            if (String(msg.command || '').toUpperCase() !== 'NOTICE') return;
            var text = String((msg.params && msg.params[1]) || (msg.args && msg.args[1]) || msg.trailing || '');
            if (/must be logged in|Identifie-toi|not (logged|identif|authentic)/i.test(text)
                && /FILEHOST|file hosting|fichiers/i.test(text)) {
              finish(new Error('not_identified'));
              return;
            }
            var tok = text.match(/[?&]token=([A-Za-z0-9._\-]+)/);
            if (tok) finish(null, tok[1]);
          });
        } catch (eOn) {
          finish(eOn);
          return;
        }
        filehostWait = { cancel: function () { finish(new Error('cancelled')); } };
        try { orbit.irc.send('FILEHOST'); } catch (eSend) { finish(eSend); }
      });
    }

    function uploadFeedbackImage(orbit, file) {
      var underApp = typeof location !== 'undefined' && String(location.pathname || '').indexOf('/app') === 0;
      var path = underApp ? '/app/upload' : '/upload';
      return requestFilehostToken(orbit).then(function (token) {
        var fd = new FormData();
        fd.append('file', file, String((file && file.name) || 'image.jpg'));
        fd.append('ttl_hours', '24');
        return fetch(path + '?token=' + encodeURIComponent(token), { method: 'POST', body: fd }).then(function (res) {
          if (!res.ok) throw new Error('http_' + res.status);
          return res.json();
        }).then(function (data) {
          if (!data || !data.url) throw new Error('no_url');
          return data.url;
        });
      });
    }

    function renderFbThumbs(overlay) {
      var host = overlay && overlay.querySelector('[data-obn-fb-thumbs]');
      if (!host) return;
      var list = overlay.__obnFbImages || [];
      host.innerHTML = list.map(function (item, i) {
        var src = escHtml(item.preview || item.url || '');
        return '<div class="obn-fb-thumb">' + (src ? '<img src="' + src + '" alt="">' : '') +
          '<button type="button" data-act="fb-img-del" data-i="' + i + '" aria-label="' +
          escHtml(pick({ fr: 'Retirer', en: 'Remove' })) + '">×</button></div>';
      }).join('');
      var attach = overlay.querySelector('[data-act="fb-attach"]');
      if (attach) attach.classList.toggle('obn-fb__attach--off', list.length >= 3);
      var input = overlay.querySelector('[data-obn-fb-file]');
      if (input) input.disabled = list.length >= 3;
    }

    function addFeedbackImage(orbit, overlay, file) {
      var list = overlay.__obnFbImages || [];
      if (list.length >= 3) {
        setFeedbackStatus(pick({ fr: 'Maximum 3 images.', en: 'Maximum 3 images.' }), true);
        return;
      }
      if (!isLikelyImageFile(file)) {
        setFeedbackStatus(pick({ fr: 'Seules les images sont acceptées.', en: 'Only images are accepted.' }), true);
        return;
      }
      if (file.size > 16 * 1024 * 1024) {
        setFeedbackStatus(pick({ fr: 'Image trop lourde (16 Mo max).', en: 'Image too large (16 MB max).' }), true);
        return;
      }
      if (!isOrbitAccount(orbit)) {
        setFeedbackStatus(pick({
          fr: 'Connecte-toi avec ton compte pour joindre une image.',
          en: 'Sign in with your account to attach an image.'
        }), true);
        return;
      }
      var item = { preview: '', url: '', uploading: true };
      try { item.preview = URL.createObjectURL(file); } catch (ePrev) { /* ignore */ }
      list.push(item);
      overlay.__obnFbImages = list;
      renderFbThumbs(overlay);
      setFeedbackStatus(pick({ fr: 'Envoi de l’image…', en: 'Uploading image…' }), false);
      prepareFeedbackImage(file).then(function (ready) {
        if (ready.size > 16 * 1024 * 1024) throw new Error('too_large');
        return uploadFeedbackImage(orbit, ready);
      }).then(function (url) {
        item.url = url;
        item.uploading = false;
        renderFbThumbs(overlay);
        setFeedbackStatus('', false);
      }).catch(function (err) {
        var msg = String((err && err.message) || err || '').toLowerCase();
        var idx = list.indexOf(item);
        if (idx >= 0) list.splice(idx, 1);
        if (item.preview) try { URL.revokeObjectURL(item.preview); } catch (eR) { /* ignore */ }
        renderFbThumbs(overlay);
        if (msg === 'not_identified') {
          setFeedbackStatus(pick({
            fr: 'Connecte-toi avec ton compte pour joindre une image.',
            en: 'Sign in with your account to attach an image.'
          }), true);
        } else if (msg.indexOf('too_large') >= 0 || msg.indexOf('413') >= 0) {
          setFeedbackStatus(pick({ fr: 'Image trop lourde (16 Mo max).', en: 'Image too large (16 MB max).' }), true);
        } else {
          setFeedbackStatus(pick({ fr: 'Impossible d’envoyer l’image.', en: 'Could not upload the image.' }), true);
        }
      });
    }

    function openFeedbackModal(orbit, buffer, kind) {
      kind = kind === 'bug' ? 'bug' : 'suggestion';
      if (!orbit || !buffer) return;
      closeFeedbackModal();
      var title = kind === 'bug'
        ? pick({ fr: 'Signaler un bug', en: 'Report a bug' })
        : pick({ fr: 'Proposer une amélioration', en: 'Suggest an improvement' });
      var hint = kind === 'bug'
        ? pick({
          fr: 'Décris ce qui ne va pas (quand, où, ce que tu attendais). L’équipe le reçoit sans passer par le tchat.',
          en: 'Describe what went wrong (when, where, what you expected). The team receives it without going through chat.'
        })
        : pick({
          fr: 'Une idée, un avis, une amélioration… Ton message est envoyé à l’équipe.',
          en: 'An idea, some feedback, an improvement… Your message goes to the team.'
        });
      var placeholder = kind === 'bug'
        ? pick({ fr: 'Ex. : le tableau live ne se met pas à jour…', en: 'E.g. the live board does not update…' })
        : pick({ fr: 'Ex. : afficher le score près de la main…', en: 'E.g. show the score next to the hand…' });
      var canAttach = isOrbitAccount(orbit);
      var overlay = document.createElement('div');
      overlay.id = 'obn-feedback-overlay';
      overlay.__obnFbImages = [];
      overlay.innerHTML =
        '<div class="obn-fb" role="dialog" aria-modal="true" aria-label="' + escHtml(title) + '">' +
          '<div class="obn-fb__head"><h3>' + (kind === 'bug' ? '🐞 ' : '💡 ') + escHtml(title) + '</h3>' +
          '<button type="button" class="obn-fb__x" data-act="fb-close" aria-label="' +
            escHtml(pick({ fr: 'Fermer', en: 'Close' })) + '">✕</button></div>' +
          '<form data-obn-fb>' +
            '<p class="obn-fb__hint">' + escHtml(hint) + '</p>' +
            '<textarea name="msg" maxlength="350" rows="5" required placeholder="' + escHtml(placeholder) + '"></textarea>' +
            (canAttach
              ? ('<label class="obn-fb__attach" data-act="fb-attach"><input type="file" accept="image/*" data-obn-fb-file>📎 ' +
                escHtml(pick({ fr: 'Joindre une image', en: 'Attach an image' })) + '</label>' +
                '<p class="obn-fb__note">' + escHtml(pick({
                  fr: 'Jusqu’à 3 images (jpg, png, gif, webp). Sur téléphone, préfère une capture d’écran ou une photo enregistrée en JPG.',
                  en: 'Up to 3 images (jpg, png, gif, webp). On a phone, prefer a screenshot or a JPG photo.'
                })) + '</p><div class="obn-fb-thumbs" data-obn-fb-thumbs></div>')
              : ('<p class="obn-fb__note">' + escHtml(pick({
                fr: 'Pour joindre une capture d’écran, connecte-toi avec ton compte EntreNous.',
                en: 'To attach a screenshot, sign in with your EntreNous account.'
              })) + '</p>')) +
            '<p class="obn-fb__status" data-obn-fb-status hidden></p>' +
            '<button type="submit" class="obn-fb__send">' + escHtml(pick({ fr: 'Envoyer', en: 'Send' })) + '</button>' +
          '</form></div>';
      overlay.addEventListener('click', function (ev) {
        if (ev.target === overlay || (ev.target.closest && ev.target.closest('[data-act="fb-close"]'))) {
          closeFeedbackModal();
          return;
        }
        var rm = ev.target.closest && ev.target.closest('[data-act="fb-img-del"]');
        if (!rm) return;
        var idx = Number(rm.getAttribute('data-i'));
        var list = overlay.__obnFbImages || [];
        if (idx >= 0 && idx < list.length) {
          if (list[idx].preview) try { URL.revokeObjectURL(list[idx].preview); } catch (eRev) { /* ignore */ }
          list.splice(idx, 1);
          renderFbThumbs(overlay);
        }
      });
      var fileInput = overlay.querySelector('[data-obn-fb-file]');
      if (fileInput) {
        fileInput.addEventListener('change', function () {
          var file = fileInput.files && fileInput.files[0];
          if (!file) return;
          copyPickedFile(file).then(function (copied) {
            try { fileInput.value = ''; } catch (eClr) { /* ignore */ }
            addFeedbackImage(orbit, overlay, copied);
          }).catch(function () {
            try { fileInput.value = ''; } catch (eClr2) { /* ignore */ }
            setFeedbackStatus(pick({ fr: 'Impossible de lire l’image.', en: 'Could not read the image.' }), true);
          });
        });
      }
      overlay.querySelector('form').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var area = overlay.querySelector('textarea');
        var text = area ? String(area.value || '').trim() : '';
        if (!text) {
          setFeedbackStatus(pick({ fr: 'Écris un message avant d’envoyer.', en: 'Write a message before sending.' }), true);
          return;
        }
        var imgs = (overlay.__obnFbImages || []).filter(function (item) { return item && item.url && !item.uploading; });
        if ((overlay.__obnFbImages || []).some(function (item) { return item && item.uploading; })) {
          setFeedbackStatus(pick({ fr: 'Attends la fin de l’envoi de l’image…', en: 'Wait until the image upload finishes…' }), true);
          return;
        }
        var btn = overlay.querySelector('[type="submit"]');
        if (btn) btn.disabled = true;
        setFeedbackStatus(pick({ fr: 'Envoi…', en: 'Sending…' }), false);
        if (feedbackPending && feedbackPending.timer) {
          try { clearTimeout(feedbackPending.timer); } catch (e4) { /* ignore */ }
        }
        feedbackPending = {
          kind: kind,
          timer: setTimeout(function () { applyFeedbackResult(false, kind, 'timeout'); }, 8000)
        };
        var extra = imgs.length ? imgs.map(function (item) { return item.url; }).join(',') : '';
        if (!sendFeedbackCmd(orbit, buffer, kind, text.slice(0, 350), extra)) {
          if (feedbackPending && feedbackPending.timer) clearTimeout(feedbackPending.timer);
          feedbackPending = null;
          if (btn) btn.disabled = false;
        }
      });
      overlay.__obnEsc = function (ev) {
        if (ev.key === 'Escape') closeFeedbackModal();
      };
      document.addEventListener('keydown', overlay.__obnEsc);
      document.body.appendChild(overlay);
      var focus = overlay.querySelector('textarea');
      if (focus) try { focus.focus(); } catch (eF) { /* ignore */ }
    }

    function renderDomPanel(orbit, root) {
      var buffer = orbit.state.active();
      var on = isBornesChannel(orbit, buffer);
      var c = cfg(orbit);
      var mode = getViewMode(orbit);
      if (!on) {
        root.hidden = true;
        root.innerHTML = '';
        clearShellLayout();
        return;
      }
      var game = shownGame(getChannelState(buffer));
      var presence = noteBotPresence(orbit, buffer);
      var botOffline = presence !== 'present';
      if (game.phase === 'idle' && !c.showWhenIdle && !botOffline) {
        root.hidden = true;
        clearShellLayout();
        return;
      }
      root.hidden = false;
      root.classList.toggle('obn-panel--large', cardSize(orbit) === 'large');
      root.classList.toggle('obn-panel--offline', botOffline);
      var left = botOffline ? 0 : remainingOf(game);
      var hand = visibleHand(buffer);
      var badge = botOffline
        ? (presence === 'unknown'
          ? pick({ fr: 'Connexion', en: 'Connecting' })
          : pick({ fr: 'Bot absent', en: 'Bot offline' }))
        : phaseBadge(game);
      var toast = botOffline
        ? (presence === 'unknown'
          ? pick({ fr: 'Recherche du bot 1000 Bornes…', en: 'Looking for the 1000 Bornes bot…' })
          : pick({ fr: 'Bot 1000 Bornes déconnecté', en: '1000 Bornes bot disconnected' }))
        : (game.toast || '');
      root.innerHTML =
        '<div class="obn-head">' +
          '<span class="obn-head__logo">1000</span>' +
          '<span class="obn-head__title">Bornes</span>' +
          '<span class="obn-head__badge">' + escHtml(badge) + '</span>' +
          '<span class="obn-toast">' + escHtml(toast) + '</span>' +
          (left ? '<span class="obn-clock">' + left + 's</span>' : '') +
          viewBtns(mode) +
        '</div>' +
        waitBotHtml(resolveChannelName(orbit, buffer) || buffer) +
        '<div class="obn-stage">' + (botOffline ? offlineHtml(presence) : stageHtml(orbit, game, hand)) + '</div>' +
        modalHtml(orbit, game);

      bindCardDrag(orbit, root, buffer);
      root.onclick = function (ev) {
        if (suppressClick) {
          suppressClick = false;
          ev.preventDefault();
          return;
        }
        var closer = ev.target.closest('[data-act="modal-close"]');
        if (closer && (ev.target === closer || ev.target.classList.contains('obn-modal'))) {
          modalKind = '';
          emit();
          return;
        }
        var btn = ev.target.closest('[data-act]');
        if (headMenuOpen && !ev.target.closest('.obn-head__menu') && !(btn && btn.getAttribute('data-act') === 'head-menu')) {
          headMenuOpen = false;
          if (!btn) { emit(); return; }
        }
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'head-menu') { headMenuOpen = !headMenuOpen; emit(); return; }
        if (act === 'view-full') { headMenuOpen = false; setViewMode(orbit, VIEW_FULL); return; }
        if (act === 'view-split') { headMenuOpen = false; setViewMode(orbit, VIEW_SPLIT); return; }
        if (act === 'view-chat') { headMenuOpen = false; setViewMode(orbit, VIEW_CHAT); return; }
        if (act === 'bug' || act === 'suggest') {
          headMenuOpen = false;
          modalKind = '';
          emit();
          openFeedbackModal(orbit, buffer, act === 'bug' ? 'bug' : 'suggestion');
          return;
        }
        if (act === 'help') { headMenuOpen = false; modalKind = 'help'; emit(); return; }
        if (act === 'rules') { headMenuOpen = false; modalKind = 'rules'; emit(); return; }
        if (act === 'settings') { headMenuOpen = false; modalKind = 'settings'; emit(); return; }
        if (act === 'card-normal') { try { orbit.storage.set(STORAGE_CARD, 'normal'); } catch (e) {} emit(); return; }
        if (act === 'card-large') { try { orbit.storage.set(STORAGE_CARD, 'large'); } catch (e) {} emit(); return; }
        if (act === 'toggle-hints') {
          try { orbit.storage.set(STORAGE_HINTS, hintsOn(orbit) ? '0' : '1'); } catch (e) {}
          emit();
          return;
        }
        if (act === 'rule-nogr' || act === 'rule-over' || act === 'rule-fromdisc') {
          var current = getChannelState(buffer);
          if (current.phase === 'play') {
            if (!isNextStarter(orbit, current)) return;
            var upcoming = { nogr: !!current.nnogr, over: !!current.nover, fromdisc: !!current.nfromdisc };
            if (act === 'rule-nogr') upcoming.nogr = !upcoming.nogr;
            else if (act === 'rule-over') upcoming.over = !upcoming.over;
            else upcoming.fromdisc = !upcoming.fromdisc;
            patchChannel(buffer, { nnogr: upcoming.nogr, nover: upcoming.over, nfromdisc: upcoming.fromdisc });
            sendCmd(orbit, buffer, 'rules', rulesArg(upcoming));
            return;
          }
          if (current.phase === 'join' && !isStarter(orbit, current) && current.starter) return;
          var next = shownRules(orbit, current);
          if (act === 'rule-nogr') next.nogr = !next.nogr;
          else if (act === 'rule-over') next.over = !next.over;
          else next.fromdisc = !next.fromdisc;
          saveLocalRules(orbit, next);
          if (current.phase === 'join' && isStarter(orbit, current)) {
            patchChannel(buffer, { nogr: next.nogr, over: next.over, fromdisc: next.fromdisc });
            sendCmd(orbit, buffer, 'rules', rulesArg(next));
          } else {
            emit();
          }
          return;
        }
        if (act === 'draw-deck') { sendCmd(orbit, buffer, 'draw'); return; }
        if (act === 'draw-disc') { sendCmd(orbit, buffer, 'drawdisc'); return; }
        if (act === 'start') {
          var startState = getChannelState(buffer);
          if (startState.endBoard && startState.phase === 'join') {
            patchChannel(buffer, { endBoard: null, endHand: [] });
            return;
          }
          sendCmd(orbit, buffer, 'go', rulesArg(localRules(orbit)));
          return;
        }
        if (act === 'join') { sendCmd(orbit, buffer, 'go', rulesArg(localRules(orbit))); return; }
        if (act === 'go') { sendCmd(orbit, buffer, 'start'); return; }
        if (act === 'solo') { sendCmd(orbit, buffer, 'solo', rulesArg(localRules(orbit))); return; }
        if (act === 'leave') { sendCmd(orbit, buffer, 'abandon'); return; }
        if (act === 'select') {
          if (drawPending()) return;
          var card = btn.getAttribute('data-card') || '';
          var index = Number(btn.getAttribute('data-index'));
          if (!card || !isFinite(index)) return;
          if (throwMode) {
            sendCmd(orbit, buffer, 'throw', card);
            clearChoice();
            return;
          }
          var gameNow = getChannelState(buffer);
          var meNow = playerOf(gameNow, myNick(orbit));
          var again = selectedIndex === index;
          if (!again) {
            selectedCard = card;
            selectedIndex = index;
            throwMode = false;
            if (!canPlayCard(card, meNow, gameNow)) {
              pickTarget = false;
              urgeThrow = true;
            } else if (HAZARDS[card]) {
              pickTarget = true;
              urgeThrow = false;
            } else {
              pickTarget = false;
              urgeThrow = false;
            }
            emit();
            return;
          }
          if (!canPlayCard(card, meNow, gameNow) || HAZARDS[card]) {
            emit();
            return;
          }
          sendCmd(orbit, buffer, 'play', card);
          clearChoice();
          return;
        }
        if (act === 'throw') {
          if (throwMode) {
            clearChoice();
            emit();
            return;
          }
          if (selectedCard) {
            var gameThrow = getChannelState(buffer);
            var meThrow = playerOf(gameThrow, myNick(orbit));
            if (urgeThrow || HAZARDS[selectedCard] || !canPlayCard(selectedCard, meThrow, gameThrow)) {
              sendCmd(orbit, buffer, 'throw', selectedCard);
              clearChoice();
              return;
            }
          }
          throwMode = true;
          selectedCard = '';
          selectedIndex = -1;
          pickTarget = false;
          emit();
          return;
        }
        if (act === 'target') {
          var nick = btn.getAttribute('data-nick') || '';
          if (selectedCard && nick) {
            sendCmd(orbit, buffer, 'play', selectedCard + ' ' + nick);
            clearChoice();
          }
        }
      };
      applyViewMode(orbit, mode);
      fitArena(root);
      fitHand(root);
      fitMeBlock(root);
      paintMoveFx(root);
    }

    function seatByNick(root, nick) {
      if (!root || !nick) return null;
      var seats = root.querySelectorAll('.obn-seat[data-nick]');
      var want = String(nick).toLowerCase();
      for (var i = 0; i < seats.length; i++) {
        if (String(seats[i].getAttribute('data-nick') || '').toLowerCase() === want) return seats[i];
      }
      return null;
    }

    function sameFx(a, b) {
      if (!a || !b || a.card !== b.card) return false;
      var place = { play: 1, hit: 1, throw: 1 };
      if (place[a.kind] && place[b.kind] && a.kind !== 'throw' && b.kind !== 'throw') return true;
      if (a.kind !== b.kind) return false;
      if (a.kind === 'draw' || a.kind === 'hit') return true;
      return String(a.nick || '') === String(b.nick || '');
    }

    function drawPending() {
      if (heldDraw) return true;
      if (moveFx && moveFx.kind === 'draw') return true;
      if (fxQueue.some(function (item) { return item && item.kind === 'draw'; })) return true;
      if (!pluginOrbit || !pluginOrbit.state || !pluginOrbit.state.active) return false;
      var channel = pluginOrbit.state.active();
      if (!channel) return false;
      var me = playerOf(getChannelState(channel), myNick(pluginOrbit));
      if (!me) return false;
      return Number(me.count || 0) > visibleHand(channel).length;
    }

    function fxBusy() {
      return !!(moveFx || fxQueue.length);
    }

    function queueFx(fx) {
      if (!fx || !fx.card) return;
      if (sameFx(moveFx, fx)) return;
      if (fxQueue.some(function (item) { return sameFx(item, fx); })) return;
      fx.started = fx.started || Date.now();
      if (fx.kind === 'draw') {
        if (!moveFx) {
          moveFx = fx;
          return;
        }
        fxQueue.push(fx);
        return;
      }
      var drawAt = -1;
      for (var i = 0; i < fxQueue.length; i++) {
        if (fxQueue[i] && fxQueue[i].kind === 'draw') {
          drawAt = i;
          break;
        }
      }
      if (!moveFx) {
        moveFx = fx;
        return;
      }
      if (drawAt >= 0) fxQueue.splice(drawAt, 0, fx);
      else fxQueue.push(fx);
    }

    function finishMoveFx() {
      var layer = document.querySelector('#obn-dom-panel .obn-fly');
      if (layer) layer.remove();
      var finished = moveFx;
      moveFx = null;
      if (finished && finished.kind === 'draw') heldDraw = '';
      if (finished && finished.kind === 'hit') heldHit = null;
      if (finished && (finished.kind === 'play' || finished.kind === 'throw')) heldPlace = null;
      if (fxQueue.length) {
        moveFx = fxQueue.shift();
        moveFx.started = Date.now();
        if (moveFx.kind === 'draw') heldDraw = moveFx.card;
      }
      emit();
    }

    function paintMoveFx(root) {
      if (!root || !moveFx || !moveFx.card) return;
      var elapsed = Date.now() - Number(moveFx.started || 0);
      var closeup = moveFx.kind === 'draw' || moveFx.kind === 'hit' || moveFx.kind === 'play' || moveFx.kind === 'throw';
      var holdMs = closeup ? 2000 : 0;
      var slideMs = 850;
      var total = holdMs + slideMs;
      if (elapsed > total) {
        finishMoveFx();
        return;
      }
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var old = root.querySelector('.obn-fly');
      if (old) old.remove();
      var layer = document.createElement('div');
      layer.className = 'obn-fly' + (closeup && elapsed < holdMs ? ' obn-fly--close' : '');
      layer.setAttribute('aria-live', 'polite');
      if (closeup && elapsed < holdMs) {
        var show = document.createElement('div');
        show.className = 'obn-fly__show';
        show.style.animationDelay = (-elapsed / 1000) + 's';
        show.innerHTML = cardHtml(moveFx.card, { hero: true });
        var label = document.createElement('div');
        label.className = 'obn-fly__label';
        var actor = moveFx.nick || '';
        label.textContent = moveFx.kind === 'draw'
          ? pick({ fr: 'Tu pioches', en: 'You draw' })
          : (moveFx.kind === 'throw'
            ? pick({
              fr: (actor || 'Un joueur') + ' jette la carte',
              en: (actor || 'A player') + ' discards the card'
            })
            : pick({
              fr: (actor || 'Un joueur') + ' joue la carte',
              en: (actor || 'A player') + ' plays the card'
            }));
        show.appendChild(label);
        layer.appendChild(show);
        root.appendChild(layer);
        clearTimeout(paintMoveFx._t);
        paintMoveFx._t = setTimeout(function () {
          var panel = document.getElementById('obn-dom-panel');
          if (panel) paintMoveFx(panel);
        }, Math.max(40, holdMs - elapsed));
        return;
      }
      if (reduce) {
        finishMoveFx();
        return;
      }
      var fromEl = null;
      var toEl = null;
      fromEl = root;
      if (moveFx.kind === 'draw') toEl = root.querySelector('.obn-hand');
      else if (moveFx.kind === 'hit') toEl = seatByNick(root, myNick(pluginOrbit));
      else if (moveFx.kind === 'throw' || moveFx.act === 'throw') {
        toEl = root.querySelector('.obn-pile--discard .obn-card') || root.querySelector('.obn-pile--discard');
      } else if (moveFx.target) toEl = seatByNick(root, moveFx.target);
      else toEl = seatByNick(root, moveFx.nick);
      if (!fromEl || !toEl) {
        finishMoveFx();
        return;
      }
      var face = document.createElement('div');
      face.className = 'obn-fly__card' + (closeup ? ' obn-fly__card--big' : '');
      face.innerHTML = cardHtml(moveFx.card, closeup ? { hero: true } : {});
      var rootBox = root.getBoundingClientRect();
      var from = closeup
        ? { left: rootBox.left + rootBox.width / 2 - 46, top: rootBox.top + rootBox.height * 0.28, width: 92, height: 132 }
        : fromEl.getBoundingClientRect();
      var to = toEl.getBoundingClientRect();
      var halfW = closeup ? 46 : 28;
      var halfH = closeup ? 66 : 40;
      var left = from.left - rootBox.left + from.width / 2 - halfW;
      var top = from.top - rootBox.top + from.height / 2 - halfH;
      var slideElapsed = Math.max(0, elapsed - holdMs);
      face.style.left = Math.round(left) + 'px';
      face.style.top = Math.round(top) + 'px';
      face.style.setProperty('--dx', Math.round((to.left + to.width / 2) - (rootBox.left + left + halfW)) + 'px');
      face.style.setProperty('--dy', Math.round((to.top + to.height / 2) - (rootBox.top + top + halfH)) + 'px');
      face.style.animationDelay = (-slideElapsed / 1000) + 's';
      layer.appendChild(face);
      root.appendChild(layer);
      clearTimeout(paintMoveFx._t);
      paintMoveFx._t = setTimeout(finishMoveFx, Math.max(80, total - elapsed));
    }

    function mountDomPanel(orbit) {
      var on = isBornesChannel(orbit, orbit.state.active());
      var root = document.getElementById('obn-dom-panel');
      if (!on || isBouncerSession(orbit)) {
        if (root) {
          root.hidden = true;
          root.innerHTML = '';
        }
        clearShellLayout();
        return;
      }
      if (!root) {
        root = document.createElement('div');
        root.id = 'obn-dom-panel';
        root.className = 'obn-panel';
        root.setAttribute('role', 'region');
        root.setAttribute('aria-label', '1000 Bornes');
      }
      if (!root.__obnPointer) {
        root.__obnPointer = true;
        root.addEventListener('pointerdown', function (ev) {
          if (ev.button) return;
          panelPointer = true;
        });
      }
      var main = document.querySelector('.main');
      var topbar = main && main.querySelector('.topbar');
      if (!main || !topbar) return;
      if (root.parentNode !== main) {
        topbar.insertAdjacentElement('afterend', root);
      }
      renderDomPanel(orbit, root);
    }

    Orbit.plugin('orbit-bornes', function (orbit, log) {
      pluginOrbit = orbit;
      viewMode = getViewMode(orbit);
      injectStyles();
      console.info('[orbit-bornes] loaded v' + BORNES_VER);
      setTimeout(function () { chatBadgeArmed = true; }, 800);
      if (orbit.requireVisualDisplay) {
        orbit.requireVisualDisplay({
          label: '1000 Bornes',
          inChannel: function (ch) { return isBornesChannel(orbit, ch); }
        });
      }

      function syncDom() {
        if (panelPointer) {
          panelRenderPending = true;
          return;
        }
        try { mountDomPanel(orbit); } catch (e) { console.error('[orbit-bornes] panel', e); }
      }

      function releasePanelPointer() {
        if (!panelPointer) return;
        panelPointer = false;
        if (!panelRenderPending) return;
        panelRenderPending = false;
        syncDom();
      }

      window.addEventListener('pointerup', function () {
        setTimeout(releasePanelPointer, 0);
      });
      window.addEventListener('pointercancel', function () {
        setTimeout(releasePanelPointer, 0);
      });

      subscribe(function () { syncDom(); });
      window.addEventListener('resize', fitPanelToViewport);
      window.addEventListener('orientationchange', fitPanelToViewport);
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', fitPanelToViewport);
        window.visualViewport.addEventListener('scroll', fitPanelToViewport);
      }

      orbit.on('raw', function (msg) {
        var cmd = String(msg.command || '').toUpperCase();
        if (cmd === 'PRIVMSG' || cmd === 'NOTICE') {
          noteIncomingChat(orbit, msg);
          return;
        }
        if (cmd === 'JOIN' || cmd === 'PART' || cmd === 'QUIT' || cmd === 'KICK'
            || cmd === 'NICK' || cmd === '353' || cmd === '366') {
          syncDom();
          setTimeout(function () {
            syncDom();
            recoverGame(orbit, orbit.state.active());
          }, 0);
          return;
        }
        if (cmd !== 'TAGMSG') return;
        var tags = msg.tags || {};
        if (tagVal(tags, KB) !== 'v1') return;
        var target = (msg.params && msg.params[0]) || '';
        if (!isChannelName(target)) {
          handlePrivate(tags);
          log('orbit-bornes', tagVal(tags, EV), 'private');
          return;
        }
        if (!isBornesChannel(orbit, target)) return;
        handleEvent(target, tags);
        log('orbit-bornes', tagVal(tags, EV), target);
      });

      orbit.on('buffer.active', function () {
        var buf = orbit.state.active();
        clearChoice();
        recoverGame(orbit, buf);
        syncDom();
      });
      orbit.on('connected', function () {
        syncDom();
        recoverGame(orbit, orbit.state.active());
      });
      orbit.on('status', syncDom);
      setTimeout(function () {
        syncDom();
        recoverGame(orbit, orbit.state.active());
      }, 0);
      setTimeout(function () {
        recoverGame(orbit, orbit.state.active());
      }, 900);
      setInterval(function () {
        var buf = orbit.state.active();
        if (!buf || !isBornesChannel(orbit, buf)) return;
        var key = normChan(resolveChannelName(orbit, buf) || buf);
        var presence = botPresence(orbit, buf);
        if (botPresenceAt[key] !== presence) {
          syncDom();
          if (presence === 'present') recoverGame(orbit, buf);
          return;
        }
        var root = document.getElementById('obn-dom-panel');
        if (!root || root.hidden) return;
        if (presence !== 'present') return;
        var game = getChannelState(buf);
        paintCountdown(root, remainingOf(game));
        paintElapsed(root, game);
      }, 250);

      orbit.addCommand('bornes', {
        help: pick({ fr: 'Lancer une partie de 1000 Bornes', en: 'Start a 1000 Bornes game' }),
        run: function () {
          var buf = orbit.state.active();
          if (!buf || !isBornesChannel(orbit, buf)) {
            orbit.notify('1000 Bornes', pick({ fr: 'Ouvrez #1000Bornes.chat d\'abord.', en: 'Open #1000Bornes.chat first.' }));
            return;
          }
          if (!botReady(orbit, buf)) {
            orbit.notify('1000 Bornes', pick({
              fr: 'Le jeu n\'est pas disponible actuellement (bot absent).',
              en: 'The game is not available right now (bot offline).'
            }));
            return;
          }
          sendCmd(orbit, buf, 'go');
        }
      });

      log('orbit-bornes ready');
    });
  }

  boot(0);
})();
