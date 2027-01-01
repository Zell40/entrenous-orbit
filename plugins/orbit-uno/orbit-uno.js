/*!
 * orbit-uno — table Uno visuelle pour le bot Limnoria Uno (EntreNous)
 * TAGMSG IRCv3 : +un=v1 +ev=<event>
 * Commandes : @+un=v1;+ev=cmd;+name=<cmd> TAGMSG #Uno.chat
 */
(function () {
  'use strict';

  var UNO_VER = 50;
  var UN = '+un';
  var EV = '+ev';
  var VIEW_FULL = 'full';
  var VIEW_SPLIT = 'split';
  var VIEW_CHAT = 'chat';
  var STORAGE_VIEW = 'ounoViewMode';
  var STORAGE_CARD = 'ounoCardSize';
  var STORAGE_HINTS = 'ounoHints';
  var STORAGE_TOUR_DONE = 'ounoTourDone';
  var COLORS = {
    R: { id: 'R', name: 'Rouge', hex: '#E31C23', ink: '#fff' },
    V: { id: 'V', name: 'Vert', hex: '#00A651', ink: '#fff' },
    B: { id: 'B', name: 'Bleu', hex: '#0072CE', ink: '#fff' },
    J: { id: 'J', name: 'Jaune', hex: '#FFD100', ink: '#111' }
  };

  function boot(retry) {
    if (typeof Orbit === 'undefined' || !Orbit.plugin) {
      if (retry < 80) setTimeout(function () { boot(retry + 1); }, 50);
      else console.error('[orbit-uno] Orbit API unavailable after retries');
      return;
    }
    if (window.__ORBIT_UNO__ === UNO_VER) return;
    window.__ORBIT_UNO__ = UNO_VER;

    var pluginOrbit = null;
    var store = { byChannel: {}, hands: {}, rev: 0, listeners: [] };
    var botPresenceAt = Object.create(null);
    var syncAt = Object.create(null);
    var playCountsReady = Object.create(null);
    var openingTable = Object.create(null);
    var pendingDraws = [];
    var pendingPlays = [];
    var pendingCmd = Object.create(null);
    var pendingShowTimers = Object.create(null);
    var pendingGiveUpTimers = Object.create(null);
    var shownHands = Object.create(null);
    var heldHands = Object.create(null);
    var heldHandTimers = Object.create(null);
    var playHoldUntil = 0;
    var viewMode = VIEW_FULL;
    var chatUnread = 0;
    var chatBadgeArmed = false;
    var modalKind = '';
    var headMenuOpen = false;
    var tourIndex = 0;
    var tourActive = false;
    var tourForced = false;
    var tourEscHandler = null;
    var tourTimer = 0;
    var lastWin = null;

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
      var c = (orbit.config().uno) || {};
      var channels = c.channels;
      if (!Array.isArray(channels) || !channels.length) channels = ['#Uno.chat'];
      return {
        channels: channels.map(normChan),
        channelsAll: channels.some(function (ch) { return ch === '*'; }),
        showWhenIdle: c.showWhenIdle !== false,
        defaultCollapsed: !!c.defaultCollapsed,
        botNicks: Array.isArray(c.botNicks) && c.botNicks.length
          ? c.botNicks.map(function (n) { return String(n || '').toLowerCase(); })
          : ['uno', 'ia']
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

    function isUnoChannel(orbit, channelKey) {
      if (!channelKey) return false;
      var name = String(resolveChannelName(orbit, channelKey) || '').trim();
      if (!isChannelName(name)) return false;
      var n = normChan(name);
      if (/uno/i.test(n)) return true;
      var c = cfg(orbit);
      if (c.channelsAll) return true;
      return c.channels.indexOf(n) >= 0;
    }

    function memberNickKey(key, member) {
      var n = (member && (member.nick || member.name)) || key;
      return String(n || '').toLowerCase().replace(/^[@+%~&]/, '');
    }

    function ircBotNicks(orbit) {
      var bots = cfg(orbit).botNicks.filter(function (n) {
        return n && n !== 'ia' && !/^ia\d+$/.test(n);
      });
      return bots.length ? bots : ['uno'];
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

    function unoBotPresence(orbit, bufferKey) {
      if (!orbit || !bufferKey) return 'unknown';
      var found = findChannelBuffer(orbit, bufferKey);
      var buf = found.buf;
      if (!buf) return 'unknown';
      var nicks = channelMemberNicks(buf);
      var bots = ircBotNicks(orbit);
      if (nicks.some(function (n) { return bots.indexOf(n) >= 0; })) return 'present';
      var me = myNickKey(orbit);
      var hasMe = me && nicks.indexOf(me) >= 0;
      if (hasMe || (buf.joined && nicks.length > 0)) return 'absent';
      return 'unknown';
    }

    function unoBotReady(orbit, bufferKey) {
      return unoBotPresence(orbit, bufferKey) === 'present';
    }

    function noteBotPresence(orbit, bufferKey) {
      var key = normChan(resolveChannelName(orbit, bufferKey) || bufferKey);
      var presence = unoBotPresence(orbit, bufferKey);
      var prev = botPresenceAt[key];
      botPresenceAt[key] = presence;
      if (presence === 'present' && prev && prev !== 'present') requestSync(orbit, bufferKey);
      return presence;
    }

    function offlineHtml(presence) {
      if (presence === 'unknown') {
        return '<div class="ouno-idle ouno-offline" role="status">' +
          '<div class="ouno-idle__logo">UNO</div>' +
          '<p>' + escHtml(pick({ fr: 'Connexion au jeu…', en: 'Connecting to the game…' })) + '</p>' +
          '<p class="ouno-offline__txt">' + escHtml(pick({
            fr: 'Recherche du bot Uno dans le salon…',
            en: 'Looking for the Uno bot in the channel…'
          })) + '</p></div>';
      }
      return '<div class="ouno-idle ouno-offline" role="status">' +
        '<div class="ouno-idle__logo">UNO</div>' +
        '<span class="ouno-offline__badge">' + escHtml(pick({ fr: 'Bot absent', en: 'Bot offline' })) + '</span>' +
        '<p>' + escHtml(pick({
          fr: 'Le jeu n’est pas disponible actuellement',
          en: 'The game is not available right now'
        })) + '</p>' +
        '<p class="ouno-offline__txt">' + escHtml(pick({
          fr: 'Le bot Uno n’est pas dans le salon. La partie reprendra quand il sera reconnecté.',
          en: 'The Uno bot is not in the channel. The game will resume when it reconnects.'
        })) + '</p></div>';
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

    function escHtml(s) {
      return String(s || '').replace(/[&<>"']/g, function (c) {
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

    function isNarrowScreen() {
      return window.matchMedia('(max-width:880px)').matches;
    }

    function chromeBottom() {
      var vv = window.visualViewport;
      var vh = (vv && vv.height) || window.innerHeight || 0;
      var extra = 0;
      function consider(el) {
        if (!el || (el.closest && el.closest('#ouno-dom-panel'))) return;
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
      var root = document.getElementById('ouno-dom-panel');
      var main = document.querySelector('.main');
      if (!root) return;
      var full = document.body.classList.contains('ouno-full');
      var split = document.body.classList.contains('ouno-split');
      if (!full && !split) {
        clearPanelBox(root, main);
        fitHand(root);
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
        fitHand(root);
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
      fitHand(root);
    }

    function clearShellLayout() {
      document.body.classList.remove('ouno-full', 'ouno-split');
      document.documentElement.classList.remove('ouno-full', 'ouno-split');
      var root = document.getElementById('ouno-dom-panel');
      var main = document.querySelector('.main');
      if (root) {
        root.style.display = 'none';
        root.classList.remove('ouno-panel--full', 'ouno-panel--split', 'ouno-panel--chat');
      }
      clearPanelBox(root, main);
    }

    function applyViewMode(orbit, mode) {
      mode = normalizeViewMode(mode);
      viewMode = mode;
      var on = !!(orbit && isUnoChannel(orbit, orbit.state.active()) && !isBouncerSession(orbit));
      if (!on) {
        clearShellLayout();
        return;
      }
      var root = document.getElementById('ouno-dom-panel');
      document.body.classList.toggle('ouno-full', mode === VIEW_FULL);
      document.body.classList.toggle('ouno-split', mode === VIEW_SPLIT);
      document.documentElement.classList.toggle('ouno-full', mode === VIEW_FULL);
      document.documentElement.classList.toggle('ouno-split', mode === VIEW_SPLIT);
      if (!root) return;
      root.hidden = false;
      root.classList.remove('ouno-panel--full', 'ouno-panel--split', 'ouno-panel--chat');
      if (mode === VIEW_CHAT || mode === VIEW_SPLIT) {
        if (chatUnread) chatUnread = 0;
      }
      if (mode === VIEW_CHAT) {
        root.classList.add('ouno-panel--chat');
        root.style.display = '';
        fitPanelToViewport();
        requestAnimationFrame(fitPanelToViewport);
        return;
      }
      root.style.display = '';
      root.classList.add(mode === VIEW_SPLIT ? 'ouno-panel--split' : 'ouno-panel--full');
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
      if (!isUnoChannel(orbit, buf)) return;
      var target = (msg.params && msg.params[0]) || (msg.args && msg.args[0]) || '';
      var cmd = String(msg.command || '').toUpperCase();
      var onGameChan = isChannelName(target) && isUnoChannel(orbit, target);
      var personalNotice = cmd === 'NOTICE' && !isChannelName(target);
      if (!onGameChan && !personalNotice) return;
      var nick = String(msg.nick || '').toLowerCase();
      if (!nick || nick === myNickKey(orbit)) return;
      if (onGameChan && isServiceNick(nick)) return;
      var text = String((msg.params && msg.params[1]) || (msg.args && msg.args[1]) || '');
      if (text.charAt(0) === '\x01' && text.indexOf('ACTION ') !== 0) return;
      chatUnread = Math.min(99, chatUnread + 1);
      var btn = document.querySelector('#ouno-dom-panel [data-act="view-chat"]');
      if (!btn) return;
      btn.classList.add('ouno-head__btn--ping');
      var badge = btn.querySelector('.ouno-head__unread');
      var label = chatUnread > 99 ? '99+' : String(chatUnread);
      if (badge) {
        badge.textContent = label;
        return;
      }
      badge = document.createElement('span');
      badge.className = 'ouno-head__unread';
      badge.textContent = label;
      btn.appendChild(badge);
    }

    function defaultState() {
      return {
        phase: 'idle',
        mode: 'idle',
        top: '',
        color: '',
        turn: '',
        order: [],
        counts: {},
        bots: [],
        deck: 0,
        drew: false,
        picker: '',
        pick: false,
        paused: false,
        played: 0,
        n: 0,
        left: 0,
        deadline: 0,
        toast: '',
        lastEvent: '',
        starter: '',
        winner: '',
        points: 0,
        base: 0,
        cards: 0,
        bonus: 0,
        elapsed: 0,
        records: [],
        tries: 0,
        triesMax: 0,
        nextRound: false,
        waitMore: false,
        ready: [],
        queue: [],
        block: '',
        timeoutNote: '',
        timeoutFresh: false,
        timeoutFrom: '',
        timeoutStamp: '',
        endWhy: '',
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
      var key = normChan(channel);
      if (heldHands[key]) return shownHands[key] || [];
      return store.hands[key] || [];
    }

    function releaseHeldHand(channel) {
      var key = normChan(channel);
      if (!heldHands[key]) return;
      heldHands[key] = false;
      shownHands[key] = (store.hands[key] || []).slice();
      if (heldHandTimers[key]) clearTimeout(heldHandTimers[key]);
      heldHandTimers[key] = 0;
      emit();
    }

    function holdPenaltyHand(channel, visible) {
      var key = normChan(channel);
      if (!heldHands[key]) {
        shownHands[key] = (visible || getHand(channel) || []).slice();
        heldHands[key] = true;
      }
      if (heldHandTimers[key]) clearTimeout(heldHandTimers[key]);
      heldHandTimers[key] = setTimeout(function () {
        releaseHeldHand(channel);
      }, 8000);
    }

    function setHand(channel, cards) {
      var key = normChan(channel);
      var next = cards || [];
      var visible = getHand(channel);
      store.hands[key] = next;
      if (!next.length) {
        heldHands[key] = false;
        shownHands[key] = [];
        if (heldHandTimers[key]) clearTimeout(heldHandTimers[key]);
        heldHandTimers[key] = 0;
      } else {
        var grew = next.length - visible.length;
        if (grew === 2 || grew === 4) holdPenaltyHand(channel, visible);
        else if (!heldHands[key]) shownHands[key] = next.slice();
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

    function parseOrder(raw) {
      return String(raw || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    }

    function parseCounts(raw, order) {
      var out = {};
      var s = String(raw || '');
      if (s.indexOf(':') >= 0) {
        s.split(',').forEach(function (chunk) {
          var p = String(chunk || '').split(':');
          if (p.length < 2 || !p[0]) return;
          out[p[0]] = Number(p[1]) || 0;
        });
        return out;
      }
      s.split(',').forEach(function (n, i) {
        if (order && order[i]) out[order[i]] = Number(n) || 0;
      });
      return out;
    }

    function parseCards(raw) {
      return String(raw || '').split(',').map(function (s) {
        return String(s || '').trim().toUpperCase();
      }).filter(Boolean);
    }

    function remainingOf(game) {
      if (!game || !game.deadline) return Number(game && game.left) || 0;
      return Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
    }

    function countHtml(left) {
      if (!left) return '';
      return '<div class="ouno-count' + (left <= 10 ? ' ouno-count--hot' : '') + '" data-left="' + left + '">' +
        '<span class="ouno-count__num">' + left + '</span>' +
        '<span class="ouno-count__unit">s</span></div>';
    }

    function turnClockText(left) {
      var n = Math.max(0, Number(left) || 0);
      var m = Math.floor(n / 60);
      var s = n % 60;
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function turnClockHtml(game, left) {
      if (!game || game.phase !== 'play' || game.paused || !left) return '';
      return '<div class="ouno-turnclock' + (left <= 15 ? ' ouno-turnclock--hot' : '') + '" data-left="' + left + '">' +
        '<span>' + escHtml(pick({ fr: 'Temps pour répondre', en: 'Time to answer' })) + '</span>' +
        '<b>' + escHtml(turnClockText(left)) + '</b></div>';
    }

    function timeoutText(nick, act, color) {
      var who = nick || pick({ fr: 'Un joueur', en: 'A player' });
      if (act === 'stop') {
        return pick({
          fr: 'La partie s’arrête : plus aucun joueur n’a répondu à temps.',
          en: 'The game stops: nobody answered in time.'
        });
      }
      if (act === 'out') {
        return pick({
          fr: who + ' n’a pas répondu à temps et est retiré de la partie.',
          en: who + ' did not answer in time and is removed from the game.'
        });
      }
      var text = pick({
        fr: who + ' n’a pas répondu à temps. Son tour est passé.',
        en: who + ' did not answer in time. Their turn is skipped.'
      });
      if (color && COLORS[color]) {
        text += ' ' + pick({
          fr: 'Couleur choisie au hasard : ' + COLORS[color].name + '.',
          en: 'Random color: ' + COLORS[color].name + '.'
        });
      }
      return text;
    }

    function paintCountdown(root, left) {
      if (!root) return;
      var label = left ? (root.querySelector('.ouno-turnclock') ? turnClockText(left) : left + 's') : '';
      var head = root.querySelector('.ouno-clock');
      if (head) {
        head.textContent = label;
        head.hidden = !left;
      }
      var turn = root.querySelector('.ouno-turnclock');
      if (turn) {
        turn.hidden = !left;
        var turnNum = turn.querySelector('b');
        if (turnNum) turnNum.textContent = left ? turnClockText(left) : '';
        turn.classList.toggle('ouno-turnclock--hot', left > 0 && left <= 15);
        turn.setAttribute('data-left', String(left || 0));
      }
      var box = root.querySelector('.ouno-count');
      if (!box) return;
      box.hidden = !left;
      var num = box.querySelector('.ouno-count__num');
      if (num) num.textContent = left ? String(left) : '';
      var prev = box.getAttribute('data-left');
      if (left && prev !== String(left)) {
        box.setAttribute('data-left', String(left));
        box.classList.remove('ouno-count--tick');
        void box.offsetWidth;
        box.classList.add('ouno-count--tick');
      }
      box.classList.toggle('ouno-count--hot', left > 0 && left <= 10);
    }

    function countOf(game, nick) {
      var counts = (game && game.counts) || {};
      if (Object.prototype.hasOwnProperty.call(counts, nick)) return Number(counts[nick]) || 0;
      var want = String(nick || '').toLowerCase();
      var keys = Object.keys(counts);
      for (var i = 0; i < keys.length; i++) {
        if (String(keys[i]).toLowerCase() === want) return Number(counts[keys[i]]) || 0;
      }
      return 0;
    }

    function penaltyDraw(top, n) {
      var p = cardParts(top);
      if (n === 2 && p.v === 'P' && COLORS[p.c]) return 2;
      if (n === 4 && p.raw === 'C4') return 4;
      return 0;
    }

    function noteDraws(channel, prev, order, counts, top, color) {
      var key = normChan(channel);
      if (!playCountsReady[key] || !prev || prev.phase !== 'play') return;
      (order || []).forEach(function (nick) {
        var before = countOf(prev, nick);
        var after = countOf({ counts: counts }, nick);
        if (after > before) {
          var n = after - before;
          var penalty = penaltyDraw(top, n);
          pendingDraws.push({
            channel: key,
            nick: nick,
            n: n,
            penalty: penalty,
            card: top,
            chosen: color || ''
          });
          if (penalty && pluginOrbit && String(nick).toLowerCase() === myNickKey(pluginOrbit)) {
            holdPenaltyHand(channel, getHand(channel));
          }
        }
      });
    }

    function noteOpeningDraw(channel, top, order, counts, color) {
      var key = normChan(channel);
      if (cardParts(top).v !== 'P' || !COLORS[cardParts(top).c]) return;
      (order || []).forEach(function (nick) {
        var after = countOf({ counts: counts }, nick);
        if (after > 7) {
          pendingDraws.push({
            channel: key,
            nick: nick,
            n: after - 7,
            penalty: 2,
            card: top,
            chosen: color || cardParts(top).c
          });
          if (pluginOrbit && String(nick).toLowerCase() === myNickKey(pluginOrbit)) {
            var vis = getHand(channel);
            var extra = after - 7;
            if (vis.length > 7) vis = vis.slice(0, Math.max(0, vis.length - extra));
            holdPenaltyHand(channel, vis);
          }
        }
      });
    }

    function victimGain(prev, order, counts, nick) {
      var gain = 0;
      (order || []).forEach(function (other) {
        if (String(other).toLowerCase() === String(nick || '').toLowerCase()) return;
        var delta = countOf({ counts: counts }, other) - countOf(prev, other);
        if (delta > gain) gain = delta;
      });
      return gain;
    }

    function playedWhat(top, color, gain) {
      var raw = String(top || '').toUpperCase();
      if (raw.length === 1 && COLORS[raw]) {
        var wild = gain === 4
          ? pick({ fr: 'un +4', en: 'a +4' })
          : pick({ fr: 'un joker', en: 'a wild' });
        return wild + pick({ fr: ' et choisit ', en: ' and picks ' }) + colorName(raw);
      }
      if (raw === 'C4') return pick({ fr: 'un +4', en: 'a +4' });
      if (raw.charAt(0) === 'C') return pick({ fr: 'un joker', en: 'a wild' });
      var p = cardParts(raw);
      var col = colorName(p.c);
      if (p.v === 'S') return (col ? col + ' ' : '') + pick({ fr: 'Saute', en: 'Skip' });
      if (p.v === 'I') return (col ? col + ' ' : '') + pick({ fr: 'Inverse', en: 'Reverse' });
      if (p.v === 'P') return (col ? col + ' ' : '') + '+2';
      return (col ? col + ' ' : '') + (p.v || raw);
    }

    function playFace(top, gain) {
      var raw = String(top || '').toUpperCase();
      if (raw.length === 1 && COLORS[raw]) return gain === 4 ? 'C4' : 'C';
      return raw;
    }

    function notePlays(channel, prev, order, counts, top, color) {
      var key = normChan(channel);
      if (!playCountsReady[key] || !prev || prev.phase !== 'play') return;
      if (!top) return;
      var actor = '';
      var drops = 0;
      (order || []).forEach(function (nick) {
        var before = countOf(prev, nick);
        var after = countOf({ counts: counts }, nick);
        if (after === before - 1) {
          drops += 1;
          actor = nick;
        } else if (after < before) {
          drops += 2;
        }
      });
      if (drops !== 1 || !actor) return;
      pendingPlays.push({
        channel: key,
        nick: actor,
        card: playFace(top, victimGain(prev, order, counts, actor)),
        chosen: color || (String(top).length === 1 ? String(top).toUpperCase() : ''),
        what: playedWhat(top, color, victimGain(prev, order, counts, actor))
      });
    }

    function tableStamp(turn, top, played, counts) {
      return [String(turn || ''), String(top || ''), String(played || ''), String(counts || '')].join('|');
    }

    function keepTimeoutNote(phase, prev, stamp, turn) {
      if (phase !== 'play' || !prev || !prev.timeoutNote) return '';
      if (prev.timeoutFresh) return prev.timeoutNote;
      if (prev.timeoutStamp && prev.timeoutStamp === stamp) return prev.timeoutNote;
      return '';
    }

    function timeoutStillFresh(prev, turn) {
      if (!prev || !prev.timeoutFresh) return false;
      var nextTurn = String(turn || '');
      var fromTurn = String(prev.timeoutFrom || '');
      return !nextTurn || !fromTurn || nextTurn.toLowerCase() === fromTurn.toLowerCase();
    }

    function applyTable(channel, tags, ev) {
      var prev = getChannelState(channel);
      var mode = tagVal(tags, '+mode') || prev.mode || 'idle';
      var left = Number(tagVal(tags, '+left') || 0);
      var phase = 'idle';
      if (mode === 'join') phase = 'join';
      else if (mode === 'play') phase = 'play';
      else if (mode === 'cycle') phase = 'cycle';
      else if (mode === 'idle') phase = 'idle';
      var order = parseOrder(tagVal(tags, '+order'));
      var counts = parseCounts(tagVal(tags, '+counts'), order);
      var stamp = tableStamp(tagVal(tags, '+turn') || prev.turn, tagVal(tags, '+top') || prev.top, tagVal(tags, '+played') || prev.played, tagVal(tags, '+counts'));
      var timeoutNote = keepTimeoutNote(phase, prev, stamp, tagVal(tags, '+turn') || prev.turn);
      var timeoutFresh = !!timeoutNote && timeoutStillFresh(prev, tagVal(tags, '+turn') || prev.turn);
      if (phase === 'play' && openingTable[normChan(channel)]) {
        noteOpeningDraw(channel, tagVal(tags, '+top'), order, counts, tagVal(tags, '+color'));
        openingTable[normChan(channel)] = false;
      } else if (phase === 'play') {
        noteDraws(channel, prev, order, counts, tagVal(tags, '+top'), tagVal(tags, '+color'));
        notePlays(channel, prev, order, counts, tagVal(tags, '+top'), tagVal(tags, '+color'));
      }
      playCountsReady[normChan(channel)] = phase === 'play';
      patchChannel(channel, {
        lastEvent: ev,
        mode: mode,
        phase: phase,
        top: tagVal(tags, '+top'),
        color: tagVal(tags, '+color'),
        turn: tagVal(tags, '+turn'),
        order: order,
        counts: counts,
        bots: parseOrder(tagVal(tags, '+bots')),
        deck: Number(tagVal(tags, '+deck') || 0),
        drew: tagVal(tags, '+drew') === '1',
        picker: tagVal(tags, '+picker'),
        pick: tagVal(tags, '+pick') === '1',
        paused: tagVal(tags, '+paused') === '1',
        played: Number(tagVal(tags, '+played') || prev.played || 0),
        n: Number(tagVal(tags, '+n') || 0),
        left: left,
        deadline: left > 0 ? Date.now() + left * 1000 : 0,
        tries: Number(tagVal(tags, '+tries') || 0),
        triesMax: Number(tagVal(tags, '+triesmax') || 0),
        nextRound: tagVal(tags, '+next') === '1',
        waitMore: tagVal(tags, '+wait') === '1',
        ready: parseOrder(tagVal(tags, '+ready')),
        queue: parseOrder(tagVal(tags, '+queue')),
        starter: tagVal(tags, '+starter') || prev.starter || '',
        block: '',
        timeoutNote: timeoutNote,
        timeoutFresh: timeoutFresh,
        timeoutFrom: timeoutNote ? (prev.timeoutFrom || '') : '',
        timeoutStamp: timeoutNote && !timeoutFresh ? stamp : '',
        winner: (phase === 'cycle' || phase === 'join') ? (prev.winner || '') : '',
        points: (phase === 'cycle' || phase === 'join') ? (prev.points || 0) : 0,
        base: (phase === 'cycle' || phase === 'join') ? (prev.base || 0) : 0,
        cards: (phase === 'cycle' || phase === 'join') ? (prev.cards || 0) : 0,
        bonus: (phase === 'cycle' || phase === 'join') ? (prev.bonus || 0) : 0,
        elapsed: (phase === 'cycle' || phase === 'join') ? (prev.elapsed || 0) : 0,
        records: (phase === 'cycle' || phase === 'join') ? (prev.records || []) : [],
        playedRound: (phase === 'cycle' || phase === 'join') ? (prev.playedRound || prev.played || 0) : 0,
        toast: cycleToast(phase, prev, tagVal(tags, '+turn'), tagVal(tags, '+paused') === '1', parseOrder(tagVal(tags, '+bots')), Number(tagVal(tags, '+tries') || 0), Number(tagVal(tags, '+triesmax') || 0))
      });
    }

    function cycleToast(phase, prev, turn, paused, bots, tries, triesMax) {
      if ((phase === 'cycle' || phase === 'join') && prev && prev.winner) {
        return prev.winner + pick({ fr: ' gagne ', en: ' wins ' }) + (prev.points || 0) + ' pts';
      }
      if (phase === 'cycle' && tries > 0) {
        return pick({ fr: 'Aucun joueur · relance ', en: 'Nobody joined · retry ' }) + tries + '/' + (triesMax || tries);
      }
      if (phase === 'join' && tries > 0) {
        return pick({ fr: 'Relance ', en: 'Retry ' }) + tries + '/' + (triesMax || tries);
      }
      return phaseToast(phase, turn, paused, bots);
    }

    function phaseToast(phase, turn, paused, bots) {
      if (paused) return pick({ fr: 'Partie en pause', en: 'Game paused' });
      if (phase === 'join') return pick({ fr: 'Inscriptions ouvertes', en: 'Join now' });
      if (phase === 'cycle') return pick({ fr: 'Prochaine manche bientôt', en: 'Next round soon' });
      if (phase === 'play' && turn) {
        if (isAiNick({ bots: bots || [] }, turn)) return pick({ fr: 'Tour de l’IA', en: 'AI turn' });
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
      if (pendingGiveUpTimers[key]) clearTimeout(pendingGiveUpTimers[key]);
      pendingShowTimers[key] = 0;
      pendingGiveUpTimers[key] = 0;
      delete pendingCmd[key];
    }

    function markPendingCmd(orbit, buffer) {
      var channel = resolveChannelName(orbit, buffer) || buffer;
      var key = pendingKey(channel);
      clearPendingCmd(channel);
      pendingCmd[key] = { channel: channel, shown: false };
      pendingShowTimers[key] = setTimeout(function () {
        if (!pendingCmd[key]) return;
        pendingCmd[key].shown = true;
        emit();
      }, 280);
      pendingGiveUpTimers[key] = setTimeout(function () {
        if (!pendingCmd[key]) return;
        clearPendingCmd(channel);
        patchChannel(channel, {
          toast: pick({
            fr: 'Le bot n’a pas encore répondu.',
            en: 'The bot has not answered yet.'
          })
        });
      }, 15000);
    }

    function waitBotHtml(channel) {
      var pending = pendingCmd[pendingKey(channel)];
      if (!pending || !pending.shown) return '';
      return '<div class="ouno-waitbot" role="status" aria-live="polite">' +
        '<svg class="ouno-waitbot__glass" viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="M7 3h10v2.2c0 2.3-1.4 4.2-3.4 5.3L12 12l1.6 1.5c2 1.1 3.4 3 3.4 5.3V21H7v-2.2c0-2.3 1.4-4.2 3.4-5.3L12 12l-1.6-1.5C8.4 9.4 7 7.5 7 5.2V3z"/>' +
          '<path class="ouno-waitbot__sand" d="M9 5.2h6c0 1.4-.8 2.6-2 3.3L12 9.2l-1-0.7C9.8 7.8 9 6.6 9 5.2z"/>' +
        '</svg>' +
        '<span>' + escHtml(pick({
          fr: 'Demande prise en compte, en attente du bot…',
          en: 'Request received, waiting for the bot…'
        })) + '</span></div>';
    }

    function handleUnoEvent(channel, tags) {
      if (tagVal(tags, UN) !== 'v1') return;
      clearPendingCmd(channel);
      var ev = tagVal(tags, EV);
      switch (ev) {
        case 'game_start':
          playCountsReady[normChan(channel)] = false;
          openingTable[normChan(channel)] = false;
          pendingDraws = pendingDraws.filter(function (d) { return d.channel !== normChan(channel); });
          pendingPlays = pendingPlays.filter(function (d) { return d.channel !== normChan(channel); });
          patchChannel(channel, Object.assign(defaultState(), {
            phase: 'join',
            mode: 'join',
            starter: tagVal(tags, '+starter'),
            lastEvent: ev,
            toast: pick({ fr: 'Session lancée', en: 'Session started' })
          }));
          break;
        case 'join_open':
        case 'table':
        case 'state_sync':
          applyTable(channel, tags, ev);
          break;
        case 'game_begin':
          playCountsReady[normChan(channel)] = false;
          openingTable[normChan(channel)] = true;
          patchChannel(channel, {
            lastEvent: ev,
            phase: 'play',
            mode: 'play',
            top: tagVal(tags, '+top') || getChannelState(channel).top,
            n: Number(tagVal(tags, '+players') || getChannelState(channel).n),
            timeoutNote: '',
            timeoutFresh: false,
            timeoutFrom: '',
            timeoutStamp: '',
            toast: pick({ fr: 'La manche commence', en: 'Round started' })
          });
          break;
        case 'join':
          patchChannel(channel, {
            lastEvent: ev,
            n: Number(tagVal(tags, '+n') || getChannelState(channel).n),
            toast: (tagVal(tags, '+nick') || '') + pick({ fr: ' a rejoint', en: ' joined' })
          });
          break;
        case 'uno':
          patchChannel(channel, {
            lastEvent: ev,
            toast: 'Uno ! ' + (tagVal(tags, '+nick') || '')
          });
          flashUno(tagVal(tags, '+nick'));
          break;
        case 'win':
          lastWin = {
            nick: tagVal(tags, '+nick'),
            points: tagVal(tags, '+points')
          };
          patchChannel(channel, {
            lastEvent: ev,
            winner: lastWin.nick,
            points: Number(lastWin.points) || 0,
            base: Number(tagVal(tags, '+base') || 0),
            cards: Number(tagVal(tags, '+cards') || 0),
            bonus: Number(tagVal(tags, '+bonus') || 0),
            elapsed: Number(tagVal(tags, '+time') || 0),
            playedRound: Number(tagVal(tags, '+played') || 0),
            records: String(tagVal(tags, '+rec') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean),
            block: '',
            toast: (lastWin.nick || '') + pick({ fr: ' gagne ', en: ' wins ' }) + (lastWin.points || '0') + ' pts'
          });
          break;
        case 'timeout':
          patchChannel(channel, {
            lastEvent: ev,
            timeoutNote: timeoutText(tagVal(tags, '+nick'), tagVal(tags, '+act'), tagVal(tags, '+color')),
            timeoutFresh: true,
            timeoutFrom: getChannelState(channel).turn || '',
            timeoutStamp: '',
            toast: timeoutText(tagVal(tags, '+nick'), tagVal(tags, '+act'), tagVal(tags, '+color'))
          });
          break;
        case 'game_end':
          playCountsReady[normChan(channel)] = false;
          openingTable[normChan(channel)] = false;
          pendingDraws = pendingDraws.filter(function (d) { return d.channel !== normChan(channel); });
          pendingPlays = pendingPlays.filter(function (d) { return d.channel !== normChan(channel); });
          setHand(channel, []);
          setChannelState(channel, Object.assign(defaultState(), {
            lastEvent: ev,
            endWhy: tagVal(tags, '+why'),
            tries: Number(tagVal(tags, '+tries') || 0),
            toast: tagVal(tags, '+why') === 'timeout'
              ? pick({
                fr: 'La partie s’arrête : plus aucun joueur n’a répondu à temps.',
                en: 'The game stops: nobody answered in time.'
              })
              : (tagVal(tags, '+why') === 'idle'
                ? pick({
                  fr: 'Session arrêtée après ' + (tagVal(tags, '+tries') || '3') + ' relances sans joueur',
                  en: 'Session stopped after ' + (tagVal(tags, '+tries') || '3') + ' empty retries'
                })
                : pick({ fr: 'Session arrêtée', en: 'Session stopped' }))
          }));
          break;
        case 'feedback_ok':
          applyBugResult(true, '');
          break;
        case 'cmd_err':
          if (tagVal(tags, '+name') === 'bug') {
            applyBugResult(false, tagVal(tags, '+text'));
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

    function handlePrivateHand(tags) {
      if (tagVal(tags, UN) !== 'v1') return;
      var ev = tagVal(tags, EV);
      var chan = tagVal(tags, '+chan');
      if (!chan) return;
      clearPendingCmd(chan);
      if (ev === 'hand') {
        setHand(chan, parseCards(tagVal(tags, '+cards')));
        return;
      }
      if (ev === 'block') {
        var text = tagVal(tags, '+text');
        patchChannel(chan, {
          block: text,
          toast: text
        });
      }
    }

    function cardParts(card) {
      card = String(card || '').toUpperCase();
      return { c: card.charAt(0), v: card.charAt(1), raw: card };
    }

    function cardLabel(card) {
      var p = cardParts(card);
      if (p.raw === 'C4') return '+4';
      if (p.c === 'C') return '★';
      if (p.v === 'S') return '⊘';
      if (p.v === 'I') return '⇄';
      if (p.v === 'P') return '+2';
      return p.v || '?';
    }

    function cardTitle(card) {
      var p = cardParts(card);
      if (p.raw === 'C4') return pick({ fr: '+4, choisir une couleur', en: '+4, pick a color' });
      if (p.c === 'C') return pick({ fr: 'Joker, choisir une couleur', en: 'Wild, pick a color' });
      var col = COLORS[p.c] ? COLORS[p.c].name : p.c;
      if (p.v === 'S') return col + ' Saute';
      if (p.v === 'I') return col + ' Inverse';
      if (p.v === 'P') return col + ' +2';
      return col + ' ' + p.v;
    }

    function isWild(card) {
      return cardParts(card).c === 'C';
    }

    function handHasColor(hand, color) {
      if (!color) return false;
      return (hand || []).some(function (card) { return cardParts(card).c === color; });
    }

    function canPlay(card, game, hand) {
      if (!card || !game) return false;
      var p = cardParts(card);
      var top = cardParts(game.top);
      var color = game.color || (COLORS[top.c] ? top.c : '');
      if (p.raw === 'C4') return !handHasColor(hand, color);
      if (p.c === 'C') return true;
      if (p.v === 'S' || p.v === 'I') return p.c === color || p.v === top.v;
      if (p.v === 'P') return p.c === color || top.v === 'P';
      if (p.c === color) return true;
      if (top.v && p.v === top.v && top.c !== 'C') return true;
      return false;
    }

    function cardHtml(card, opts) {
      opts = opts || {};
      var p = cardParts(card);
      var wild = p.c === 'C';
      var cls = 'ouno-card' +
        (opts.back ? ' ouno-card--back' : '') +
        (wild && !opts.back ? ' ouno-card--wild' : '') +
        (!wild && !opts.back && COLORS[p.c] ? ' ouno-card--' + p.c : '') +
        (opts.playable ? ' ouno-card--play' : '') +
        (opts.draw ? ' ouno-card--draw' : '') +
        (opts.dim ? ' ouno-card--dim' : '') +
        (opts.mini ? ' ouno-card--mini' : '') +
        (opts.hero ? ' ouno-card--hero' : '');
      var label = opts.back ? '' : cardLabel(card);
      var colorStripe = (!opts.back && wild && opts.chosen && COLORS[opts.chosen])
        ? '<i class="ouno-card__chosen ouno-card__chosen--' + opts.chosen + '"></i>'
        : '';
      var oval = wild
        ? ('<span class="ouno-card__oval ouno-card__oval--wild">' +
          '<i class="ouno-q ouno-q--R"></i><i class="ouno-q ouno-q--B"></i>' +
          '<i class="ouno-q ouno-q--J"></i><i class="ouno-q ouno-q--V"></i>' +
          '</span>')
        : ('<span class="ouno-card__oval"><b>' + escHtml(label) + '</b></span>');
      var inner = opts.back
        ? '<span class="ouno-card__logo">UNO</span>'
        : ('<span class="ouno-card__corner">' + escHtml(label) + '</span>' +
          oval +
          '<span class="ouno-card__corner ouno-card__corner--br">' + escHtml(label) + '</span>' +
          colorStripe);
      var attrs = '';
      if (opts.act) attrs += ' data-act="' + escHtml(opts.act) + '"';
      if (opts.card) attrs += ' data-card="' + escHtml(opts.card) + '"';
      var tag = opts.act ? 'button' : 'div';
      var type = opts.act ? ' type="button"' : '';
      return '<' + tag + type + ' class="' + cls + '"' + attrs +
        ' title="' + escHtml(opts.draw ? pick({ fr: 'Clique pour piocher', en: 'Click to draw' }) : (opts.back ? pick({ fr: 'Pioche', en: 'Draw pile' }) : cardTitle(card))) +
        '" aria-label="' + escHtml(opts.draw ? pick({ fr: 'Clique pour piocher', en: 'Click to draw' }) : (opts.back ? pick({ fr: 'Piocher', en: 'Draw' }) : cardTitle(card))) + '">' +
        inner + '</' + tag + '>';
    }

    function backsHtml(n) {
      var max = Math.min(Number(n) || 0, 8);
      var html = '';
      var i;
      for (i = 0; i < max; i++) html += cardHtml('', { back: true });
      if ((Number(n) || 0) > max) html += '<span class="ouno-more">+' + ((Number(n) || 0) - max) + '</span>';
      return html || '<span class="ouno-more">0</span>';
    }

    function drawLabel(orbit, nick, n, penalty) {
      var many = n > 1;
      var mine = String(nick || '').toLowerCase() === myNickKey(orbit);
      var text = mine
        ? (many
          ? pick({ fr: 'Tu pioches ' + n + ' cartes', en: 'You draw ' + n + ' cards' })
          : pick({ fr: 'Tu pioches une carte', en: 'You draw a card' }))
        : (many
          ? pick({ fr: nick + ' pioche ' + n + ' cartes', en: nick + ' draws ' + n + ' cards' })
          : pick({ fr: nick + ' pioche une carte', en: nick + ' draws a card' }));
      if (penalty) text += pick({ fr: ' à cause du +' + penalty, en: ' because of +' + penalty });
      return text;
    }

    function drawTarget(root, orbit, nick) {
      if (String(nick || '').toLowerCase() === myNickKey(orbit)) {
        return root.querySelector('.ouno-hand') || root.querySelector('.ouno-handwrap');
      }
      var nodes = root.querySelectorAll('.ouno-opp[data-nick]');
      for (var i = 0; i < nodes.length; i++) {
        if (String(nodes[i].getAttribute('data-nick') || '').toLowerCase() === String(nick || '').toLowerCase()) {
          return nodes[i];
        }
      }
      return root.querySelector('.ouno-opps');
    }

    function flyDrawCards(orbit, root, layer, nick, n, fromPile) {
      var target = drawTarget(root, orbit, nick);
      if (!root || !layer || !target) return;
      var rootBox = root.getBoundingClientRect();
      var to = target.getBoundingClientRect();
      var fromLeft;
      var fromTop;
      if (fromPile) {
        var pile = root.querySelector('.ouno-piles .ouno-card');
        if (!pile) return;
        var from = pile.getBoundingClientRect();
        fromLeft = from.left - rootBox.left + from.width / 2 - 21;
        fromTop = from.top - rootBox.top;
      } else {
        fromLeft = rootBox.width / 2 - 21;
        fromTop = rootBox.height * 0.38;
      }
      var cards = Math.max(1, Math.min(4, n));
      for (var i = 0; i < cards; i++) {
        var card = document.createElement('div');
        card.className = 'ouno-drawfx__card';
        card.style.left = Math.round(fromLeft + i * 6) + 'px';
        card.style.top = Math.round(fromTop + i * 3) + 'px';
        card.style.setProperty('--dx', Math.round((to.left + to.width / 2) - (rootBox.left + fromLeft + 21) - i * 6) + 'px');
        card.style.setProperty('--dy', Math.round((to.top + to.height / 2) - (rootBox.top + fromTop + 31)) + 'px');
        card.style.animationDelay = (i * 0.08) + 's';
        card.dataset.delay = String(i * 0.08);
        layer.appendChild(card);
      }
    }

    function slidePenaltyCards(orbit, root, layer, nick, n, penalty) {
      if (!layer || !layer.parentNode || layer.dataset.phase === 'slide') return;
      layer.dataset.phase = 'slide';
      layer.dataset.slidAt = String(Date.now());
      layer.className = 'ouno-drawfx';
      layer.innerHTML = '';
      var label = document.createElement('div');
      label.className = 'ouno-drawfx__label';
      label.textContent = drawLabel(orbit, nick, n, penalty || Number(layer.dataset.penalty || 0));
      layer.appendChild(label);
      flyDrawCards(orbit, root, layer, nick, n, false);
    }

    function playDrawFx(orbit, root, nick, n, penalty, played, chosen) {
      if (!root || !n) return;
      var old = root.querySelector('.ouno-drawfx');
      if (old) old.remove();
      var layer = document.createElement('div');
      var closeup = !!(penalty && played);
      layer.className = 'ouno-drawfx' + (penalty ? ' ouno-drawfx--penalty' : '');
      layer.setAttribute('aria-live', 'polite');
      var label = document.createElement('div');
      label.className = 'ouno-drawfx__label';
      label.textContent = drawLabel(orbit, nick, n, penalty);
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (closeup) {
        var show = document.createElement('div');
        show.className = 'ouno-drawfx__show';
        show.innerHTML = cardHtml(played, { hero: true, chosen: chosen || '' });
        show.appendChild(label);
        layer.appendChild(show);
      } else {
        layer.appendChild(label);
        if (!reduce) flyDrawCards(orbit, root, layer, nick, n, true);
      }
      layer.dataset.started = String(Date.now());
      layer.dataset.nick = nick || '';
      layer.dataset.n = String(n);
      layer.dataset.penalty = String(penalty || 0);
      root.appendChild(layer);
      clearTimeout(playDrawFx._t);
      playDrawFx._t = setTimeout(function () {
        var mine = penalty && pluginOrbit && String(nick).toLowerCase() === myNickKey(pluginOrbit);
        if (layer.parentNode && closeup && !reduce) {
          slidePenaltyCards(pluginOrbit || orbit, root, layer, nick, n, penalty);
          playDrawFx._t = setTimeout(function () {
            if (layer.parentNode) layer.remove();
            if (mine) releaseHeldHand(orbit.state.active());
          }, 1200);
          return;
        }
        if (layer.parentNode) layer.remove();
        if (mine) releaseHeldHand(orbit.state.active());
      }, reduce ? 1400 : (closeup ? 2100 : 1200));
    }

    function resumeDrawFx(layer) {
      if (!layer || !layer.dataset.started) return;
      var sliding = layer.dataset.phase === 'slide';
      if (!sliding && layer.classList.contains('ouno-drawfx--penalty')) {
        var waited = Date.now() - Number(layer.dataset.started);
        if (waited >= 2100) {
          var root = document.getElementById('ouno-dom-panel');
          slidePenaltyCards(pluginOrbit, root, layer, layer.dataset.nick || '', Number(layer.dataset.n || 0), Number(layer.dataset.penalty || 0));
          sliding = layer.dataset.phase === 'slide';
        }
      }
      var origin = sliding ? Number(layer.dataset.slidAt || layer.dataset.started) : Number(layer.dataset.started);
      var elapsed = Math.max(0, (Date.now() - origin) / 1000);
      var nodes = layer.querySelectorAll('.ouno-drawfx__label, .ouno-drawfx__card, .ouno-drawfx__face, .ouno-drawfx__show');
      for (var i = 0; i < nodes.length; i++) {
        var base = Number(nodes[i].dataset.delay || 0);
        nodes[i].style.animationDelay = (base - elapsed) + 's';
      }
    }

    function playLabel(nick, what) {
      return pick({ fr: nick + ' pose ' + what, en: nick + ' plays ' + what });
    }

    function flyPlayCard(orbit, root, layer, nick, card, chosen) {
      var fromEl = drawTarget(root, orbit, nick);
      var pile = root.querySelector('.ouno-piles .ouno-pile:last-child .ouno-card');
      if (!root || !layer || !fromEl || !pile || !card) return;
      var rootBox = root.getBoundingClientRect();
      var from = fromEl.getBoundingClientRect();
      var to = pile.getBoundingClientRect();
      var face = document.createElement('div');
      face.className = 'ouno-drawfx__face';
      face.innerHTML = cardHtml(card, { chosen: chosen || '' });
      var left = from.left - rootBox.left + from.width / 2 - 21;
      var top = from.top - rootBox.top + from.height / 2 - 31;
      face.style.left = Math.round(left) + 'px';
      face.style.top = Math.round(top) + 'px';
      face.style.setProperty('--dx', Math.round((to.left + to.width / 2) - (rootBox.left + left + 21)) + 'px');
      face.style.setProperty('--dy', Math.round((to.top + to.height / 2) - (rootBox.top + top + 31)) + 'px');
      layer.appendChild(face);
    }

    function playCardFx(orbit, root, nick, card, chosen, what) {
      if (!root || !nick || !what) return;
      var old = root.querySelector('.ouno-drawfx');
      if (old) old.remove();
      var layer = document.createElement('div');
      layer.className = 'ouno-drawfx ouno-drawfx--play';
      layer.setAttribute('aria-live', 'polite');
      var label = document.createElement('div');
      label.className = 'ouno-drawfx__label';
      label.textContent = playLabel(nick, what);
      layer.appendChild(label);
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduce) flyPlayCard(orbit, root, layer, nick, card, chosen);
      layer.dataset.started = String(Date.now());
      layer.dataset.nick = nick;
      root.appendChild(layer);
      clearTimeout(playCardFx._t);
      playCardFx._t = setTimeout(function () {
        if (layer.parentNode) layer.remove();
      }, reduce ? 1400 : 1200);
    }

    function flushPlayFx(orbit, root) {
      if (!root || root.hidden || !pendingPlays.length) return false;
      var key = normChan(resolveChannelName(orbit, orbit.state.active()) || orbit.state.active());
      var mine = pendingPlays.filter(function (d) { return d.channel === key; });
      pendingPlays = pendingPlays.filter(function (d) { return d.channel !== key; });
      if (!mine.length) return false;
      var last = mine[mine.length - 1];
      if (String(last.nick || '').toLowerCase() === myNickKey(orbit)) return false;
      playCardFx(orbit, root, last.nick, last.card, last.chosen, last.what);
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var hold = reduce ? 1400 : 1200;
      playHoldUntil = Date.now() + hold;
      clearTimeout(flushPlayFx._t);
      flushPlayFx._t = setTimeout(function () {
        playHoldUntil = 0;
        var panel = document.getElementById('ouno-dom-panel');
        if (panel && pluginOrbit) flushDrawFx(pluginOrbit, panel);
      }, hold);
      return true;
    }

    function flushDrawFx(orbit, root) {
      if (!root || root.hidden || !pendingDraws.length) return;
      if (Date.now() < playHoldUntil) return;
      var key = normChan(resolveChannelName(orbit, orbit.state.active()) || orbit.state.active());
      var mine = pendingDraws.filter(function (d) { return d.channel === key; });
      pendingDraws = pendingDraws.filter(function (d) { return d.channel !== key; });
      if (!mine.length) return;
      var last = mine[mine.length - 1];
      var total = mine.reduce(function (sum, d) {
        return String(d.nick).toLowerCase() === String(last.nick).toLowerCase() ? sum + d.n : d.n;
      }, 0);
      playDrawFx(orbit, root, last.nick, last.n || total, last.penalty || 0, last.card || '', last.chosen || '');
    }

    function flashUno(nick) {
      var layer = document.getElementById('ouno-fx');
      if (!layer) {
        layer = document.createElement('div');
        layer.id = 'ouno-fx';
        layer.className = 'ouno-fx';
        document.body.appendChild(layer);
      }
      layer.innerHTML = '<div class="ouno-fx__card">UNO<small>' + escHtml(nick || '') + '</small></div>';
      layer.hidden = false;
      clearTimeout(flashUno._t);
      flashUno._t = setTimeout(function () {
        layer.hidden = true;
        layer.innerHTML = '';
      }, 1600);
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

    function sendCmd(orbit, buffer, name, arg, extra) {
      if (!orbit || !buffer || !name) return;
      if (name !== 'sync' && !unoBotReady(orbit, buffer)) {
        var waiting = unoBotPresence(orbit, buffer) === 'unknown';
        patchChannel(buffer, {
          toast: waiting
            ? pick({ fr: 'Recherche du bot Uno…', en: 'Looking for the Uno bot…' })
            : pick({ fr: 'Le bot Uno est absent du salon.', en: 'The Uno bot is offline.' })
        });
        return;
      }
      var target = resolveChannelName(orbit, buffer) || buffer;
      var tags = '+un=v1;+ev=cmd;+name=' + escapeIrcTag(name);
      if (arg != null && String(arg) !== '') tags += ';+arg=' + escapeIrcTag(arg);
      if (extra && extra.images) tags += ';+images=' + escapeIrcTag(extra.images);
      if (name !== 'sync' && name !== 'bug') markPendingCmd(orbit, buffer);
      try {
        if (orbit.irc && orbit.irc.send) {
          orbit.irc.send('@' + tags + ' TAGMSG ' + target);
          return;
        }
      } catch (e) { /* ignore */ }
      var fallback = {
        uno: '!uno',
        rejoindre: 'rejoindre',
        pret: 'pret',
        attendre: 'attendre',
        solo: 'solo',
        go: 'go',
        play: 'j ' + (arg || ''),
        draw: 'pi',
        pass: 'pa',
        color: 'co ' + (arg || ''),
        abandon: '!abandon' + (arg ? ' ' + arg : ''),
        pause: '!pause',
        stop: '!stop',
        sync: '',
        bug: '!bug' + (arg ? ' ' + arg : '')
      };
      if (fallback[name]) sendIrc(orbit, fallback[name]);
      else if (name !== 'sync' && name !== 'bug') clearPendingCmd(buffer);
    }

    function requestSync(orbit, buffer) {
      if (!unoBotReady(orbit, buffer)) return;
      var key = normChan(resolveChannelName(orbit, buffer) || buffer);
      var now = Date.now();
      if (syncAt[key] && now - syncAt[key] < 2500) return;
      syncAt[key] = now;
      sendCmd(orbit, buffer, 'sync');
    }

    function phaseBadge(game) {
      if (game.paused) return pick({ fr: 'Pause', en: 'Paused' });
      if (game.phase === 'join') return pick({ fr: 'Inscription', en: 'Join' });
      if (game.phase === 'play') return pick({ fr: 'Manche', en: 'Round' });
      if (game.phase === 'cycle') return pick({ fr: 'Pause manche', en: 'Break' });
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
      var chatBtn = '<button type="button" class="ouno-head__btn' + (mode === VIEW_CHAT ? ' ouno-head__btn--on' : '') +
          (mode !== VIEW_CHAT && chatUnread ? ' ouno-head__btn--ping' : '') +
          '" data-act="' + paneAct + '" title="' + escHtml(paneTitle) + '">' + iconSvg(paneIcon) +
          (mode !== VIEW_CHAT && chatUnread ? '<span class="ouno-head__unread">' +
            (chatUnread > 99 ? '99+' : String(chatUnread)) + '</span>' : '') +
          '</button>';
      return '<div class="ouno-head__actions" data-tour="actions">' +
        '<button type="button" class="ouno-head__btn ouno-head__desk" data-act="help" title="' +
          escHtml(pick({ fr: 'Aide', en: 'Help' })) + '">?</button>' +
        '<button type="button" class="ouno-head__btn ouno-head__desk" data-act="bug" title="' +
          escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '">🐞</button>' +
        '<button type="button" class="ouno-head__btn ouno-head__desk" data-act="rules" title="' +
          escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '">' + iconSvg('rules') + '</button>' +
        '<button type="button" class="ouno-head__btn ouno-head__desk" data-act="settings" title="' +
          escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '">' + iconSvg('gear') + '</button>' +
        '<button type="button" class="ouno-head__btn ouno-head__desk' + (mode === VIEW_SPLIT ? ' ouno-head__btn--on' : '') +
          '" data-act="' + layoutAct + '" title="' + escHtml(layoutTitle) + '">' + iconSvg(layoutIcon) + '</button>' +
        chatBtn +
        '<button type="button" class="ouno-head__btn ouno-head__more' + (headMenuOpen ? ' ouno-head__btn--on' : '') +
          '" data-act="head-menu" aria-expanded="' + (headMenuOpen ? 'true' : 'false') + '" title="' +
          escHtml(pick({ fr: 'Menu', en: 'Menu' })) + '">⋯</button>' +
        '</div>' +
        (headMenuOpen
          ? '<div class="ouno-head__menu" role="menu">' +
            '<button type="button" role="menuitem" data-act="help">? ' + escHtml(pick({ fr: 'Aide', en: 'Help' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="bug">🐞 ' + escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="rules">' + iconSvg('rules') + ' ' + escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="settings">' + iconSvg('gear') + ' ' + escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '</button>' +
            '<button type="button" role="menuitem" data-act="' + layoutAct + '">' + iconSvg(layoutIcon) + ' ' + escHtml(layoutTitle) + '</button>' +
            '</div>'
          : '');
    }

    function isAiNick(game, nick) {
      var n = String(nick || '').toLowerCase();
      if (!n) return false;
      var bots = (game && game.bots) || [];
      if (bots.some(function (b) { return String(b).toLowerCase() === n; })) return true;
      return n === 'ia' || /^ia\d+$/.test(n);
    }

    function humanCount(game) {
      var order = (game && game.order) || [];
      return order.filter(function (n) { return !isAiNick(game, n); }).length;
    }

    function lobbyText(game, canSolo, inGame) {
      if (game.phase !== 'join') {
        return pick({
          fr: game.winner ? 'Prochaine manche' : (game.tries ? 'Aucun joueur. Prochaine partie' : 'Prochaine manche'),
          en: game.winner ? 'Next round' : (game.tries ? 'Nobody joined. Next game' : 'Next round')
        });
      }
      if (!game.nextRound) {
        if (inGame) {
          return pick({
            fr: humanCount(game) <= 1
              ? 'Tu es inscrit. Si personne d’autre ne rejoint avant la fin du chrono, la partie se lance contre l’IA.'
              : 'Tu es inscrit. La partie part à la fin du chrono.',
            en: humanCount(game) <= 1
              ? 'You are in. If nobody else joins before the timer ends, the game starts against the AI.'
              : 'You are in. The game starts when the timer ends.'
          });
        }
        return pick({
          fr: 'La partie est lancée. Rejoins avant la fin du chrono.',
          en: 'The game has started. Join before the timer ends.'
        });
      }
      if (!inGame) {
        return pick({
          fr: 'Les joueurs de la manche précédente restent inscrits. Tu peux t’inscrire pour la suivante.',
          en: 'Players from the previous round stay signed up. You can join the next one.'
        });
      }
      var humans = (game.order || []).filter(function (n) { return !isAiNick(game, n); });
      if (humans.length <= 1) {
        return pick({
          fr: game.waitMore
            ? 'Tu attends d’autres joueurs. La manche part à la fin du chrono.'
            : 'Tu restes inscrit. Rejoue contre l’IA, ou attends d’autres joueurs.',
          en: game.waitMore
            ? 'You are waiting for other players. The round starts when the timer ends.'
            : 'You stay signed up. Play the AI again, or wait for other players.'
        });
      }
      return pick({
        fr: 'Vous restez inscrits. La manche part à la fin du chrono, ou plus tôt si tout le monde est prêt.',
        en: 'You stay signed up. The round starts when the timer ends, or sooner if everyone is ready.'
      });
    }

    function canForceStart(orbit, game) {
      if (!game || game.phase !== 'join') return false;
      var starter = String(game.starter || '').toLowerCase();
      if (!starter || starter !== myNickKey(orbit)) return false;
      var humans = ((game && game.order) || []).filter(function (n) { return !isAiNick(game, n); });
      if (humans.length < 2) return false;
      return humans.some(function (n) { return String(n).toLowerCase() === myNickKey(orbit); });
    }

    function canForceAi(orbit, game) {
      if (!game || game.phase !== 'join') return false;
      var humans = ((game && game.order) || []).filter(function (n) { return !isAiNick(game, n); });
      if (!humans.length) return true;
      if (humans.length > 1) return false;
      return String(humans[0] || '').toLowerCase() === myNickKey(orbit);
    }

    function aiBadge(nick) {
      return /^ia\d*$/i.test(String(nick || '')) ? '' : ' <b>IA</b>';
    }

    function inQueue(game, nick) {
      var want = String(nick || '').toLowerCase();
      return ((game && game.queue) || []).some(function (n) {
        return String(n).toLowerCase() === want;
      });
    }

    function waitActions(orbit, game) {
      var signed = inQueue(game, myNick(orbit));
      return '<div class="ouno-wait">' +
        '<div class="ouno-wait__status">' + escHtml(signed
          ? pick({ fr: 'Tu es inscrit', en: 'You are signed up' })
          : pick({ fr: 'Tu n’es pas inscrit', en: 'You are not signed up' })) + '</div>' +
        '<button type="button" class="ouno-btn' + (signed ? ' ghost' : '') + '" data-act="' + (signed ? 'leave' : 'join') + '">' +
        escHtml(signed
          ? pick({ fr: 'Se désinscrire', en: 'Leave' })
          : pick({ fr: 'S’inscrire', en: 'Sign up' })) +
        '</button></div>';
    }

    function isReady(game, nick) {
      var want = String(nick || '').toLowerCase();
      return ((game && game.ready) || []).some(function (n) {
        return String(n).toLowerCase() === want;
      });
    }

    function nickChip(game, nick) {
      return '<span class="ouno-chip' + (isAiNick(game, nick) ? ' ouno-chip--ai' : '') + (isReady(game, nick) ? ' ouno-chip--ready' : '') + '">' +
        escHtml(nick) +
        (isAiNick(game, nick) ? aiBadge(nick) : '') +
        (isReady(game, nick) ? ' ✓' : '') +
        '</span>';
    }

    function lobbyActions(orbit, game, inGame) {
      var me = myNick(orbit);
      var humans = ((game && game.order) || []).filter(function (n) { return !isAiNick(game, n); });
      if (!game.nextRound) {
        var canSolo = canForceAi(orbit, game);
        return '<div class="ouno-row">' +
          (inGame
            ? '<div class="ouno-signed">' + escHtml(pick({ fr: 'Tu es inscrit', en: 'You are in' })) + '</div>'
            : '<button type="button" class="ouno-btn" data-act="join">' +
              escHtml(pick({ fr: 'Rejoindre la partie', en: 'Join game' })) +
              '</button>') +
          (canSolo
            ? '<button type="button" class="ouno-btn ouno-btn--solo' + (inGame ? '' : ' ghost') + '" data-act="solo">' +
              escHtml(pick({ fr: 'Jouer sans attendre contre IA', en: 'Play the AI without waiting' })) + '</button>'
            : '') +
          (canForceStart(orbit, game)
            ? '<button type="button" class="ouno-btn" data-act="go">' +
              escHtml(pick({ fr: 'Lancer maintenant', en: 'Start now' })) + '</button>'
            : '') +
          '</div>';
      }
      if (!inGame) {
        return '<div class="ouno-row">' +
          '<button type="button" class="ouno-btn" data-act="join">' +
          escHtml(pick({ fr: 'S’inscrire pour la prochaine manche', en: 'Sign up for the next round' })) +
          '</button></div>';
      }
      var leave = '<button type="button" class="ouno-btn ghost" data-act="leave">' +
        escHtml(pick({ fr: 'Se désinscrire', en: 'Leave game' })) + '</button>';
      if (humans.length <= 1) {
        return '<div class="ouno-row">' +
          '<button type="button" class="ouno-btn" data-act="solo">' +
          escHtml(pick({ fr: 'Rejouer contre l’IA', en: 'Play AI again' })) + '</button>' +
          (game.waitMore ? '' : '<button type="button" class="ouno-btn ghost" data-act="wait">' +
            escHtml(pick({ fr: 'Attendre d’autres joueurs', en: 'Wait for other players' })) + '</button>') +
          leave +
          '</div>';
      }
      var ready = isReady(game, me);
      return '<div class="ouno-row">' +
        '<button type="button" class="ouno-btn' + (ready ? ' ghost' : '') + '" data-act="ready">' +
        escHtml(ready
          ? pick({ fr: 'Tu es prêt', en: 'You are ready' })
          : pick({ fr: 'Je suis prêt', en: 'I am ready' })) +
        '</button>' +
        (canForceStart(orbit, game)
          ? '<button type="button" class="ouno-btn" data-act="go">' +
            escHtml(pick({ fr: 'Lancer maintenant', en: 'Start now' })) + '</button>'
          : '') +
        leave + '</div>';
    }

    function formatPlayTime(sec) {
      sec = Math.max(0, Number(sec) || 0);
      var m = Math.floor(sec / 60);
      var s = sec % 60;
      if (!m) return s + ' s';
      return m + ' min ' + s + ' s';
    }

    function recordLabel(code) {
      if (code === 'score') return pick({ fr: 'record de points', en: 'score record' });
      if (code === 'cartes') return pick({ fr: 'record de cartes jouées', en: 'cards-played record' });
      if (code === 'rapidite') return pick({ fr: 'partie la plus rapide', en: 'fastest game' });
      if (code === 'vingt-et-un') return pick({ fr: 'bonus 21', en: '21 bonus' });
      return code;
    }

    function iWon(orbit, game) {
      return !!(game && game.winner && String(game.winner).toLowerCase() === myNickKey(orbit));
    }

    function sparklesHtml() {
      var spots = [
        [8, 16], [18, 72], [27, 28], [36, 84], [44, 12], [53, 64],
        [61, 22], [70, 78], [79, 34], [88, 58], [14, 46], [92, 18],
        [48, 90], [66, 8], [32, 52], [84, 88], [6, 90], [74, 48]
      ];
      return '<div class="ouno-sparkles" aria-hidden="true">' + spots.map(function (spot, i) {
        return '<i style="left:' + spot[0] + '%;top:' + spot[1] + '%;animation-delay:' + ((i % 7) * 0.16) + 's"></i>';
      }).join('') + '</div>';
    }

    function nextRoundHtml(left) {
      return '<div class="ouno-next">' +
        '<p>' + escHtml(pick({ fr: 'Prochaine partie dans', en: 'Next game in' })) + '</p>' +
        countHtml(left) +
        '</div>';
    }

    function startWaitHtml(left) {
      return '<div class="ouno-waitplay">' +
        '<p class="ouno-waitplay__ask">' + escHtml(pick({
          fr: 'En attente d’autres joueurs ...',
          en: 'Waiting for other players ...'
        })) + '</p>' +
        '<p class="ouno-waitplay__when">' + escHtml(pick({
          fr: 'Début de la partie dans',
          en: 'Game starts in'
        })) + '</p>' +
        countHtml(left) +
        '</div>';
    }

    function resultHtml(game, tone) {
      if (!game || !game.winner) return '';
      var lines = [];
      if (tone !== 'loss') {
        lines.push('<strong>' + escHtml(game.winner) + '</strong> ' +
          escHtml(pick({ fr: 'gagne la manche', en: 'wins the round' })));
      }
      lines.push(escHtml(
        (game.base || game.points || 0) + pick({ fr: ' points', en: ' points' }) +
        (game.cards ? pick({ fr: ' · ', en: ' · ' }) + game.cards + pick({ fr: ' cartes prises', en: ' cards taken' }) : '')
      ));
      if (game.bonus) {
        lines.push(escHtml(pick({ fr: 'Bonus ', en: 'Bonus ' }) + game.bonus +
          pick({ fr: ' · total ', en: ' · total ' }) + (game.points || 0)));
      } else {
        lines.push(escHtml(pick({ fr: 'Total ', en: 'Total ' }) + (game.points || 0) + pick({ fr: ' points', en: ' points' })));
      }
      if (game.elapsed || game.playedRound) {
        lines.push(escHtml(
          (game.playedRound || 0) + pick({ fr: ' cartes jouées en ', en: ' cards played in ' }) + formatPlayTime(game.elapsed)
        ));
      }
      if (game.records && game.records.length) {
        lines.push(escHtml(pick({ fr: 'Records : ', en: 'Records: ' }) + game.records.map(recordLabel).join(', ')));
      }
      return '<div class="ouno-result' + (tone ? ' ouno-result--' + tone : '') + '" role="status">' + lines.map(function (line) {
        return '<p>' + line + '</p>';
      }).join('') + '</div>';
    }

    function relaunchHtml(game) {
      var tries = Number(game && game.tries) || 0;
      var max = Number(game && game.triesMax) || 0;
      if (!tries || !max) return '';
      return '<p class="ouno-relaunch">' + escHtml(pick({
        fr: 'Relance automatique ' + tries + '/' + max + '. La session s’arrête après ' + max + ' essais sans lancement.',
        en: 'Automatic retry ' + tries + '/' + max + '. The session stops after ' + max + ' tries without a start.'
      })) + '</p>';
    }

    function seatSlots(n) {
      if (n <= 1) return ['top'];
      if (n === 2) return ['left', 'right'];
      if (n === 3) return ['left', 'top', 'right'];
      if (n === 4) return ['left', 'tl', 'tr', 'right'];
      var slots = ['left', 'tl', 'top', 'tr', 'right'];
      var i;
      for (i = 5; i < n; i++) slots.push(i % 2 ? 'tr' : 'tl');
      return slots;
    }

    function othersFromMe(game, me) {
      var order = game.order && game.order.length ? game.order.slice() : Object.keys(game.counts || {});
      var meKey = String(me || '').toLowerCase();
      var idx = -1;
      var i;
      for (i = 0; i < order.length; i++) {
        if (String(order[i]).toLowerCase() === meKey) { idx = i; break; }
      }
      if (idx < 0) {
        return order.filter(function (n) { return String(n).toLowerCase() !== meKey; });
      }
      var others = [];
      for (i = 1; i < order.length; i++) {
        var nick = order[(idx + i) % order.length];
        if (String(nick).toLowerCase() !== meKey) others.push(nick);
      }
      return others;
    }

    function opponentsHtml(game, me) {
      var others = othersFromMe(game, me);
      if (!others.length) {
        return '<div class="ouno-opp ouno-opp--empty ouno-opp--top">' +
          escHtml(pick({ fr: 'En attente d’adversaires', en: 'Waiting for opponents' })) + '</div>';
      }
      var seats = seatSlots(others.length);
      return others.map(function (nick, i) {
        var n = countOf(game, nick);
        var active = String(game.turn || '').toLowerCase() === String(nick).toLowerCase();
        var uno = n === 1;
        var ai = isAiNick(game, nick);
        var seat = seats[i] || 'top';
        return '<div class="ouno-opp ouno-opp--' + seat + (active ? ' ouno-opp--turn' : '') + (uno ? ' ouno-opp--uno' : '') + (ai ? ' ouno-opp--ai' : '') + '" data-nick="' + escHtml(nick) + '" data-seat="' + seat + '">' +
          '<div class="ouno-opp__name">' + escHtml(nick) +
            (ai ? aiBadge(nick) : '') +
            (uno ? ' <b>UNO</b>' : '') +
          '</div>' +
          '<div class="ouno-opp__count">' + n + '<small>' +
            escHtml(n > 1 ? pick({ fr: ' cartes', en: ' cards' }) : pick({ fr: ' carte', en: ' card' })) +
          '</small></div>' +
          '<div class="ouno-opp__cards">' + backsHtml(n) + '</div></div>';
      }).join('');
    }

    function colorName(code) {
      return COLORS[code] ? COLORS[code].name : '';
    }

    function modalHtml(orbit) {
      if (!modalKind) return '';
      var body = '';
      if (modalKind === 'help') {
        body = '<h3>' + escHtml(pick({ fr: 'Aide Uno', en: 'Uno help' })) + '</h3>' +
          '<ul class="ouno-modal__list">' +
          '<li><b>Lancer</b> — bouton ou <code>!uno</code> : le lanceur est inscrit tout de suite</li>' +
          '<li><b>Rejoindre</b> — les autres joueurs pendant l’inscription, y compris pour la manche suivante</li>' +
          '<li><b>Fin du chrono</b> — si personne d’autre n’a rejoint, la partie se lance contre l’IA</li>' +
          '<li><b>Je suis prêt</b> — la manche suivante part dès que tout le monde l’est</li>' +
          '<li><b>Jouer sans attendre contre IA</b> — une fois la session lancée, si tu es seul, démarre tout de suite sans attendre la fin du chrono</li>' +
          '<li><b>Lancer maintenant</b> — si tu as lancé la partie et qu’au moins deux joueurs sont inscrits, démarre sans attendre les autres</li>' +
          '<li><b>Jouer</b> — clique une carte de ta main, ou <code>j R5</code></li>' +
          '<li><b>Piocher / Passer</b> — la pioche pulse quand il faut piocher, puis Passer si besoin</li>' +
          '<li><b>Couleur</b> — après un joker ou un +4, choisis Rouge / Vert / Bleu / Jaune</li>' +
          '<li><b>Se désinscrire</b> — à la fin d’une manche, si tu ne veux pas continuer</li>' +
          '<li><code>!abandon</code> pour quitter · <code>!bug</code> pour signaler un bug · ops : <code>!pause</code> <code>!stop</code></li>' +
          '</ul>' +
          '<button type="button" class="ouno-btn ghost" data-act="tour-start">' +
          escHtml(pick({ fr: 'Revoir le didacticiel', en: 'Replay the tutorial' })) + '</button>';
      } else if (modalKind === 'rules') {
        body = '<h3>' + escHtml(pick({ fr: 'Règles', en: 'Rules' })) + '</h3>' +
          '<ul class="ouno-modal__list">' +
          '<li>Pose une carte de la même couleur ou de la même valeur.</li>' +
          '<li>Saute, Inverse, +2, joker et +4 ont leurs effets habituels.</li>' +
          '<li>Un +2 se pose aussi sur un autre +2, même d’une autre couleur.</li>' +
          '<li>Le joker et le +4 sont noirs : celui qui les pose choisit la couleur suivante.</li>' +
          '<li>Le +4 est interdit si tu as encore la couleur en cours. Le joueur suivant pioche 4 cartes et passe son tour.</li>' +
          '<li>Tu peux piocher une carte, puis la jouer ou passer.</li>' +
          '<li><b>Temps pour répondre</b> — le chrono indique le temps restant. Sans réponse, le tour passe, puis le joueur est retiré.</li>' +
          '<li>Le premier à n’avoir plus de cartes gagne la manche.</li>' +
          '</ul>';
      } else if (modalKind === 'settings') {
        var size = cardSize(orbit);
        var hints = hintsOn(orbit);
        body = '<h3>' + escHtml(pick({ fr: 'Paramètres', en: 'Settings' })) + '</h3>' +
          '<div class="ouno-set">' +
          '<div class="ouno-set__row"><span>' + escHtml(pick({ fr: 'Taille des cartes', en: 'Card size' })) + '</span>' +
          '<div class="ouno-set__opts">' +
          '<button type="button" class="ouno-btn ghost' + (size === 'normal' ? ' ouno-btn--on' : '') + '" data-act="card-normal">Normal</button>' +
          '<button type="button" class="ouno-btn ghost' + (size === 'large' ? ' ouno-btn--on' : '') + '" data-act="card-large">Grandes</button>' +
          '</div></div>' +
          '<div class="ouno-set__row"><span>' + escHtml(pick({ fr: 'Surligner les cartes jouables', en: 'Highlight playable cards' })) + '</span>' +
          '<button type="button" class="ouno-btn ghost' + (hints ? ' ouno-btn--on' : '') + '" data-act="toggle-hints">' +
          (hints ? 'Oui' : 'Non') + '</button></div>' +
          '</div>';
      }
      return '<div class="ouno-modal" data-act="modal-close">' +
        '<div class="ouno-modal__box" data-stop="1">' + body +
        '<button type="button" class="ouno-btn" data-act="modal-close">' +
        escHtml(pick({ fr: 'Fermer', en: 'Close' })) + '</button></div></div>';
    }

    function brandCreditHtml() {
      return '<div class="ouno-by">' +
        '<span class="ouno-by__par">' + escHtml(pick({ fr: 'par', en: 'by' })) + '</span>' +
        '<span class="ouno-by__logo">' +
          '<img src="/app/plugins/third/orbit-uno/assets/logo-mark.png" alt="">' +
          '<span class="ouno-by__name">EntreNous</span>' +
          '<span class="ouno-by__chat">.chat</span>' +
        '</span></div>';
    }

    function idleLogoHtml() {
      return '<div class="ouno-brand"><div class="ouno-idle__logo">UNO</div>' + brandCreditHtml() + '</div>';
    }

    function welcomeCardsHtml() {
      return '<div class="ouno-welcome" aria-hidden="true">' +
        cardHtml('', { back: true }) +
        cardHtml('R7') +
        cardHtml('C') +
        cardHtml('JP') +
        cardHtml('B2') +
        '</div>';
    }

    function prepCardsHtml() {
      return '<div class="ouno-prep" aria-hidden="true">' +
        '<div class="ouno-prep__deck">' + cardHtml('', { back: true }) + '</div>' +
        '<div class="ouno-prep__fan">' +
          cardHtml('', { back: true }) +
          cardHtml('R7') +
          cardHtml('C') +
          cardHtml('JP') +
          cardHtml('B2') +
        '</div></div>';
    }

    function stageHtml(orbit, game, hand) {
      var me = myNick(orbit);
      var meKey = me.toLowerCase();
      var inGame = (game.order || []).some(function (n) { return String(n).toLowerCase() === meKey; });
      var myTurn = game.phase === 'play' && String(game.turn || '').toLowerCase() === meKey && !game.paused;
      var picking = game.pick && String(game.picker || '').toLowerCase() === meKey;
      var hints = hintsOn(orbit);
      var left = remainingOf(game);

      if (game.phase === 'idle') {
        var stopped = game.endWhy === 'idle' || game.endWhy === 'timeout';
        return '<div class="ouno-idle">' +
          idleLogoHtml() +
          welcomeCardsHtml() +
          (stopped
            ? '<p>' + escHtml(game.toast || (game.endWhy === 'timeout'
              ? pick({
                fr: 'La partie s’arrête : plus aucun joueur n’a répondu à temps.',
                en: 'The game stops: nobody answered in time.'
              })
              : pick({
                fr: 'Session arrêtée après 3 relances sans joueur.',
                en: 'Session stopped after 3 empty retries.'
              }))) + '</p>'
            : '<p class="ouno-idle__ask">' + escHtml(pick({
              fr: 'On joue ?',
              en: 'Shall we play?'
            })) + '</p>') +
          '<div class="ouno-row">' +
          '<button type="button" class="ouno-btn ouno-btn--start" data-act="start" data-tour="launch">' +
            escHtml(pick({ fr: 'Lancer une partie de UNO', en: 'Start a UNO game' })) + '</button>' +
          '</div></div>';
      }

      if (game.phase === 'join' || game.phase === 'cycle') {
        var names = (game.order || []).map(function (n) {
          return nickChip(game, n);
        }).join('');
        var canSolo = canForceAi(orbit, game);
        var showEnd = !!(game.winner && (game.phase === 'cycle' || game.nextRound));
        var won = showEnd && iWon(orbit, game);
        var lost = showEnd && !won;
        var endBlock = '';
        if (won) {
          endBlock = sparklesHtml() +
            '<div class="ouno-gagne">' + escHtml(pick({ fr: 'Gagné', en: 'Won' })) + '</div>' +
            resultHtml(game, 'win') +
            nextRoundHtml(left);
        } else if (lost) {
          endBlock = '<div class="ouno-gagne ouno-gagne--other">' +
            '<span class="ouno-gagne__nick">' + escHtml(game.winner) + '</span>' +
            '<span class="ouno-gagne__verb">' + escHtml(pick({ fr: 'gagne !', en: 'wins!' })) + '</span>' +
            '</div>' +
            resultHtml(game, 'loss') +
            nextRoundHtml(left);
        } else if (game.phase === 'join' && !game.nextRound) {
          endBlock = prepCardsHtml() + startWaitHtml(left);
        } else {
          endBlock = countHtml(left) + ((game.phase === 'cycle' || game.nextRound) ? resultHtml(game) : '');
        }
        var firstJoin = game.phase === 'join' && !game.nextRound && !showEnd;
        return '<div class="ouno-idle' + (won ? ' ouno-idle--win' : '') + (lost ? ' ouno-idle--loss' : '') + '">' +
          (showEnd ? idleLogoHtml() : '<div class="ouno-idle__logo">UNO</div>') +
          endBlock +
          (firstJoin ? '' : '<p>' + escHtml(lobbyText(game, canSolo, inGame)) + '</p>') +
          relaunchHtml(game) +
          '<div class="ouno-chips">' + (names || escHtml(pick({ fr: 'Personne pour l’instant', en: 'Nobody yet' }))) + '</div>' +
          (game.phase === 'join' ? lobbyActions(orbit, game, inGame) : '') +
          '</div>';
      }

      var playableDraw = myTurn && !game.pick && !game.drew;
      var canPass = myTurn && game.drew && !game.pick;
      var canPlayAny = myTurn && !game.pick && (hand || []).some(function (card) {
        return canPlay(card, game, hand);
      });
      var mustDraw = playableDraw && (hand || []).length > 0 && !canPlayAny;
      var handHtml = (hand || []).map(function (card, idx) {
        var ok = hints && myTurn && !game.pick && canPlay(card, game, hand);
        return cardHtml(card, {
          act: inGame && game.phase === 'play' && !game.pick ? 'play' : '',
          card: card,
          playable: ok,
          dim: hints && myTurn && !game.pick && !ok
        }).replace('class="ouno-card', 'style="--i:' + idx + '" class="ouno-card');
      }).join('');

      var colorBadge = game.color && COLORS[game.color]
        ? '<span class="ouno-color ouno-color--' + game.color + '">' + escHtml(colorName(game.color)) + '</span>'
        : '';

      var picker = picking
        ? '<div class="ouno-pick"><p>' + escHtml(pick({ fr: 'Choisis une couleur', en: 'Pick a color' })) + '</p>' +
          '<div class="ouno-pick__row">' +
          ['R', 'V', 'B', 'J'].map(function (c) {
            return '<button type="button" class="ouno-pick__btn ouno-pick__btn--' + c + '" data-act="color" data-color="' +
              c + '">' + escHtml(COLORS[c].name) + '</button>';
          }).join('') +
          '</div></div>'
        : '';

      var status = game.paused
        ? pick({ fr: 'Pause', en: 'Paused' })
        : (picking
          ? pick({ fr: 'À toi de choisir la couleur', en: 'Pick a color' })
          : (myTurn
            ? (game.drew
              ? (canPlayAny
                ? pick({ fr: 'Joue une carte, ou passe', en: 'Play a card, or pass' })
                : pick({ fr: 'Aucune carte jouable, passe', en: 'No playable card, pass' }))
              : pick({ fr: 'À toi de jouer', en: 'Your turn' }))
            : ((game.turn
              ? (isAiNick(game, game.turn)
                ? pick({ fr: 'Tour de l’IA', en: 'AI turn' })
                : pick({ fr: 'Tour de ', en: 'Turn: ' }) + game.turn)
              : ''))));

      var seatN = othersFromMe(game, me).length;
      return '<div class="ouno-table">' +
        '<div class="ouno-arena ouno-arena--' + Math.max(1, seatN) + '">' +
        '<div class="ouno-opps">' + opponentsHtml(game, me) + '</div>' +
        '<div class="ouno-felt">' +
          '<div class="ouno-piles">' +
            '<div class="ouno-pile">' +
              '<div class="ouno-pile__label">' + escHtml(pick({ fr: 'Pioche', en: 'Draw' })) +
                ' · ' + (game.deck || 0) + '</div>' +
              cardHtml('', { back: true, hero: true, act: playableDraw ? 'draw' : '', dim: !playableDraw, draw: mustDraw }) +
              (mustDraw ? '<div class="ouno-pile__hint">' + escHtml(pick({ fr: 'Clique pour piocher', en: 'Click to draw' })) + '</div>' : '') +
            '</div>' +
            '<div class="ouno-pile">' +
              '<div class="ouno-pile__label">' + escHtml(pick({ fr: 'Pose', en: 'Discard' })) + '</div>' +
              (game.top
                ? cardHtml(game.top.length === 1 ? game.top : game.top, {
                    hero: true,
                    chosen: game.color
                  })
                : '<div class="ouno-card ouno-card--hero ouno-card--empty"></div>') +
            '</div>' +
          '</div>' +
          turnClockHtml(game, left) +
          '<div class="ouno-status">' + colorBadge +
            '<span>' + escHtml(status) + '</span>' +
            (canPass ? '<button type="button" class="ouno-btn' + (canPlayAny ? ' ghost ouno-btn--pass-quiet' : ' ouno-btn--pass') + '" data-act="pass">' +
              escHtml(pick({ fr: 'Passer', en: 'Pass' })) + '</button>' : '') +
          '</div>' +
          (game.timeoutNote
            ? '<div class="ouno-block ouno-block--timeout" role="status">' + escHtml(game.timeoutNote) + '</div>'
            : '') +
          (game.block
            ? '<div class="ouno-block" role="status">' + escHtml(game.block) + '</div>'
            : '') +
          (!inGame ? waitActions(orbit, game) : '') +
          picker +
        '</div>' +
        '</div>' +
        '<div class="ouno-handwrap">' +
          '<div class="ouno-hand__label">' +
            escHtml(inGame
              ? pick({ fr: 'Ta main', en: 'Your hand' })
              : pick({ fr: 'Tu n’es pas dans cette manche', en: 'You are not in this round' })) +
            (hand.length ? ' · ' + hand.length : '') +
          '</div>' +
          '<div class="ouno-hand">' + (handHtml || '<span class="ouno-more">—</span>') + '</div>' +
        '</div>' +
        (game.winner && game.phase !== 'play'
          ? '<div class="ouno-win">' + escHtml(game.winner) + ' · ' + (game.points || 0) + ' pts</div>'
          : '') +
        '</div>';
    }

    function injectStyles() {
      var el = document.getElementById('orbit-uno-css');
      if (!el) {
        el = document.createElement('style');
        el.id = 'orbit-uno-css';
        document.head.appendChild(el);
      }
      el.textContent = [
        '.ouno-panel{position:relative;flex:0 0 auto;width:100%;z-index:20;border-bottom:1px solid color-mix(in srgb,#ef4444 28%,var(--border,#333));background:#0b3d2e;color:#f8fafc;font-size:13px;font-family:var(--font,system-ui,sans-serif);display:flex;flex-direction:column;min-height:0;overflow:hidden;box-sizing:border-box}',
        '.ouno-panel[hidden]{display:none!important}',
        '.ouno-panel--full,.ouno-panel--split{flex:1 1 auto;min-height:0;max-height:100%;border-bottom:0}',
        '.ouno-panel--chat{flex:0 0 auto;min-height:0;height:auto!important;max-height:none!important}',
        '.ouno-panel--chat .ouno-stage{display:none!important}',
        'html.ouno-full,html.ouno-full body,body.ouno-full{overflow:hidden;width:100%;max-width:100%;margin:0;padding:0;height:100%;min-height:100svh;min-height:100dvh}',
        'body.ouno-full .main{display:flex!important;flex-direction:column;overflow:hidden;min-height:0;width:100%!important;max-width:none!important;margin:0!important;padding:0!important;height:100svh!important;height:100dvh!important;max-height:100svh!important;max-height:100dvh!important}',
        'html.ouno-full .chan-hero,html.ouno-full .messages,html.ouno-full .composer,html.ouno-full .main__room-bg,html.ouno-full .empty,body.ouno-full .chan-hero,body.ouno-full .messages,body.ouno-full .composer,body.ouno-full .main__room-bg,body.ouno-full .empty,body.ouno-full .composer textarea,body.ouno-full form.composer{display:none!important;height:0!important;min-height:0!important;max-height:0!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important;opacity:0!important;margin:0!important;padding:0!important;border:0!important;flex:none!important;resize:none!important}',
        'body.ouno-full #ouno-dom-panel{flex:1 1 0;min-height:0;width:100%;max-width:none;margin:0;overflow:hidden;display:flex;flex-direction:column;box-sizing:border-box}',
        'body.ouno-full .modal,body.ouno-split .modal{z-index:400}',
        '@media(max-width:880px){body.ouno-full .app,body.ouno-full #app,body.ouno-full .shell,body.ouno-full .layout{width:100%!important;max-width:none!important;margin:0!important;padding:0!important;height:100%!important;min-height:100svh!important}body.ouno-full .topbar{z-index:60!important;position:relative}body.ouno-full .sidebar,body.ouno-full .side,body.ouno-full .rail,body.ouno-full aside.sidebar,body.ouno-full .members,body.ouno-full .memberlist,body.ouno-split .sidebar,body.ouno-split .side,body.ouno-split .rail,body.ouno-split aside.sidebar,body.ouno-split .members,body.ouno-split .memberlist{z-index:90!important}body.ouno-full .nav-backdrop,body.ouno-split .nav-backdrop{z-index:80!important}}',
        '@media(min-width:1000px){body.ouno-split .main{display:grid!important;grid-template-columns:minmax(28rem,1.25fr) minmax(14rem,.7fr);grid-template-rows:auto auto 1fr auto;align-items:stretch;overflow:hidden}body.ouno-split .topbar{grid-column:1/-1;grid-row:1}body.ouno-split .main__room-bg{grid-column:2;grid-row:2/4;height:auto!important}body.ouno-split #ouno-dom-panel{grid-column:1;grid-row:2/-1;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column;border-bottom:0;border-right:1px solid rgba(239,68,68,.28)}body.ouno-split .chan-hero{grid-column:2;grid-row:2}body.ouno-split .messages{grid-column:2;grid-row:3;min-height:0}body.ouno-split .composer{grid-column:2;grid-row:4}body.ouno-split .main>:not(.topbar):not(#ouno-dom-panel):not(.main__room-bg):not(.chan-hero):not(.messages):not(.composer){grid-column:2}}',
        '@media(max-width:999px){body.ouno-split .main{display:flex;flex-direction:column;overflow:hidden}body.ouno-split #ouno-dom-panel{flex:0 1 auto;min-height:0;max-height:min(58vh,calc(100dvh - 12rem));overflow:hidden}body.ouno-split .messages{flex:1 1 auto;min-height:8rem}}',
        '.ouno-head{position:relative;display:flex;align-items:center;gap:.45rem;padding:.42rem .7rem;background:#E31C23;color:#fff;flex:0 0 auto;z-index:30;min-width:0;overflow:visible}',
        '.ouno-head__logo{width:28px;height:28px;border-radius:8px;background:#FFD100;color:#111;font-weight:900;display:inline-flex;align-items:center;justify-content:center;letter-spacing:-.04em;font-size:.72rem;box-shadow:0 0 0 2px #111;flex:0 0 auto}',
        '.ouno-head__title{font-weight:800;font-size:.92rem;letter-spacing:.08em;flex:0 0 auto}',
        '.ouno-head__badge{font-size:.68rem;font-weight:800;padding:.16rem .6rem;border-radius:999px;background:rgba(255,255,255,.16);flex:0 0 auto;white-space:nowrap}',
        '.ouno-head__actions{margin-left:auto;display:flex;gap:.28rem;flex:0 0 auto}',
        '.ouno-head__btn.ouno-head__more,.ouno-head__menu{display:none}',
        '.ouno-head__menu{position:absolute;top:calc(100% + 6px);right:.45rem;z-index:50;min-width:12.5rem;padding:.35rem;border-radius:12px;background:#10261d;color:#fff;border:1px solid rgba(255,255,255,.14);box-shadow:0 14px 28px rgba(0,0,0,.35);flex-direction:column;gap:.2rem}',
        '.ouno-head__menu button{display:flex;align-items:center;gap:.55rem;width:100%;border:0;border-radius:9px;background:transparent;color:#fff;padding:.55rem .65rem;font-weight:800;text-align:left;cursor:pointer}',
        '.ouno-head__menu button:hover,.ouno-head__menu button:focus{background:rgba(255,255,255,.12)}',
        '.ouno-head__menu svg{width:18px;height:18px;flex:0 0 auto}',
        '.ouno-head__btn{position:relative;border:0;background:rgba(255,255,255,.16);color:#fff;min-width:36px;min-height:34px;border-radius:9px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;font-weight:800}',
        '.ouno-head__unread{position:absolute;top:-5px;right:-5px;min-width:1.15rem;height:1.15rem;padding:0 .22rem;border-radius:999px;background:#dc2626;color:#fff;font-size:.62rem;font-weight:800;line-height:1.15rem;text-align:center}',
        '.ouno-head__btn--ping{box-shadow:0 0 0 2px rgba(250,204,21,.8)}',
        '.ouno-head__btn:hover{background:rgba(255,255,255,.28)}',
        '.ouno-head__btn--on{background:rgba(250,204,21,.38)}',
        '.ouno-head__btn svg{width:18px;height:18px;display:block}',
        '.ouno-toast{flex:1;min-width:0;opacity:.92;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.ouno-clock{font-variant-numeric:tabular-nums;background:#052e16;border:1px solid #facc15;border-radius:999px;padding:.15rem .55rem;color:#fde68a;flex:0 0 auto}',
        '.ouno-waitbot{display:flex;align-items:center;justify-content:center;gap:.45rem;margin:.4rem .6rem 0;padding:.38rem .7rem;border-radius:999px;background:#052e16;border:1px solid #facc15;color:#fde68a;font-weight:800;font-size:.82rem;align-self:center}',
        '.ouno-waitbot__glass{width:18px;height:18px;flex:0 0 auto;fill:#FFD100;animation:ouno-glass 1.1s ease-in-out infinite}',
        '.ouno-waitbot__sand{fill:#fff3a3}',
        '@keyframes ouno-glass{0%,100%{transform:rotate(0deg)}45%{transform:rotate(180deg)}55%{transform:rotate(180deg)}}',
        '.ouno-count{display:flex;align-items:baseline;justify-content:center;gap:.2rem;min-width:7.2rem;padding:.25rem 1.05rem .15rem;border-radius:20px;background:#052e16;border:3px solid #FFD100;box-shadow:0 0 0 5px rgba(255,209,0,.16),0 12px 28px rgba(0,0,0,.28)}',
        '.ouno-count[hidden]{display:none!important}',
        '.ouno-count__num{font-size:clamp(3rem,10vw,4.8rem);font-weight:900;line-height:.95;color:#FFD100;font-variant-numeric:tabular-nums;-webkit-text-stroke:2px #111;paint-order:stroke fill;text-shadow:3px 3px 0 #111}',
        '.ouno-count__unit{font-size:1.15rem;font-weight:900;color:#fde68a}',
        '.ouno-count--tick .ouno-count__num{animation:ouno-tick .42s ease}',
        '.ouno-count--hot{border-color:#E31C23;box-shadow:0 0 0 5px rgba(227,28,35,.22),0 12px 28px rgba(0,0,0,.28);animation:ouno-hot 1s ease-in-out infinite}',
        '.ouno-count--hot .ouno-count__num{color:#fff}',
        '@keyframes ouno-tick{0%{transform:scale(1.22);color:#fff}100%{transform:scale(1)}}',
        '@keyframes ouno-hot{0%,100%{transform:scale(1)}50%{transform:scale(1.045)}}',
        '.ouno-stage{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}',
        '.ouno-panel--large .ouno-card{--cw:78px;--ch:116px}',
        '.ouno-card{--cw:64px;--ch:96px;position:relative;width:var(--cw);height:var(--ch);border-radius:11px;border:3px solid #fff;box-shadow:0 5px 12px rgba(0,0,0,.32);display:inline-flex;align-items:center;justify-content:center;padding:0;cursor:default;flex:0 0 auto;background:#111;color:#fff;overflow:hidden}',
        'button.ouno-card{cursor:pointer}',
        '.ouno-card--mini{--cw:28px;--ch:42px;border-width:2px;border-radius:6px;box-shadow:0 2px 6px rgba(0,0,0,.25)}',
        '.ouno-card--hero{--cw:86px;--ch:128px}',
        '.ouno-panel--large .ouno-card--hero{--cw:104px;--ch:154px}',
        '.ouno-card--R{background:#E31C23}',
        '.ouno-card--V{background:#00A651}',
        '.ouno-card--B{background:#0072CE}',
        '.ouno-card--J{background:#FFD100}',
        '.ouno-card--wild{background:#111}',
        '.ouno-card--back{background:#E31C23}',
        '.ouno-card--empty{background:rgba(255,255,255,.08);border-style:dashed}',
        '.ouno-card--play{outline:3px solid #FFD100;transform:translateY(-8px)}',
        '.ouno-card--draw{outline:3px solid #FFD100;cursor:pointer;animation:ouno-drawcue 1s ease-in-out infinite}',
        '.ouno-card--draw:hover,.ouno-card--draw:focus-visible{outline-offset:3px}',
        '.ouno-pile__hint{font-size:.72rem;font-weight:800;color:#FFD100;letter-spacing:.02em}',
        '@keyframes ouno-drawcue{0%,100%{transform:translateY(0) scale(1);box-shadow:0 5px 12px rgba(0,0,0,.32),0 0 0 0 rgba(255,209,0,.65)}50%{transform:translateY(-8px) scale(1.05);box-shadow:0 12px 18px rgba(0,0,0,.35),0 0 0 8px rgba(255,209,0,.28)}}',
        '.ouno-card--dim{opacity:.55;filter:saturate(.7)}',
        '.ouno-card__oval{width:72%;height:52%;border-radius:50%;background:#fff;transform:rotate(-32deg);display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 1px rgba(0,0,0,.08)}',
        '.ouno-card__oval--wild{position:relative;overflow:hidden;background:#fff;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;padding:2px;box-sizing:border-box}',
        '.ouno-q{display:block}',
        '.ouno-q--R{background:#E31C23;border-radius:50% 0 0 0}',
        '.ouno-q--B{background:#0072CE;border-radius:0 50% 0 0}',
        '.ouno-q--J{background:#FFD100;border-radius:0 0 0 50%}',
        '.ouno-q--V{background:#00A651;border-radius:0 0 50% 0}',
        '.ouno-card__oval b,.ouno-card__corner{color:#fff;font-weight:900;-webkit-text-stroke:2.2px #111;paint-order:stroke fill;text-shadow:1px 1px 0 #111}',
        '.ouno-card__oval b{font-size:1.45rem;transform:rotate(32deg);line-height:1}',
        '.ouno-card--mini .ouno-card__oval,.ouno-card--mini .ouno-card__corner{display:none}',
        '.ouno-card--hero .ouno-card__oval b{font-size:1.95rem}',
        '.ouno-q{width:100%;height:100%}',
        '.ouno-card--wild .ouno-card__oval--wild{width:78%;height:58%}',
        '.ouno-card__corner{position:absolute;top:4px;left:6px;font-size:.82rem}',
        '.ouno-card__corner--br{top:auto;left:auto;right:6px;bottom:4px;transform:rotate(180deg)}',
        '.ouno-card__logo{font-weight:900;letter-spacing:.02em;transform:rotate(-18deg);color:#FFD100;font-size:1.05em;-webkit-text-stroke:1.6px #111;paint-order:stroke fill;text-shadow:2px 2px 0 #111}',
        '.ouno-card--hero .ouno-card__logo{font-size:1.55rem}',
        '.ouno-card__chosen{position:absolute;left:8px;right:8px;bottom:8px;height:7px;border-radius:99px;box-shadow:0 0 0 1px #fff}',
        '.ouno-card__chosen--R{background:#E31C23}.ouno-card__chosen--V{background:#00A651}.ouno-card__chosen--B{background:#0072CE}.ouno-card__chosen--J{background:#FFD100}',
        '.ouno-idle{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.8rem;padding:1.2rem;text-align:center}',
        '.ouno-offline__badge{font-size:.78rem;font-weight:800;letter-spacing:.04em;padding:.2rem .7rem;border-radius:999px;background:#E31C23;color:#fff}',
        '.ouno-offline__txt{max-width:28rem;opacity:.88;line-height:1.4}',
        '.ouno-panel--offline .ouno-head__badge{background:#7f1d1d}',
        '.ouno-idle__logo{font-size:clamp(2.4rem,8vw,4.4rem);font-weight:900;letter-spacing:.12em;color:#FFD100;-webkit-text-stroke:3px #111;paint-order:stroke fill;text-shadow:4px 4px 0 #111}',
        '.ouno-brand{display:flex;align-items:center;justify-content:center;gap:.55rem .7rem;flex-wrap:wrap}',
        '.ouno-by{display:inline-flex;align-items:center;gap:.28rem;color:#dbeafe;font-size:.78rem;font-weight:700;line-height:1}',
        '.ouno-by__logo{display:inline-flex;align-items:center;gap:.22rem;background:#fff;border-radius:999px;padding:.16rem .38rem .16rem .22rem;box-shadow:0 1px 0 rgba(255,255,255,.35),0 2px 6px rgba(0,0,0,.28)}',
        '.ouno-by__logo img{width:22px;height:24px;object-fit:contain;display:block}',
        '.ouno-by__name{font-style:italic;font-weight:800;color:#1557d6;letter-spacing:-.03em}',
        '.ouno-by__chat{font-style:normal;font-weight:800;font-size:.72em;color:#fff;background:#1d4ed8;border-radius:.4rem .4rem .4rem .12rem;padding:.08rem .28rem .1rem}',
        '.ouno-idle__ask{margin:0;font-size:clamp(1.4rem,3.6vw,2rem);font-weight:900;color:#FFD100;letter-spacing:.02em;text-shadow:2px 2px 0 #111}',
        '.ouno-welcome{display:flex;align-items:flex-end;justify-content:center;height:9.4rem;margin:.15rem 0 .1rem}',
        '.ouno-welcome .ouno-card{--cw:74px;--ch:110px;margin-left:-30px;box-shadow:0 12px 22px rgba(0,0,0,.38)}',
        '.ouno-welcome .ouno-card:first-child{margin-left:0}',
        '.ouno-welcome .ouno-card:nth-child(1){transform:rotate(-18deg) translateY(10px)}',
        '.ouno-welcome .ouno-card:nth-child(2){transform:rotate(-8deg) translateY(3px)}',
        '.ouno-welcome .ouno-card:nth-child(3){transform:translateY(-8px);z-index:2}',
        '.ouno-welcome .ouno-card:nth-child(4){transform:rotate(9deg) translateY(3px)}',
        '.ouno-welcome .ouno-card:nth-child(5){transform:rotate(18deg) translateY(10px)}',
        '.ouno-prep{position:relative;width:min(22rem,94%);height:8.4rem;margin:.1rem 0 .15rem}',
        '.ouno-prep__deck{position:absolute;left:.2rem;bottom:.35rem;z-index:1}',
        '.ouno-prep__deck .ouno-card{--cw:52px;--ch:78px;box-shadow:0 8px 16px rgba(0,0,0,.34)}',
        '.ouno-prep__fan{position:absolute;left:50%;bottom:0;display:flex;align-items:flex-end;justify-content:center;transform:translateX(-42%)}',
        '.ouno-prep__fan .ouno-card{--cw:58px;--ch:86px;margin-left:-24px;box-shadow:0 10px 18px rgba(0,0,0,.36);animation:ouno-deal 3.4s ease-in-out infinite}',
        '.ouno-prep__fan .ouno-card:first-child{margin-left:0}',
        '.ouno-prep__fan .ouno-card:nth-child(1){--r:-16deg;--y:8px;animation-delay:0s}',
        '.ouno-prep__fan .ouno-card:nth-child(2){--r:-7deg;--y:2px;animation-delay:.18s}',
        '.ouno-prep__fan .ouno-card:nth-child(3){--r:0deg;--y:-8px;animation-delay:.36s;z-index:2}',
        '.ouno-prep__fan .ouno-card:nth-child(4){--r:8deg;--y:2px;animation-delay:.54s}',
        '.ouno-prep__fan .ouno-card:nth-child(5){--r:16deg;--y:8px;animation-delay:.72s}',
        '@keyframes ouno-deal{0%{opacity:0;transform:translate(-78px,16px) rotate(-26deg) scale(.82)}16%{opacity:1}38%,72%{opacity:1;transform:rotate(var(--r,0deg)) translateY(var(--y,0))}100%{opacity:.15;transform:translate(10px,-8px) rotate(10deg) scale(.9)}}',
        '.ouno-waitplay{display:flex;flex-direction:column;align-items:center;gap:.28rem}',
        '.ouno-waitplay__ask{margin:0;font-size:clamp(1.15rem,3.2vw,1.55rem);font-weight:900;color:#FFD100;letter-spacing:.01em;text-shadow:2px 2px 0 #111}',
        '.ouno-waitplay__when{margin:.15rem 0 0;font-weight:900;font-size:1.05rem;color:#fff}',
        '.ouno-signed{display:inline-flex;align-items:center;gap:.35rem;padding:.42rem .95rem;border-radius:999px;background:#FFD100;color:#111;font-weight:900;font-size:1rem;border:3px solid #111;box-shadow:0 4px 0 #b45309,0 0 0 4px rgba(255,209,0,.22)}',
        '.ouno-signed::before{content:"✓";font-weight:900}',
        '.ouno-table{flex:1;min-height:0;display:flex;flex-direction:column}',
        '.ouno-arena{position:relative;flex:1 1 auto;min-height:0;overflow:hidden}',
        '.ouno-opps{position:absolute;inset:0;z-index:3;pointer-events:none}',
        '.ouno-opp{position:absolute;pointer-events:auto;min-width:7.8rem;max-width:11rem;padding:.4rem .5rem .45rem;border-radius:14px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.12);text-align:center}',
        '.ouno-opp--top{top:.85rem;left:50%;transform:translateX(-50%)}',
        '.ouno-opp--left{left:1.05rem;top:46%;transform:translateY(-50%)}',
        '.ouno-opp--right{right:1.05rem;top:46%;transform:translateY(-50%)}',
        '.ouno-opp--tl{top:.85rem;left:20%}',
        '.ouno-opp--tr{top:.85rem;right:20%}',
        '.ouno-opp--turn{border-color:#facc15;box-shadow:0 0 0 1px #facc15}',
        '.ouno-opp--uno{background:rgba(185,28,28,.35)}',
        '.ouno-opp--ai{border-color:#60a5fa}',
        '.ouno-chip--ai{background:rgba(96,165,250,.28)}',
        '.ouno-chip--ready{box-shadow:0 0 0 1px #86efac}',
        '.ouno-opp__name{display:flex;justify-content:center;align-items:center;gap:.35rem;font-weight:800;font-size:.82rem;margin-bottom:.1rem}',
        '.ouno-opp__count{font-size:1.55rem;font-weight:900;line-height:1;color:#FFD100;margin:.1rem 0 .3rem}',
        '.ouno-opp__count small{font-size:.72rem;font-weight:800;color:#f8fafc;opacity:.85}',
        '.ouno-opp__cards{display:flex;align-items:center;justify-content:center;min-height:58px;max-width:100%;overflow:hidden}',
        '.ouno-opp .ouno-card{--cw:40px;--ch:60px;border-width:2px;border-radius:8px}',
        '.ouno-panel--large .ouno-opp .ouno-card{--cw:48px;--ch:72px}',
        '.ouno-opp__cards .ouno-card{margin-left:var(--ouno-opp-shift,-22px)}',
        '.ouno-opp__cards .ouno-card:first-child{margin-left:0}',
        '.ouno-felt{height:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.7rem;padding:1rem .8rem;box-sizing:border-box;background:radial-gradient(ellipse at center,rgba(255,255,255,.06),transparent 60%)}',
        '.ouno-arena--1 .ouno-felt{padding-top:7.4rem}',
        '.ouno-arena--2 .ouno-felt,.ouno-arena--3 .ouno-felt,.ouno-arena--4 .ouno-felt,.ouno-arena--5 .ouno-felt{padding-left:9.2rem;padding-right:9.2rem}',
        '.ouno-wait{display:flex;flex-direction:column;align-items:center;gap:.4rem;margin:.35rem 0 .1rem}',
        '.ouno-wait__status{font-weight:800;color:#FFD100}',
        '.ouno-arena--3 .ouno-felt,.ouno-arena--4 .ouno-felt,.ouno-arena--5 .ouno-felt{padding-top:7.2rem}',
        '.ouno-piles{display:flex;gap:1.4rem;align-items:flex-end}',
        '.ouno-pile{display:flex;flex-direction:column;align-items:center;gap:.35rem}',
        '.ouno-pile__label{font-size:.72rem;font-weight:800;letter-spacing:.04em;opacity:.85}',
        '.ouno-turnclock{display:flex;flex-direction:column;align-items:center;gap:.1rem;min-width:9.5rem;padding:.35rem .8rem .3rem;border-radius:16px;background:#052e16;border:2px solid #FFD100;box-shadow:0 8px 18px rgba(0,0,0,.25)}',
        '.ouno-turnclock span{font-size:.72rem;font-weight:800;letter-spacing:.04em;color:#fde68a}',
        '.ouno-turnclock b{font-size:1.7rem;font-weight:900;line-height:1;color:#FFD100;font-variant-numeric:tabular-nums}',
        '.ouno-turnclock--hot{border-color:#E31C23;animation:ouno-hot 1s ease-in-out infinite}',
        '.ouno-turnclock--hot b{color:#fff}',
        '.ouno-status{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;justify-content:center;font-weight:700}',
        '.ouno-color{padding:.12rem .5rem;border-radius:999px;font-size:.72rem;font-weight:800}',
        '.ouno-color--R{background:#E31C23}.ouno-color--V{background:#00A651}.ouno-color--B{background:#0072CE}.ouno-color--J{background:#FFD100;color:#111}',
        '.ouno-handwrap{flex:0 0 auto;padding:.35rem .7rem .75rem;background:linear-gradient(180deg,transparent,rgba(0,0,0,.22));display:flex;flex-direction:column;align-items:center}',
        '.ouno-hand__label{font-size:.8rem;font-weight:800;opacity:.9;margin:0 0 .3rem;text-align:center}',
        '.ouno-hand{display:flex;align-items:flex-end;justify-content:safe center;overflow-x:auto;width:100%;padding:.7rem .4rem .25rem;min-height:148px;box-sizing:border-box}',
        '.ouno-hand .ouno-card{--cw:82px;--ch:122px;margin-left:var(--ouno-shift,-12px);transition:transform .12s ease}',
        '.ouno-panel--large .ouno-hand .ouno-card{--cw:98px;--ch:146px}',
        '.ouno-hand .ouno-card:first-child{margin-left:0}',
        '.ouno-hand .ouno-card:hover{transform:translateY(-14px);z-index:2}',
        '.ouno-panel--large .ouno-hand{min-height:172px}',
        '.ouno-btn{border:0;border-radius:10px;padding:.45rem .8rem;cursor:pointer;background:#facc15;color:#1c1917;font-weight:800}',
        '.ouno-btn.ghost{background:transparent;color:#fff;border:1px solid rgba(255,255,255,.35)}',
        '.ouno-btn--on{background:#facc15;color:#1c1917;border-color:#facc15}',
        '.ouno-btn--pass{font-size:1.05rem;padding:.62rem 1.2rem;border-radius:999px;border:3px solid #fff;box-shadow:0 0 0 4px rgba(255,209,0,.5),0 8px 18px rgba(0,0,0,.35);animation:ouno-pass 1.05s ease-in-out infinite}',
        '.ouno-btn--pass:hover,.ouno-btn--pass:focus-visible{background:#fff3a3;outline:none}',
        '.ouno-btn--pass-quiet{padding:.32rem .7rem;font-size:.86rem;font-weight:700}',
        '.ouno-btn--start{padding:.7rem 1.25rem;font-size:1.02rem;border-radius:999px;border:3px solid #111;background:#FFD100;box-shadow:0 5px 0 #b45309,0 0 0 4px rgba(255,209,0,.28),0 12px 22px rgba(0,0,0,.28);animation:ouno-start 1.2s ease-in-out infinite}',
        '.ouno-btn--solo{background:#0072CE;color:#fff;border:2px solid #083b6b;box-shadow:0 3px 0 #052e52;transition:background .15s ease,transform .15s ease,box-shadow .15s ease}',
        '.ouno-btn--solo:hover,.ouno-btn--solo:focus-visible{background:#2b95ea;transform:translateY(-2px);box-shadow:0 5px 0 #052e52,0 0 0 4px rgba(43,149,234,.35);outline:none}',
        '.ouno-btn--solo:active{transform:translateY(1px);box-shadow:0 1px 0 #052e52}',
        '.ouno-btn--solo.ghost{background:transparent;color:#fff;border:1px solid rgba(255,255,255,.35);box-shadow:none}',
        '.ouno-btn--solo.ghost:hover,.ouno-btn--solo.ghost:focus-visible{background:rgba(255,255,255,.14);transform:none;box-shadow:none}',
        '@keyframes ouno-pass{0%,100%{transform:scale(1);box-shadow:0 0 0 4px rgba(255,209,0,.5),0 8px 18px rgba(0,0,0,.35)}50%{transform:scale(1.08);box-shadow:0 0 0 10px rgba(255,209,0,.22),0 10px 22px rgba(0,0,0,.4)}}',
        '@keyframes ouno-start{0%,100%{transform:translateY(0) scale(1);box-shadow:0 5px 0 #b45309,0 0 0 4px rgba(255,209,0,.28),0 12px 22px rgba(0,0,0,.28)}50%{transform:translateY(-3px) scale(1.05);box-shadow:0 8px 0 #b45309,0 0 0 10px rgba(255,209,0,.16),0 16px 26px rgba(0,0,0,.32)}}',
        '.ouno-row{display:flex;gap:.45rem;flex-wrap:wrap;justify-content:center}',
        '.ouno-chips{display:flex;flex-wrap:wrap;gap:.35rem;justify-content:center}',
        '.ouno-chip{background:rgba(255,255,255,.12);border-radius:999px;padding:.2rem .55rem;font-weight:700}',
        '.ouno-pick{background:rgba(0,0,0,.28);border-radius:14px;padding:.6rem .75rem;text-align:center}',
        '.ouno-pick__row{display:flex;gap:.4rem;flex-wrap:wrap;justify-content:center}',
        '.ouno-pick__btn{border:0;border-radius:10px;min-width:5.4rem;padding:.5rem .6rem;font-weight:800;color:#fff;cursor:pointer}',
        '.ouno-pick__btn--R{background:#E31C23}.ouno-pick__btn--V{background:#00A651}.ouno-pick__btn--B{background:#0072CE}.ouno-pick__btn--J{background:#FFD100;color:#111}',
        '.ouno-more{font-weight:800;opacity:.8;padding:0 .3rem}',
        '.ouno-win{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);background:#111827;border:2px solid #facc15;border-radius:14px;padding:.7rem 1rem;font-weight:900}',
        '.ouno-result{max-width:28rem;background:rgba(0,0,0,.28);border:1px solid rgba(250,204,21,.55);border-radius:14px;padding:.55rem .8rem;text-align:center}',
        '.ouno-result p{margin:.15rem 0;line-height:1.35}',
        '.ouno-result--win{border-color:#FFD100;background:rgba(255,209,0,.12);box-shadow:0 0 24px rgba(255,209,0,.18)}',
        '.ouno-result--loss{max-width:24rem;padding:.4rem .7rem;font-size:.92rem;opacity:.95}',
        '.ouno-idle--win,.ouno-idle--loss{position:relative;overflow:hidden}',
        '.ouno-gagne{font-size:clamp(2.8rem,10vw,5.2rem);font-weight:900;letter-spacing:.08em;color:#FFD100;line-height:1;-webkit-text-stroke:3px #111;paint-order:stroke fill;text-shadow:4px 4px 0 #111,0 0 22px rgba(255,209,0,.55);animation:ouno-winpop .7s ease}',
        '.ouno-gagne--other{display:flex;flex-wrap:wrap;justify-content:center;align-items:baseline;gap:.28em;font-size:clamp(2rem,7vw,3.6rem);letter-spacing:.02em;line-height:1.05;max-width:92%}',
        '.ouno-gagne__nick{overflow-wrap:anywhere;max-width:100%;margin-right:.42em}',
        '.ouno-gagne__verb{white-space:nowrap}',
        '.ouno-again{font-size:clamp(1.45rem,4.4vw,2.05rem);font-weight:900;color:#FFD100;letter-spacing:.02em;text-shadow:2px 2px 0 #111}',
        '.ouno-next{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.35rem;min-width:13rem}',
        '.ouno-next .ouno-count{opacity:1;position:relative;z-index:1}',
        '.ouno-next p{margin:0;font-weight:900;font-size:1.12rem;color:#fff}',
        '.ouno-sparkles{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}',
        '.ouno-sparkles i{position:absolute;width:9px;height:9px;margin:-4px 0 0 -4px;border-radius:50%;background:#FFD100;box-shadow:0 0 10px 3px rgba(255,209,0,.85);animation:ouno-spark 1.35s ease-in-out infinite}',
        '.ouno-sparkles i:nth-child(3n){width:5px;height:5px;background:#fff6bf}',
        '.ouno-sparkles i:nth-child(4n){width:12px;height:12px}',
        '@keyframes ouno-spark{0%,100%{transform:scale(.35);opacity:.15}45%{transform:scale(1.15);opacity:1}70%{transform:scale(.7);opacity:.45}}',
        '@keyframes ouno-winpop{0%{transform:scale(.7);opacity:0}70%{transform:scale(1.06);opacity:1}100%{transform:scale(1)}}',
        '.ouno-relaunch{margin:0;max-width:28rem;font-weight:700;opacity:.92}',
        '.ouno-block{max-width:28rem;margin:.15rem auto 0;padding:.4rem .7rem;border-radius:10px;background:#7f1d1d;color:#fff;font-weight:800;text-align:center}',
        '.ouno-block--timeout{background:#9a3412}',
        '.ouno-tour{position:absolute;inset:0;z-index:55;pointer-events:auto;overflow:hidden}',
        '.ouno-tour--pass{pointer-events:none}',
        '.ouno-tour--pass .ouno-tour__card{pointer-events:auto}',
        '.ouno-tour__spot{position:absolute;z-index:1;pointer-events:none;border-radius:12px;box-shadow:0 0 0 3px #FFD100,0 0 0 9999px rgba(3,18,12,.62);transition:top .2s ease,left .2s ease,width .2s ease,height .2s ease}',
        '.ouno-tour--launch .ouno-tour__spot{border-radius:999px;animation:ounoTourPulse 1.15s ease-in-out infinite}',
        '@keyframes ounoTourPulse{0%,100%{box-shadow:0 0 0 4px #FFD100,0 0 0 9999px rgba(3,18,12,.58)}50%{box-shadow:0 0 0 9px #E31C23,0 0 0 9999px rgba(3,18,12,.5)}}',
        '.ouno-tour__card{position:absolute;z-index:2;width:min(22.5rem,calc(100% - 1.5rem));background:#10261d;color:#f8fafc;border-radius:16px;padding:.9rem 1rem .85rem;box-shadow:0 18px 40px -12px rgba(0,0,0,.55);border:1px solid rgba(255,209,0,.35)}',
        '.ouno-tour__n{margin:0 0 .28rem;font-size:.68rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#FFD100}',
        '.ouno-tour__card h3{margin:0 0 .4rem;font-size:1.05rem;font-weight:900}',
        '.ouno-tour__card p{margin:0;font-size:.84rem;line-height:1.45}',
        '.ouno-tour__list{margin:.45rem 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:.28rem}',
        '.ouno-tour__list li{display:flex;align-items:flex-start;gap:.45rem;font-size:.8rem;line-height:1.35}',
        '.ouno-tour__ico{flex-shrink:0;width:1.45rem;height:1.45rem;border-radius:7px;display:grid;place-items:center;background:#E31C23;color:#fff;font-size:.78rem;font-weight:900}',
        '.ouno-tour__nav{display:flex;align-items:center;justify-content:space-between;gap:.45rem;margin-top:.85rem}',
        '.ouno-tour__skip{border:0;background:none;color:#d1d5db;font-size:.78rem;font-weight:700;cursor:pointer;text-decoration:underline;padding:.25rem}',
        '.ouno-tour__next{border:0;border-radius:999px;padding:.5rem 1rem;font-size:.84rem;font-weight:900;cursor:pointer;background:#E31C23;color:#fff;min-height:38px}',
        '@media (prefers-reduced-motion:reduce){.ouno-tour--launch .ouno-tour__spot{animation:none}}',
        '.ouno-bug{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(3,18,12,.55)}',
        '.ouno-bug__box{width:min(28rem,100%);background:#10261d;color:#f8fafc;border:1px solid rgba(255,255,255,.14);border-radius:16px;box-shadow:0 18px 40px rgba(0,0,0,.4);overflow:hidden}',
        '.ouno-bug__head{display:flex;align-items:center;justify-content:space-between;gap:.6rem;padding:.75rem .9rem;background:#E31C23;color:#fff}',
        '.ouno-bug__head h3{margin:0;font-size:1rem;font-weight:900}',
        '.ouno-bug__x{border:0;background:rgba(255,255,255,.16);color:#fff;width:2rem;height:2rem;border-radius:8px;cursor:pointer;font-size:1rem}',
        '.ouno-bug__body{display:flex;flex-direction:column;gap:.55rem;padding:.85rem .9rem 1rem}',
        '.ouno-bug__hint,.ouno-bug__note{margin:0;font-size:.8rem;line-height:1.4}',
        '.ouno-bug__note{opacity:.78;font-size:.72rem}',
        '.ouno-bug textarea{width:100%;min-height:7rem;resize:vertical;border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:.65rem .7rem;font:inherit;background:#0b3d2e;color:#f8fafc;box-sizing:border-box}',
        '.ouno-bug textarea:focus{outline:none;border-color:#FFD100;box-shadow:0 0 0 2px rgba(255,209,0,.25)}',
        '.ouno-bug__attach{position:relative;display:inline-flex;align-items:center;gap:.35rem;align-self:flex-start;border:1px dashed rgba(255,209,0,.45);border-radius:10px;padding:.38rem .7rem;font-size:.78rem;font-weight:800;cursor:pointer}',
        '.ouno-bug__attach input{position:absolute;inset:0;opacity:0;cursor:pointer;font-size:16px}',
        '.ouno-bug__attach--off{opacity:.55;pointer-events:none}',
        '.ouno-bug__thumbs{display:flex;flex-wrap:wrap;gap:.35rem}',
        '.ouno-bug__thumb{position:relative;width:4.4rem;height:4.4rem;border-radius:10px;overflow:hidden;border:1px solid rgba(255,255,255,.16);background:#071910}',
        '.ouno-bug__thumb img{width:100%;height:100%;object-fit:cover;display:block}',
        '.ouno-bug__thumb button{position:absolute;top:.15rem;right:.15rem;width:1.15rem;height:1.15rem;border:0;border-radius:999px;background:rgba(15,23,42,.78);color:#fff;font-size:.7rem;font-weight:900;cursor:pointer}',
        '.ouno-bug__status{margin:0;font-size:.8rem;font-weight:700}',
        '.ouno-bug__status--err{color:#fecaca}',
        '.ouno-bug__status--ok{color:#bbf7d0}',
        '.ouno-bug__send{border:0;border-radius:999px;padding:.6rem 1rem;font-weight:900;cursor:pointer;background:#E31C23;color:#fff}',
        '.ouno-bug__send:disabled{opacity:.6;cursor:default}',
        '.ouno-modal{position:absolute;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:40;padding:1rem}',
        '.ouno-modal__box{width:min(28rem,100%);background:#10261d;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:1rem;display:flex;flex-direction:column;gap:.7rem}',
        '.ouno-modal__list{margin:0;padding-left:1.1rem;line-height:1.45}',
        '.ouno-set{display:flex;flex-direction:column;gap:.55rem}',
        '.ouno-set__row{display:flex;justify-content:space-between;gap:.6rem;align-items:center}',
        '.ouno-set__opts{display:flex;gap:.3rem}',
        '.ouno-fx{position:fixed;inset:0;z-index:90;pointer-events:none;display:flex;align-items:center;justify-content:center}',
        '.ouno-fx[hidden]{display:none!important}',
        '.ouno-fx__card{background:#E31C23;color:#FFD100;font-weight:900;font-size:clamp(2.4rem,10vw,5rem);letter-spacing:.08em;padding:.4rem 1.1rem;border-radius:18px;transform:rotate(-8deg);box-shadow:0 18px 40px rgba(0,0,0,.35);text-align:center;-webkit-text-stroke:2px #111}',
        '.ouno-fx__card small{display:block;font-size:.9rem;color:#111;letter-spacing:0}',
        '.ouno-drawfx{position:absolute;inset:0;z-index:45;pointer-events:none;overflow:hidden}',
        '.ouno-drawfx__label{position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);max-width:min(92%,22rem);text-align:center;line-height:1.2;background:#111827;color:#FFD100;border:2px solid #FFD100;border-radius:14px;padding:.45rem .8rem;font-weight:900;box-shadow:0 10px 24px rgba(0,0,0,.35);animation:ouno-drawlabel 1.1s ease forwards}',
        '.ouno-drawfx__card{position:absolute;width:42px;height:62px;border-radius:8px;border:2px solid #fff;background:repeating-linear-gradient(135deg,#111 0 8px,#1f2937 8px 16px);box-shadow:0 6px 14px rgba(0,0,0,.35);animation:ouno-drawfly .72s ease forwards}',
        '.ouno-drawfx__face{position:absolute;animation:ouno-drawfly .72s ease forwards}',
        '.ouno-drawfx__face .ouno-card{--cw:42px;--ch:62px}',
        '.ouno-drawfx--penalty{display:flex;align-items:center;justify-content:center;padding-bottom:10vh;background:rgba(3,18,12,.38)}',
        '.ouno-drawfx__show{display:flex;flex-direction:column;align-items:center;gap:.7rem;animation:ouno-closeup 2.1s ease forwards}',
        '.ouno-drawfx__show .ouno-card{--cw:min(38vw,168px);--ch:calc(var(--cw) * 1.48);border-width:5px;border-radius:18px;box-shadow:0 24px 48px rgba(0,0,0,.5)}',
        '.ouno-drawfx__show .ouno-card__oval b{font-size:2.6rem}',
        '.ouno-drawfx__show .ouno-card__corner{font-size:1.15rem;top:8px;left:10px}',
        '.ouno-drawfx__show .ouno-card__corner--br{top:auto;left:auto;right:10px;bottom:8px}',
        '.ouno-drawfx__show .ouno-card__chosen{left:14px;right:14px;bottom:12px;height:10px}',
        '.ouno-drawfx--penalty .ouno-drawfx__label{position:static;transform:none;animation:none}',
        '@keyframes ouno-drawfly{0%{transform:translate(0,0) rotate(-10deg) scale(1);opacity:1}100%{transform:translate(var(--dx),var(--dy)) rotate(14deg) scale(.72);opacity:.2}}',
        '@keyframes ouno-drawlabel{0%{transform:translate(-50%,-40%) scale(.86);opacity:0}18%{transform:translate(-50%,-50%) scale(1);opacity:1}78%{opacity:1}100%{opacity:0}}',
        '@keyframes ouno-closeup{0%{opacity:0;transform:scale(.55)}16%{opacity:1;transform:scale(1.04)}28%{transform:scale(1)}74%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.94)}}',
        '@media (max-width:720px){.ouno-handwrap{padding-left:.28rem;padding-right:.28rem}.ouno-hand{--ouno-shift:-16px;overflow-x:hidden;padding-left:.2rem;padding-right:.2rem;min-height:128px}.ouno-hand .ouno-card{--cw:70px;--ch:104px}.ouno-opp{min-width:6.4rem;max-width:8.2rem;padding:.3rem .35rem}.ouno-opp .ouno-card{--cw:32px;--ch:48px}.ouno-opp__count{font-size:1.25rem}.ouno-opp--left{left:.65rem}.ouno-opp--right{right:.65rem}.ouno-arena--2 .ouno-opp--left,.ouno-arena--2 .ouno-opp--right{top:.55rem;transform:none}.ouno-arena--2 .ouno-felt{padding-top:7.6rem;padding-left:.7rem;padding-right:.7rem}.ouno-arena--3 .ouno-felt,.ouno-arena--4 .ouno-felt,.ouno-arena--5 .ouno-felt{padding-left:7.1rem;padding-right:7.1rem}.ouno-arena--1 .ouno-felt{padding-top:6.4rem}.ouno-piles{gap:.7rem}.ouno-card--hero{--cw:72px;--ch:108px}.ouno-head{padding:.35rem .45rem;gap:.32rem}.ouno-head__title,.ouno-head__desk,.ouno-toast{display:none}.ouno-head__btn.ouno-head__more{display:inline-flex}.ouno-head__menu{display:flex}.ouno-head__badge{max-width:7.2rem;overflow:hidden;text-overflow:ellipsis}.ouno-btn--pass{font-size:1rem;padding:.55rem 1rem}.ouno-drawfx__show .ouno-card{--cw:min(46vw,148px)}}',
        '@media (max-width:720px){.ouno-gagne{font-size:clamp(2.4rem,14vw,3.4rem)}.ouno-gagne--other{font-size:clamp(1.45rem,7vw,2rem)}.ouno-again{font-size:1.4rem}.ouno-next{min-height:5.6rem}.ouno-idle--win,.ouno-idle--loss{gap:.55rem;padding:.8rem}.ouno-welcome{height:7.6rem}.ouno-welcome .ouno-card{--cw:58px;--ch:86px;margin-left:-24px}.ouno-prep{height:7.1rem}.ouno-prep__deck .ouno-card{--cw:42px;--ch:62px}.ouno-prep__fan .ouno-card{--cw:48px;--ch:72px;margin-left:-20px}.ouno-waitplay__ask{font-size:1.15rem}.ouno-signed{font-size:.92rem;padding:.36rem .78rem}.ouno-idle__ask{font-size:1.35rem}.ouno-btn--start{font-size:.95rem;padding:.62rem 1rem}.ouno-by{font-size:.72rem}.ouno-by__logo{padding:.12rem .32rem .12rem .18rem}.ouno-by__logo img{width:18px;height:20px}}',
        '@media (prefers-reduced-motion:reduce){.ouno-hand .ouno-card,.ouno-card--play,.ouno-card--draw,.ouno-count--tick .ouno-count__num,.ouno-count--hot,.ouno-drawfx__card,.ouno-drawfx__face,.ouno-drawfx__label,.ouno-btn--pass,.ouno-btn--start,.ouno-btn--solo,.ouno-waitbot__glass,.ouno-drawfx__show,.ouno-sparkles i,.ouno-gagne,.ouno-prep__fan .ouno-card{transition:none;animation:none}.ouno-hand .ouno-card,.ouno-card--play,.ouno-card--draw,.ouno-count--tick .ouno-count__num,.ouno-count--hot,.ouno-drawfx__card,.ouno-drawfx__face,.ouno-btn--pass,.ouno-btn--start,.ouno-btn--solo,.ouno-gagne{transform:none}.ouno-prep__fan .ouno-card{opacity:1;transform:rotate(var(--r,0deg)) translateY(var(--y,0))}.ouno-drawfx__label{transform:translate(-50%,-50%)}.ouno-drawfx--penalty .ouno-drawfx__label{transform:none}.ouno-sparkles i{opacity:.7}}'
      ].join('');
    }

    function fitOppCards(root) {
      if (!root || root.hidden) return;
      var rows = root.querySelectorAll('.ouno-opp__cards');
      Array.prototype.forEach.call(rows, function (row) {
        var cards = Array.prototype.slice.call(row.querySelectorAll('.ouno-card'));
        row.style.removeProperty('--ouno-opp-shift');
        cards.forEach(function (card) {
          card.style.removeProperty('--cw');
          card.style.removeProperty('--ch');
        });
        if (!cards.length) return;
        var avail = row.clientWidth;
        if (!avail || row.scrollWidth <= avail + 1) return;
        var cw = cards[0].getBoundingClientRect().width;
        var ch = cards[0].getBoundingClientRect().height;
        var more = row.querySelector('.ouno-more');
        var moreW = more ? more.getBoundingClientRect().width : 0;
        var n = cards.length;
        var minShow = Math.max(10, Math.round(cw * 0.28));
        if (n > 1 && n * cw + moreW > avail) {
          var cwFit = Math.min(cw, (avail - moreW - (n - 1) * minShow));
          if (cwFit < cw && cwFit >= 22) {
            var chFit = Math.round(cwFit * (ch / cw));
            cards.forEach(function (card) {
              card.style.setProperty('--cw', Math.round(cwFit) + 'px');
              card.style.setProperty('--ch', chFit + 'px');
            });
            cw = cards[0].getBoundingClientRect().width;
          }
        }
        if (n < 2) return;
        var shift = (n * cw + moreW - avail) / (n - 1);
        var maxShift = Math.max(0, cw - minShow);
        if (shift < 0) shift = 0;
        if (shift > maxShift) shift = maxShift;
        row.style.setProperty('--ouno-opp-shift', (-shift).toFixed(2) + 'px');
      });
    }

    function fitHand(root) {
      if (!root || root.hidden) return;
      fitOppCards(root);
      var hand = root.querySelector('.ouno-hand');
      if (!hand) return;
      var cards = Array.prototype.slice.call(hand.querySelectorAll('.ouno-card'));
      hand.style.removeProperty('--ouno-shift');
      cards.forEach(function (card) {
        card.style.removeProperty('--cw');
        card.style.removeProperty('--ch');
      });
      if (cards.length < 2) return;
      var narrow = window.matchMedia && window.matchMedia('(max-width:720px)').matches;
      if (!narrow) return;
      var style = window.getComputedStyle(hand);
      var pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      var avail = Math.max(0, hand.clientWidth - pad - 4);
      var cw = cards[0].getBoundingClientRect().width;
      var n = cards.length;
      if (!cw || !avail) return;
      var minShow = Math.max(24, Math.round(cw * 0.36));
      if (n * cw > avail) {
        var cwFit = Math.min(cw, avail - (n - 1) * minShow);
        if (cwFit < minShow + 10) {
          minShow = Math.max(16, Math.floor((avail - 40) / Math.max(1, n - 1)));
          cwFit = Math.min(cw, Math.max(40, avail - (n - 1) * minShow));
        }
        if (cwFit < cw) {
          var chFit = Math.round(cwFit * (cards[0].getBoundingClientRect().height / cw));
          cards.forEach(function (card) {
            card.style.setProperty('--cw', Math.round(cwFit) + 'px');
            card.style.setProperty('--ch', chFit + 'px');
          });
          cw = cards[0].getBoundingClientRect().width;
        }
      }
      var shift = n * cw > avail ? (n * cw - avail) / (n - 1) : 0;
      var maxShift = Math.max(0, cw - minShow);
      if (shift > maxShift) shift = maxShift;
      hand.style.setProperty('--ouno-shift', (-Math.max(0, shift)).toFixed(2) + 'px');
    }

    function tourDone(orbit) {
      try {
        if (orbit) return orbit.storage.get(STORAGE_TOUR_DONE, false) === true;
      } catch (e) { /* ignore */ }
      return false;
    }

    function markTourDone(orbit) {
      try { if (orbit) orbit.storage.set(STORAGE_TOUR_DONE, true); } catch (e) { /* ignore */ }
    }

    function tourSteps() {
      return [
        {
          sel: '[data-tour="head"]',
          title: pick({ fr: 'Bienvenue au UNO !', en: 'Welcome to UNO!' }),
          html: '<p>' + escHtml(pick({
            fr: 'Ce bandeau rouge reste affiché pendant la partie. À droite, le menu. Ensuite, on voit comment lancer une partie et jouer.',
            en: 'This red bar stays on screen during the game. The menu is on the right. Next, you’ll see how to start and play.',
          })) + '</p>',
        },
        {
          sel: '[data-tour="actions"]',
          title: pick({ fr: 'Les icônes du menu', en: 'Menu icons' }),
          html: (window.innerWidth <= 720
            ? '<p>' + escHtml(pick({ fr: 'Sur un petit écran, ouvre le menu ⋯.', en: 'On a small screen, open the ⋯ menu.' })) + '</p>'
            : '') +
            '<ul class="ouno-tour__list">' +
            '<li><span class="ouno-tour__ico">?</span>' + escHtml(pick({ fr: 'Aide : commandes, et ce didacticiel.', en: 'Help: commands, and this tutorial.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">🐞</span>' + escHtml(pick({ fr: 'Signaler un bug à l’équipe.', en: 'Report a bug to the team.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">☰</span>' + escHtml(pick({ fr: 'Règles du jeu.', en: 'Game rules.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">⚙</span>' + escHtml(pick({ fr: 'Taille des cartes et surlignage.', en: 'Card size and highlighting.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">▢</span>' + escHtml(pick({ fr: 'Plein écran ou jeu + tchat.', en: 'Fullscreen or game + chat.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">💬</span>' + escHtml(pick({ fr: 'Afficher uniquement le tchat.', en: 'Show chat only.' })) + '</li>' +
          '</ul>',
        },
        {
          sel: '[data-tour="launch"]',
          title: pick({ fr: 'Lancer une partie', en: 'Start a game' }),
          html: '<p>' + escHtml(pick({
            fr: 'Appuie sur ce bouton. Tu es inscrit tout de suite. Les autres ont un chrono pour rejoindre. Si tu es seul, la partie part contre l’IA.',
            en: 'Press this button. You are signed up at once. Others have a timer to join. If you are alone, the game starts against the AI.',
          })) + '</p>',
          launch: true,
        },
        {
          sel: '[data-tour="launch"]',
          title: pick({ fr: 'Comment jouer', en: 'How to play' }),
          html: '<ul class="ouno-tour__list">' +
            '<li><span class="ouno-tour__ico">1</span>' + escHtml(pick({ fr: 'À ton tour, clique une carte de ta main.', en: 'On your turn, click a card in your hand.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">2</span>' + escHtml(pick({ fr: 'Si tu ne peux pas jouer, la pioche pulse : clique-la, puis joue ou passe.', en: 'If you cannot play, the draw pile pulses: click it, then play or pass.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">3</span>' + escHtml(pick({ fr: 'Après un joker ou un +4, choisis la couleur.', en: 'After a wild or a +4, choose the color.' })) + '</li>' +
          '</ul>',
        },
        {
          sel: '[data-tour="head"]',
          title: pick({ fr: 'Les règles en bref', en: 'Rules in brief' }),
          html: '<ul class="ouno-tour__list">' +
            '<li><span class="ouno-tour__ico">=</span>' + escHtml(pick({ fr: 'Pose une carte de la même couleur ou de la même valeur.', en: 'Play a card of the same color or the same value.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">+</span>' + escHtml(pick({ fr: 'Saute, Inverse, +2, joker et +4 ont leurs effets. Un +2 se pose sur un autre +2.', en: 'Skip, Reverse, +2, wild and +4 keep their effects. A +2 can be played on another +2.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">4</span>' + escHtml(pick({ fr: 'Le +4 est interdit si tu as encore la couleur en cours. Le suivant pioche 4 et passe.', en: 'A +4 is forbidden if you still have the current color. The next player draws 4 and skips.' })) + '</li>' +
            '<li><span class="ouno-tour__ico">!</span>' + escHtml(pick({ fr: 'Quand il te reste une carte, le bot annonce UNO. Le premier sans carte gagne.', en: 'When you have one card left, the bot calls UNO. The first player with no cards wins.' })) + '</li>' +
          '</ul>',
        },
      ];
    }

    function closeUnoTour(orbit, done) {
      tourActive = false;
      tourForced = false;
      if (tourTimer) {
        clearTimeout(tourTimer);
        tourTimer = 0;
      }
      if (tourEscHandler) {
        document.removeEventListener('keydown', tourEscHandler);
        tourEscHandler = null;
      }
      window.removeEventListener('resize', layoutTourStep);
      var overlay = document.getElementById('ouno-tour');
      if (overlay) overlay.remove();
      if (done) markTourDone(orbit || pluginOrbit);
    }

    function layoutTourStep() {
      var overlay = document.getElementById('ouno-tour');
      if (!overlay) return;
      var steps = tourSteps();
      var step = steps[tourIndex];
      if (!step) return;
      var root = document.getElementById('ouno-dom-panel');
      var host = overlay.parentElement || root;
      if (!host) return;
      var el = root && root.querySelector(step.sel);
      var spot = overlay.querySelector('.ouno-tour__spot');
      var card = overlay.querySelector('.ouno-tour__card');
      if (!spot || !card) return;
      overlay.classList.toggle('ouno-tour--launch', !!step.launch);
      overlay.classList.toggle('ouno-tour--pass', !!step.launch);
      var pad = step.launch ? 8 : 6;
      var hr = host.getBoundingClientRect();
      var r;
      if (el) {
        r = el.getBoundingClientRect();
      } else {
        r = { top: hr.top + 36, left: hr.left + 12, width: Math.min(280, hr.width - 24), height: 40, bottom: hr.top + 76 };
      }
      spot.style.top = Math.max(0, r.top - hr.top - pad) + 'px';
      spot.style.left = Math.max(0, r.left - hr.left - pad) + 'px';
      spot.style.width = Math.max(24, r.width + pad * 2) + 'px';
      spot.style.height = Math.max(24, r.height + pad * 2) + 'px';
      var cardW = Math.min(360, Math.max(200, hr.width - 24));
      var left = Math.min(Math.max(12, r.left - hr.left), hr.width - cardW - 12);
      var top = (r.bottom - hr.top) + 14;
      card.style.width = cardW + 'px';
      card.style.left = Math.max(8, left) + 'px';
      card.style.top = '0px';
      var ch = card.offsetHeight || 180;
      if (top + ch > hr.height - 12) top = Math.max(12, r.top - hr.top - 12 - ch);
      if (top < 8) top = 8;
      card.style.top = top + 'px';
    }

    function renderTourCard() {
      var overlay = document.getElementById('ouno-tour');
      if (!overlay) return;
      var steps = tourSteps();
      var step = steps[tourIndex];
      if (!step) return;
      var last = tourIndex >= steps.length - 1;
      var card = overlay.querySelector('.ouno-tour__card');
      if (!card) return;
      card.innerHTML =
        '<p class="ouno-tour__n">' + escHtml(pick({ fr: 'Didacticiel', en: 'Tutorial' })) + ' · ' +
          (tourIndex + 1) + ' / ' + steps.length + '</p>' +
        '<h3>' + escHtml(step.title) + '</h3>' +
        step.html +
        '<div class="ouno-tour__nav">' +
          '<button type="button" class="ouno-tour__skip" data-act="tour-skip">' +
            escHtml(last
              ? pick({ fr: 'Fermer', en: 'Close' })
              : pick({ fr: 'Passer', en: 'Skip' })) +
          '</button>' +
          '<button type="button" class="ouno-tour__next" data-act="' + (last ? 'tour-done' : 'tour-next') + '">' +
            escHtml(last
              ? pick({ fr: 'C’est compris !', en: 'Got it!' })
              : pick({ fr: 'Suivant', en: 'Next' })) +
          '</button>' +
        '</div>';
      requestAnimationFrame(layoutTourStep);
    }

    function startUnoTour(orbit, root, forced) {
      if (tourActive) {
        var live = document.getElementById('ouno-tour');
        if (live && root && live.parentNode !== root) root.appendChild(live);
        layoutTourStep();
        return;
      }
      var panel = root || document.getElementById('ouno-dom-panel');
      if (!panel || !panel.querySelector('[data-tour="launch"]')) return;
      if (getViewMode(orbit) === VIEW_CHAT) {
        tourForced = !!forced;
        setViewMode(orbit, VIEW_FULL);
        return;
      }
      tourForced = !!forced;
      tourActive = true;
      tourIndex = 0;
      modalKind = '';
      headMenuOpen = false;
      var old = document.getElementById('ouno-tour');
      if (old) old.remove();
      var overlay = document.createElement('div');
      overlay.id = 'ouno-tour';
      overlay.className = 'ouno-tour';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', pick({ fr: 'Didacticiel Uno', en: 'Uno tutorial' }));
      overlay.innerHTML = '<div class="ouno-tour__spot"></div><div class="ouno-tour__card"></div>';
      overlay.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
        var act = btn && btn.getAttribute('data-act');
        if (!act || act.indexOf('tour-') !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (act === 'tour-skip' || act === 'tour-done') {
          closeUnoTour(orbit, true);
          emit();
          return;
        }
        if (act === 'tour-next') {
          tourIndex += 1;
          if (tourIndex >= tourSteps().length) {
            closeUnoTour(orbit, true);
            emit();
          } else renderTourCard();
        }
      });
      tourEscHandler = function (ev) {
        if (ev.key !== 'Escape') return;
        closeUnoTour(orbit, true);
        emit();
      };
      document.addEventListener('keydown', tourEscHandler);
      window.addEventListener('resize', layoutTourStep);
      panel.appendChild(overlay);
      renderTourCard();
    }

    function scheduleUnoTour(orbit, root) {
      if (tourActive) {
        var live = document.getElementById('ouno-tour');
        if (live && root && live.parentNode !== root) root.appendChild(live);
        requestAnimationFrame(layoutTourStep);
        return;
      }
      if (!root || !root.querySelector || !root.querySelector('[data-tour="launch"]')) return;
      if (modalKind) return;
      if (getViewMode(orbit) === VIEW_CHAT) return;
      if (!tourForced && tourDone(orbit)) return;
      if (tourTimer) clearTimeout(tourTimer);
      tourTimer = setTimeout(function () {
        tourTimer = 0;
        startUnoTour(orbit, root, tourForced);
      }, 500);
    }

    var bugPending = null;
    var bugEscHandler = null;
    var bugFilehostWait = null;
    var BUG_IMAGE_MAX = 3;
    var BUG_IMAGE_BYTES = 16 * 1024 * 1024;

    function isOrbitAccount(orbit) {
      try {
        if (orbit && orbit.state && typeof orbit.state.account === 'function') {
          var a = String(orbit.state.account() || '').trim();
          if (a && a !== '0' && a !== '*') return true;
        }
        if (orbit && orbit.state && typeof orbit.state.get === 'function') {
          var st = orbit.state.get();
          var b = String((st && st.account) || '').trim();
          if (b && b !== '0' && b !== '*') return true;
        }
      } catch (eAcc) { /* ignore */ }
      return false;
    }

    function guessImageType(file) {
      var t = String((file && file.type) || '').toLowerCase();
      if (t.indexOf('image/') === 0) return t;
      var n = String((file && file.name) || '').toLowerCase();
      if (/\.png$/i.test(n)) return 'image/png';
      if (/\.gif$/i.test(n)) return 'image/gif';
      if (/\.webp$/i.test(n)) return 'image/webp';
      if (/\.(jpe?g|jfif)$/i.test(n)) return 'image/jpeg';
      if (/\.(heic|heif)$/i.test(n)) return 'image/heic';
      return '';
    }

    function isLikelyImageFile(file) {
      return !!guessImageType(file) || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(String((file && file.name) || ''));
    }

    function makeNamedFile(bits, name, type) {
      type = type || 'image/jpeg';
      name = name || 'image.jpg';
      try {
        return new File(bits, name, { type: type });
      } catch (eF) {
        var blob = new Blob(bits, { type: type });
        try { blob.name = name; } catch (eN) { /* ignore */ }
        return blob;
      }
    }

    function copyPickedFile(file) {
      if (!file) return Promise.reject(new Error('no_file'));
      var type = guessImageType(file) || 'image/jpeg';
      var name = String(file.name || '').trim() || 'image.jpg';
      if (typeof file.arrayBuffer === 'function') {
        return file.arrayBuffer().then(function (buf) {
          return makeNamedFile([buf], name, type);
        });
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
          var s = Math.min(max / w, max / h);
          w = Math.round(w * s);
          h = Math.round(h * s);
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
      return Promise.reject(new Error('transcode'));
    }

    function prepareBugImage(file) {
      return copyPickedFile(file).then(function (copied) {
        var t = String(copied.type || '').toLowerCase();
        var ok = t === 'image/jpeg' || t === 'image/png' || t === 'image/gif' || t === 'image/webp';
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
        if (bugFilehostWait && bugFilehostWait.cancel) bugFilehostWait.cancel();
        var done = false;
        var unsub = null;
        var timer = setTimeout(function () { finish(new Error('timeout')); }, 10000);
        function finish(err, token) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          bugFilehostWait = null;
          if (unsub) try { unsub(); } catch (eUn) { /* ignore */ }
          if (err) reject(err);
          else resolve(token);
        }
        try {
          unsub = orbit.on('raw', function (msg) {
            var cmd = String(msg.command || '').toUpperCase();
            if (cmd !== 'NOTICE') return;
            var text = String((msg.params && msg.params[1]) || (msg.args && msg.args[1]) || msg.trailing || '');
            if (/must be logged in|Identifie-toi|not (logged|identif|authentic)/i.test(text) && /FILEHOST|file hosting|fichiers/i.test(text)) {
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
        bugFilehostWait = { cancel: function () { finish(new Error('cancelled')); } };
        try { orbit.irc.send('FILEHOST'); } catch (eSend) { finish(eSend); }
      });
    }

    function uploadBugImage(orbit, file) {
      return requestFilehostToken(orbit).then(function (token) {
        var underApp = typeof location !== 'undefined' && String(location.pathname || '').indexOf('/app') === 0;
        var path = underApp ? '/app/upload' : '/upload';
        var fname = String((file && file.name) || 'image.jpg');
        function makeFd() {
          var fd = new FormData();
          fd.append('file', file, fname);
          fd.append('ttl_hours', '24');
          return fd;
        }
        function parseRes(res) {
          if (!res.ok) {
            return res.json().then(function (j) {
              throw new Error((j && j.detail) || ('http_' + res.status));
            }, function () { throw new Error('http_' + res.status); });
          }
          return res.json();
        }
        return fetch(path + '?token=' + encodeURIComponent(token), { method: 'POST', body: makeFd() })
          .then(function (res) {
            if (res.status === 404 && path.indexOf('/app/') === 0) {
              return fetch('/upload?token=' + encodeURIComponent(token), { method: 'POST', body: makeFd() }).then(parseRes);
            }
            return parseRes(res);
          })
          .then(function (data) {
            if (!data || !data.url) throw new Error('no_url');
            return data.url;
          });
      });
    }

    function bugOverlay() {
      return document.getElementById('ouno-bug');
    }

    function setBugStatus(text, isErr) {
      var overlay = bugOverlay();
      var el = overlay && overlay.querySelector('[data-ouno-bug-status]');
      if (!el) return;
      el.hidden = !text;
      el.textContent = text || '';
      el.className = 'ouno-bug__status' + (isErr ? ' ouno-bug__status--err' : ' ouno-bug__status--ok');
    }

    function closeBugModal() {
      if (bugPending && bugPending.timer) {
        clearTimeout(bugPending.timer);
        bugPending = null;
      }
      if (bugEscHandler) {
        document.removeEventListener('keydown', bugEscHandler);
        bugEscHandler = null;
      }
      var overlay = bugOverlay();
      if (!overlay) return;
      (overlay.__ounoBugImages || []).forEach(function (item) {
        if (item && item.preview) try { URL.revokeObjectURL(item.preview); } catch (eR) { /* ignore */ }
      });
      overlay.remove();
    }

    function applyBugResult(ok, code) {
      if (!bugOverlay()) return;
      if (bugPending && bugPending.timer) {
        clearTimeout(bugPending.timer);
        bugPending.timer = 0;
      }
      bugPending = null;
      var sendBtn = bugOverlay().querySelector('[data-ouno-bug-send]');
      if (ok) {
        setBugStatus(pick({ fr: 'Merci, le bug a bien été signalé.', en: 'Thanks, the bug has been reported.' }), false);
        setTimeout(closeBugModal, 700);
        return;
      }
      if (sendBtn) sendBtn.disabled = false;
      var msg;
      if (code === 'empty') msg = pick({ fr: 'Écris un message avant d’envoyer.', en: 'Write a message before sending.' });
      else if (code === 'need_played') msg = pick({ fr: 'Il faut avoir joué au moins une partie pour signaler un bug.', en: 'You need to have played at least one game to report a bug.' });
      else if (code === 'unknown') msg = pick({ fr: 'Le bot n’a pas reconnu le signalement. Recharge le plugin Uno, puis réessaie.', en: 'The bot did not recognize the report. Reload the Uno plugin, then try again.' });
      else msg = pick({ fr: 'Envoi impossible. Réessaie dans un instant.', en: 'Could not send. Try again in a moment.' });
      setBugStatus(msg, true);
    }

    function renderBugThumbs(overlay) {
      var host = overlay && overlay.querySelector('[data-ouno-bug-thumbs]');
      if (!host) return;
      var list = overlay.__ounoBugImages || [];
      host.innerHTML = list.map(function (item, i) {
        var src = escHtml(item.preview || item.url || '');
        return '<div class="ouno-bug__thumb">' +
          (src ? '<img src="' + src + '" alt="">' : '') +
          '<button type="button" data-ouno-bug-del="' + i + '" aria-label="' + escHtml(pick({ fr: 'Retirer', en: 'Remove' })) + '">×</button></div>';
      }).join('');
      var attach = overlay.querySelector('.ouno-bug__attach');
      var fileInp = overlay.querySelector('[data-ouno-bug-file]');
      if (attach) attach.classList.toggle('ouno-bug__attach--off', list.length >= BUG_IMAGE_MAX);
      if (fileInp) fileInp.disabled = list.length >= BUG_IMAGE_MAX;
    }

    function addBugImage(orbit, overlay, file) {
      if (!file) return;
      var list = overlay.__ounoBugImages || [];
      if (list.length >= BUG_IMAGE_MAX) {
        setBugStatus(pick({ fr: 'Maximum 3 images.', en: 'Maximum 3 images.' }), true);
        return;
      }
      if (!isLikelyImageFile(file)) {
        setBugStatus(pick({ fr: 'Seules les images sont acceptées.', en: 'Only images are accepted.' }), true);
        return;
      }
      if (file.size > BUG_IMAGE_BYTES) {
        setBugStatus(pick({ fr: 'Image trop lourde (16 Mo max).', en: 'Image too large (16 MB max).' }), true);
        return;
      }
      if (!isOrbitAccount(orbit)) {
        setBugStatus(pick({ fr: 'Connecte-toi avec ton compte pour joindre une image.', en: 'Sign in with your account to attach an image.' }), true);
        return;
      }
      var item = { preview: '', url: '', uploading: true };
      try { item.preview = URL.createObjectURL(file); } catch (ePrev) { /* ignore */ }
      list.push(item);
      overlay.__ounoBugImages = list;
      renderBugThumbs(overlay);
      setBugStatus(pick({ fr: 'Envoi de l’image…', en: 'Uploading image…' }), false);
      prepareBugImage(file).then(function (ready) {
        if (ready.size > BUG_IMAGE_BYTES) throw new Error('too_large');
        return uploadBugImage(orbit, ready);
      }).then(function (url) {
        item.url = url;
        item.uploading = false;
        renderBugThumbs(overlay);
        setBugStatus('', false);
      }).catch(function (err) {
        var msg = String((err && err.message) || err || '').toLowerCase();
        var idx = list.indexOf(item);
        if (idx >= 0) list.splice(idx, 1);
        if (item.preview) try { URL.revokeObjectURL(item.preview); } catch (eR) { /* ignore */ }
        renderBugThumbs(overlay);
        if (msg === 'not_identified') setBugStatus(pick({ fr: 'Connecte-toi avec ton compte pour joindre une image.', en: 'Sign in with your account to attach an image.' }), true);
        else if (msg === 'timeout') setBugStatus(pick({ fr: 'Délai dépassé pour l’image.', en: 'Image upload timed out.' }), true);
        else if (msg.indexOf('too_large') >= 0 || msg.indexOf('413') >= 0) setBugStatus(pick({ fr: 'Image trop lourde (16 Mo max).', en: 'Image too large (16 MB max).' }), true);
        else if (msg.indexOf('invalid_type') >= 0 || msg.indexOf('415') >= 0) setBugStatus(pick({ fr: 'Format non lu. Choisis une photo JPG ou PNG, ou une capture d’écran.', en: 'Format not supported. Pick a JPG or PNG, or a screenshot.' }), true);
        else setBugStatus(pick({ fr: 'Impossible d’envoyer l’image.', en: 'Could not upload the image.' }), true);
      });
    }

    function openBugModal(orbit, buffer) {
      if (!orbit || !buffer) return;
      closeBugModal();
      var canAttach = isOrbitAccount(orbit);
      var overlay = document.createElement('div');
      overlay.id = 'ouno-bug';
      overlay.className = 'ouno-bug';
      overlay.__ounoBugImages = [];
      overlay.innerHTML =
        '<div class="ouno-bug__box" role="dialog" aria-modal="true" aria-label="' + escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '">' +
          '<div class="ouno-bug__head">' +
            '<h3>🐞 ' + escHtml(pick({ fr: 'Signaler un bug', en: 'Report a bug' })) + '</h3>' +
            '<button type="button" class="ouno-bug__x" data-ouno-bug-close aria-label="' + escHtml(pick({ fr: 'Fermer', en: 'Close' })) + '">✕</button>' +
          '</div>' +
          '<form class="ouno-bug__body" data-ouno-bug-form>' +
            '<p class="ouno-bug__hint">' + escHtml(pick({
              fr: 'Décris ce qui ne va pas (quand, où, ce que tu attendais). L’équipe le reçoit sans passer par le tchat.',
              en: 'Describe what went wrong (when, where, what you expected). The team receives it without going through chat.',
            })) + '</p>' +
            '<textarea maxlength="350" rows="5" required placeholder="' + escHtml(pick({
              fr: 'Ex. : les cartes du +2 arrivent trop tôt…',
              en: 'E.g. the +2 cards arrive too early…',
            })) + '"></textarea>' +
            (canAttach
              ? ('<label class="ouno-bug__attach">' +
                  '<input type="file" accept="image/*" data-ouno-bug-file>' +
                  '📎 ' + escHtml(pick({ fr: 'Joindre une image', en: 'Attach an image' })) +
                '</label>' +
                '<p class="ouno-bug__note">' + escHtml(pick({
                  fr: 'Jusqu’à 3 images (jpg, png, gif, webp). Sur téléphone, préfère une capture d’écran ou une photo enregistrée en JPG.',
                  en: 'Up to 3 images (jpg, png, gif, webp). On a phone, prefer a screenshot or a JPG photo.',
                })) + '</p>' +
                '<div class="ouno-bug__thumbs" data-ouno-bug-thumbs></div>')
              : ('<p class="ouno-bug__note">' + escHtml(pick({
                  fr: 'Pour joindre une capture d’écran, connecte-toi avec ton compte EntreNous.',
                  en: 'To attach a screenshot, sign in with your EntreNous account.',
                })) + '</p>')) +
            '<p class="ouno-bug__status" data-ouno-bug-status hidden></p>' +
            '<button type="submit" class="ouno-bug__send" data-ouno-bug-send>' + escHtml(pick({ fr: 'Envoyer', en: 'Send' })) + '</button>' +
          '</form>' +
        '</div>';
      overlay.addEventListener('click', function (ev) {
        if (ev.target === overlay || (ev.target.closest && ev.target.closest('[data-ouno-bug-close]'))) {
          closeBugModal();
          return;
        }
        var del = ev.target && ev.target.closest ? ev.target.closest('[data-ouno-bug-del]') : null;
        if (!del) return;
        var idx = Number(del.getAttribute('data-ouno-bug-del'));
        var list = overlay.__ounoBugImages || [];
        if (idx >= 0 && idx < list.length) {
          if (list[idx].preview) try { URL.revokeObjectURL(list[idx].preview); } catch (eRev) { /* ignore */ }
          list.splice(idx, 1);
          renderBugThumbs(overlay);
        }
      });
      var fileInp = overlay.querySelector('[data-ouno-bug-file]');
      if (fileInp) {
        fileInp.addEventListener('change', function () {
          var file = fileInp.files && fileInp.files[0];
          if (!file) return;
          copyPickedFile(file).then(function (copied) {
            try { fileInp.value = ''; } catch (eClr) { /* ignore */ }
            addBugImage(orbit, overlay, copied);
          }).catch(function () {
            try { fileInp.value = ''; } catch (eClr2) { /* ignore */ }
            setBugStatus(pick({ fr: 'Impossible de lire l’image.', en: 'Could not read the image.' }), true);
          });
        });
      }
      overlay.querySelector('[data-ouno-bug-form]').addEventListener('submit', function (ev) {
        ev.preventDefault();
        var ta = overlay.querySelector('textarea');
        var text = ta ? String(ta.value || '').trim() : '';
        if (!text) {
          setBugStatus(pick({ fr: 'Écris un message avant d’envoyer.', en: 'Write a message before sending.' }), true);
          return;
        }
        var imgs = (overlay.__ounoBugImages || []).filter(function (x) { return x && x.url && !x.uploading; });
        if ((overlay.__ounoBugImages || []).some(function (x) { return x && x.uploading; })) {
          setBugStatus(pick({ fr: 'Attends la fin de l’envoi de l’image…', en: 'Wait until the image upload finishes…' }), true);
          return;
        }
        var btn = overlay.querySelector('[data-ouno-bug-send]');
        if (btn) btn.disabled = true;
        setBugStatus(pick({ fr: 'Envoi…', en: 'Sending…' }), false);
        if (bugPending && bugPending.timer) clearTimeout(bugPending.timer);
        bugPending = {
          timer: setTimeout(function () { applyBugResult(false, 'timeout'); }, 8000),
        };
        var extra = imgs.length ? { images: imgs.map(function (x) { return x.url; }).join(',') } : null;
        sendCmd(orbit, buffer, 'bug', text.slice(0, 350), extra);
      });
      bugEscHandler = function (ev) {
        if (ev.key === 'Escape') closeBugModal();
      };
      document.addEventListener('keydown', bugEscHandler);
      document.body.appendChild(overlay);
      var taFocus = overlay.querySelector('textarea');
      if (taFocus) try { taFocus.focus(); } catch (e5) { /* ignore */ }
    }

    function renderDomPanel(orbit, root) {
      var buffer = orbit.state.active();
      var on = isUnoChannel(orbit, buffer);
      var c = cfg(orbit);
      var mode = getViewMode(orbit);
      if (!on) {
        if (tourActive) closeUnoTour(orbit, false);
        root.hidden = true;
        root.innerHTML = '';
        clearShellLayout();
        return;
      }
      var game = getChannelState(buffer);
      var presence = noteBotPresence(orbit, buffer);
      var botOffline = presence !== 'present';
      if (game.phase === 'idle' && !c.showWhenIdle && !botOffline) {
        root.hidden = true;
        clearShellLayout();
        return;
      }
      root.hidden = false;
      root.classList.toggle('ouno-panel--large', cardSize(orbit) === 'large');
      root.classList.toggle('ouno-panel--offline', botOffline);
      var left = botOffline ? 0 : remainingOf(game);
      var hand = getHand(buffer);
      var badge = botOffline
        ? (presence === 'unknown'
          ? pick({ fr: 'Connexion', en: 'Connecting' })
          : pick({ fr: 'Bot absent', en: 'Bot offline' }))
        : phaseBadge(game);
      var toast = botOffline
        ? (presence === 'unknown'
          ? pick({ fr: 'Recherche du bot Uno…', en: 'Looking for the Uno bot…' })
          : pick({ fr: 'Bot Uno déconnecté', en: 'Uno bot disconnected' }))
        : (game.toast || '');
      var liveDraw = root.querySelector('.ouno-drawfx');
      if (liveDraw) liveDraw.remove();
      var tourKeep = tourActive ? document.getElementById('ouno-tour') : null;
      if (tourKeep && tourKeep.parentNode) tourKeep.parentNode.removeChild(tourKeep);
      root.innerHTML =
        '<div class="ouno-head" data-tour="head">' +
          '<span class="ouno-head__logo">UNO</span>' +
          '<span class="ouno-head__title">UNO</span>' +
          '<span class="ouno-head__badge">' + escHtml(badge) + '</span>' +
          '<span class="ouno-toast">' + escHtml(toast) + '</span>' +
          (left ? '<span class="ouno-clock">' + (game.phase === 'play' ? turnClockText(left) : left + 's') + '</span>' : '') +
          viewBtns(mode) +
        '</div>' +
        waitBotHtml(resolveChannelName(orbit, buffer) || buffer) +
        '<div class="ouno-stage">' + (botOffline ? offlineHtml(presence) : stageHtml(orbit, game, hand)) + '</div>' +
        modalHtml(orbit);

      root.onclick = function (ev) {
        var tourBtn = ev.target.closest('[data-act^="tour-"]');
        if (tourBtn) {
          var tourAct = tourBtn.getAttribute('data-act');
          if (tourAct === 'tour-start') {
            modalKind = '';
            headMenuOpen = false;
            tourForced = true;
            if (getViewMode(orbit) === VIEW_CHAT) setViewMode(orbit, VIEW_FULL);
            else emit();
            return;
          }
          if (tourAct === 'tour-skip' || tourAct === 'tour-done') {
            closeUnoTour(orbit, true);
            emit();
            return;
          }
          if (tourAct === 'tour-next') {
            tourIndex += 1;
            if (tourIndex >= tourSteps().length) {
              closeUnoTour(orbit, true);
              emit();
            } else renderTourCard();
            return;
          }
        }
        var stop = ev.target.closest('[data-stop]');
        var closer = ev.target.closest('[data-act="modal-close"]');
        if (closer && (!stop || closer.getAttribute('data-act') === 'modal-close')) {
          if (ev.target === closer || closer.classList.contains('ouno-modal') || ev.target.closest('.ouno-modal__box .ouno-btn')) {
            modalKind = '';
            emit();
            return;
          }
        }
        if (ev.target.classList.contains('ouno-modal')) {
          modalKind = '';
          emit();
          return;
        }
        var btn = ev.target.closest('[data-act]');
        if (headMenuOpen && !ev.target.closest('.ouno-head__menu') && !(btn && btn.getAttribute('data-act') === 'head-menu')) {
          headMenuOpen = false;
          if (!btn) { emit(); return; }
        }
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'head-menu') { headMenuOpen = !headMenuOpen; emit(); return; }
        if (act === 'view-full') { headMenuOpen = false; setViewMode(orbit, VIEW_FULL); return; }
        if (act === 'view-split') { headMenuOpen = false; setViewMode(orbit, VIEW_SPLIT); return; }
        if (act === 'view-chat') { headMenuOpen = false; setViewMode(orbit, VIEW_CHAT); return; }
        if (act === 'help') { headMenuOpen = false; modalKind = 'help'; emit(); return; }
        if (act === 'bug') { headMenuOpen = false; modalKind = ''; emit(); openBugModal(orbit, buffer); return; }
        if (act === 'rules') { headMenuOpen = false; modalKind = 'rules'; emit(); return; }
        if (act === 'settings') { headMenuOpen = false; modalKind = 'settings'; emit(); return; }
        if (act === 'card-normal') { try { orbit.storage.set(STORAGE_CARD, 'normal'); } catch (e) {} emit(); return; }
        if (act === 'card-large') { try { orbit.storage.set(STORAGE_CARD, 'large'); } catch (e) {} emit(); return; }
        if (act === 'toggle-hints') {
          try { orbit.storage.set(STORAGE_HINTS, hintsOn(orbit) ? '0' : '1'); } catch (e) {}
          emit();
          return;
        }
        if (act === 'start') { sendCmd(orbit, buffer, 'uno'); return; }
        if (act === 'join') { sendCmd(orbit, buffer, 'rejoindre'); return; }
        if (act === 'ready') { sendCmd(orbit, buffer, 'pret'); return; }
        if (act === 'wait') { sendCmd(orbit, buffer, 'attendre'); return; }
        if (act === 'solo') {
          patchChannel(buffer, { toast: pick({ fr: 'Lancement contre l’IA…', en: 'Starting vs AI…' }) });
          sendCmd(orbit, buffer, 'solo');
          return;
        }
        if (act === 'go') {
          patchChannel(buffer, { toast: pick({ fr: 'Lancement de la partie…', en: 'Starting the game…' }) });
          sendCmd(orbit, buffer, 'go');
          return;
        }
        if (act === 'leave') { sendCmd(orbit, buffer, 'abandon'); return; }
        if (act === 'draw') { sendCmd(orbit, buffer, 'draw'); return; }
        if (act === 'pass') { sendCmd(orbit, buffer, 'pass'); return; }
        if (act === 'play') {
          var live = getChannelState(buffer);
          var mine = myNickKey(orbit);
          var myTurnNow = live.phase === 'play' && String(live.turn || '').toLowerCase() === mine && !live.paused && !live.pick;
          if (!myTurnNow) {
            if (live.phase === 'play' && !live.paused && String(live.turn || '').toLowerCase() !== mine) {
              var waitText = pick({
                fr: 'Ce n’est pas à ton tour de jouer.',
                en: 'It is not your turn to play.'
              });
              patchChannel(buffer, { block: waitText, toast: waitText });
            }
            return;
          }
          var card = btn.getAttribute('data-card');
          if (card) sendCmd(orbit, buffer, 'play', card);
          return;
        }
        if (act === 'color') {
          sendCmd(orbit, buffer, 'color', btn.getAttribute('data-color') || '');
        }
      };
      applyViewMode(orbit, mode);
      if (liveDraw && !botOffline) {
        root.appendChild(liveDraw);
        resumeDrawFx(liveDraw);
      }
      flushPlayFx(orbit, root);
      flushDrawFx(orbit, root);
      fitHand(root);
      var canTour = !botOffline && game.phase === 'idle' && !!root.querySelector('[data-tour="launch"]');
      if (tourKeep && tourActive && canTour) root.appendChild(tourKeep);
      if (canTour) scheduleUnoTour(orbit, root);
      else if (tourActive) closeUnoTour(orbit, true);
    }

    function mountDomPanel(orbit) {
      var on = isUnoChannel(orbit, orbit.state.active());
      var root = document.getElementById('ouno-dom-panel');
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
        root.id = 'ouno-dom-panel';
        root.className = 'ouno-panel';
        root.setAttribute('role', 'region');
        root.setAttribute('aria-label', 'Uno');
      }
      var main = document.querySelector('.main');
      var topbar = main && main.querySelector('.topbar');
      if (!main || !topbar) return;
      if (root.parentNode !== main) {
        topbar.insertAdjacentElement('afterend', root);
      }
      renderDomPanel(orbit, root);
    }

    Orbit.plugin('orbit-uno', function (orbit, log) {
      pluginOrbit = orbit;
      viewMode = getViewMode(orbit);
      injectStyles();
      console.info('[orbit-uno] loaded v' + UNO_VER);
      setTimeout(function () { chatBadgeArmed = true; }, 800);
      if (orbit.requireVisualDisplay) {
        orbit.requireVisualDisplay({
          label: 'Uno',
          inChannel: function (ch) { return isUnoChannel(orbit, ch); }
        });
      }

      function syncDom() {
        try { mountDomPanel(orbit); } catch (e) { console.error('[orbit-uno] panel', e); }
      }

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
          // Orbit met à jour la liste des membres après le raw : relire ensuite.
          syncDom();
          setTimeout(syncDom, 0);
          return;
        }
        if (cmd !== 'TAGMSG') return;
        var tags = msg.tags || {};
        if (tagVal(tags, UN) !== 'v1') return;
        var target = (msg.params && msg.params[0]) || '';
        if (!isChannelName(target)) {
          handlePrivateHand(tags);
          log('orbit-uno', tagVal(tags, EV), 'private');
          return;
        }
        if (!isUnoChannel(orbit, target)) return;
        handleUnoEvent(target, tags);
        log('orbit-uno', tagVal(tags, EV), target);
      });

      orbit.on('buffer.active', function () {
        var buf = orbit.state.active();
        if (isUnoChannel(orbit, buf)) requestSync(orbit, buf);
        syncDom();
      });
      orbit.on('connected', syncDom);
      orbit.on('status', syncDom);
      setInterval(function () {
        var buf = orbit.state.active();
        if (!buf || !isUnoChannel(orbit, buf)) return;
        var key = normChan(resolveChannelName(orbit, buf) || buf);
        var presence = unoBotPresence(orbit, buf);
        if (botPresenceAt[key] !== presence) {
          syncDom();
          return;
        }
        var root = document.getElementById('ouno-dom-panel');
        if (!root || root.hidden) return;
        if (presence !== 'present') return;
        var game = getChannelState(buf);
        var left = remainingOf(game);
        if ((game.phase === 'join' || game.phase === 'cycle') && left && !root.querySelector('.ouno-count')) {
          syncDom();
          return;
        }
        if (game.phase === 'play' && !game.paused && left && !root.querySelector('.ouno-turnclock')) {
          syncDom();
          return;
        }
        paintCountdown(root, left);
        if ((game.phase === 'join' || game.phase === 'cycle') && !left) {
          requestSync(orbit, buf);
        } else if (game.phase === 'play' && game.deadline && !left && Date.now() - game.deadline < 1500) {
          requestSync(orbit, buf);
        }
      }, 250);

      orbit.addCommand('uno', {
        help: pick({ fr: 'Lancer une partie de UNO', en: 'Start a UNO game' }),
        run: function () {
          var buf = orbit.state.active();
          if (!buf || !isUnoChannel(orbit, buf)) {
            orbit.notify('Uno', pick({ fr: 'Ouvrez #Uno.chat d\'abord.', en: 'Open #Uno.chat first.' }));
            return;
          }
          if (!unoBotReady(orbit, buf)) {
            var waiting = unoBotPresence(orbit, buf) === 'unknown';
            orbit.notify('Uno', waiting
              ? pick({ fr: 'Connexion au jeu…', en: 'Connecting to the game…' })
              : pick({
                fr: 'Le jeu n\'est pas disponible actuellement (bot absent).',
                en: 'The game is not available right now (bot offline).'
              }));
            return;
          }
          sendCmd(orbit, buf, 'uno');
        }
      });

      log('orbit-uno ready');
    });
  }

  boot(0);
})();
