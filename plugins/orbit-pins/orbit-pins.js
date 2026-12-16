/*
 * orbit-pins — sujets épinglés d’un salon (ChanServ cs_pins).
 *
 * Les sujets publiés arrivent en message-tags, comme le Petit Bac :
 *   +entrenous.chat/pins=v1  +ev=on|off|sync|set|del
 *   +slot +text +nick +account +ts
 * TAGMSG au join (sync / off), NOTICE taguée dans le salon ensuite.
 * Les propositions restent privées : réponses ChanServ, pas de tag salon.
 *
 *   @  PRIVMSG ChanServ :PINS #salon ON|OFF|SET|DEL|ACCEPT|REJECT|PENDING
 *   +  PRIVMSG ChanServ :PINS #salon PROPOSE
 *   (jamais une commande IRC brute — le serveur répondrait 421)
 *   tout le salon lit les sujets publiés
 *
 * La croix masque le panneau sur ce navigateur. L’épingle en haut à gauche
 * le rouvre. Un seul sujet est déplié à la fois.
 *
 * config.json (optionnel, mêmes défauts que le module) :
 *   "pins": { "command": "PINS", "maxPins": 5, "maxText": 200 }
 */
(function () {
  'use strict';
  if (typeof Orbit === 'undefined' || !Orbit.plugin) return;

  Orbit.plugin('orbit-pins', function (orbit) {
    var React = orbit.React;
    var html = orbit.html;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useSyncExternalStore = React.useSyncExternalStore;
    var pick = orbit.i18n.pick.bind(orbit.i18n);

    var cfg = (orbit.config() && orbit.config().pins) || {};
    var CMD = String(cfg.command || 'PINS').replace(/\s+/g, '').toUpperCase() || 'PINS';
    var MAX = clamp(Number(cfg.maxPins) || 5, 1, 20);
    var MAXTEXT = clamp(Number(cfg.maxText) || 200, 1, 4096);
    var PIN = '+entrenous.chat/pins';

    var rev = 0;
    var listeners = new Set();
    var joinChan = '';
    var queryChan = '';
    var published = Object.create(null);
    var pins = Object.create(null);
    var reserve = Object.create(null);
    var pending = Object.create(null);
    var waiting = Object.create(null);
    var note = Object.create(null);
    var noteOk = Object.create(null);
    var forced = Object.create(null);
    var dismissed = orbit.storage.get('dismissed', {}) || {};
    var hostEl = null;

    function clamp(n, a, b) {
      if (!isFinite(n)) return a;
      return Math.max(a, Math.min(b, Math.round(n)));
    }

    function bump() {
      rev += 1;
      listeners.forEach(function (fn) { fn(); });
    }

    function subscribe(fn) {
      listeners.add(fn);
      return function () { listeners.delete(fn); };
    }

    function getRev() { return rev; }

    function showNote(key, text, ok) {
      note[key] = text;
      if (ok) noteOk[key] = true;
      else delete noteOk[key];
    }

    function norm(name) {
      return String(name || '').trim().toLowerCase();
    }

    function maxPins() {
      try {
        var raw = orbit.server.isupport()['entrenous.chat/PINS'];
        var n = Number(raw);
        if (n >= 1 && n <= 20) return Math.round(n);
      } catch (e) { /* isupport pas encore là */ }
      return MAX;
    }

    function utf8len(text) {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
      return text.length;
    }

    function activeChannel() {
      var st = orbit.state.get();
      if (!st || !st.buffers) return '';
      var buf = st.buffers[st.active];
      if (!buf || !buf.isChannel) return '';
      return buf.name || st.active || '';
    }

    function memberOf(chan) {
      var st = orbit.state.get();
      var buf = st && st.buffers && st.buffers[norm(chan)];
      if (!buf || !buf.members) return null;
      var nick = orbit.state.nick() || '';
      var direct = buf.members[nick];
      if (direct) return direct;
      var want = nick.toLowerCase();
      var found = null;
      Object.keys(buf.members).some(function (key) {
        if (key.toLowerCase() !== want) return false;
        found = buf.members[key];
        return true;
      });
      return found;
    }

    function myPrefixes(chan) {
      var member = memberOf(chan);
      if (!member) return '';
      return String(member.prefixes || member.prefix || '');
    }

    /** '~&@%+' — un symbole plus à gauche est un rang plus haut. */
    function rankAtLeast(prefixes, min) {
      var order = '~&@%+';
      var need = order.indexOf(min);
      if (need < 0) return false;
      for (var i = 0; i < prefixes.length; i++) {
        var at = order.indexOf(prefixes[i]);
        if (at !== -1 && at <= need) return true;
      }
      return false;
    }

    function isManager(chan) { return rankAtLeast(myPrefixes(chan), '@'); }
    function canPropose(chan) { return rankAtLeast(myPrefixes(chan), '+'); }

    function pinMap(chan) {
      var key = norm(chan);
      if (!pins[key]) pins[key] = {};
      return pins[key];
    }

    function publishedList(chan) {
      if (!published[norm(chan)]) return [];
      var map = pins[norm(chan)] || {};
      return Object.keys(map).map(function (slot) {
        return { slot: slot, text: map[slot].text, nick: map[slot].nick || '' };
      }).sort(function (a, b) { return Number(a.slot) - Number(b.slot); });
    }

    function reserveList(chan) {
      var map = reserve[norm(chan)] || {};
      return Object.keys(map).map(function (slot) {
        return { slot: slot, text: map[slot].text, nick: map[slot].nick || '' };
      }).sort(function (a, b) { return Number(a.slot) - Number(b.slot); });
    }

    function pendingList(chan) {
      return pending[norm(chan)] || [];
    }

    function tagVal(tags, name) {
      if (!tags) return '';
      if (Object.prototype.hasOwnProperty.call(tags, name)) return String(tags[name] == null ? '' : tags[name]);
      var alt = name.charAt(0) === '+' ? name.slice(1) : '+' + name;
      if (Object.prototype.hasOwnProperty.call(tags, alt)) return String(tags[alt] == null ? '' : tags[alt]);
      return '';
    }

    function isChannelName(name) {
      var c = String(name || '').charAt(0);
      return c === '#' || c === '&';
    }

    function pinChannel(msg) {
      var target = (msg.params && msg.params[0]) || '';
      if (isChannelName(target)) return target;
      if (isChannelName(joinChan)) return joinChan;
      var active = activeChannel();
      return isChannelName(active) ? active : '';
    }

    function applyPinTags(chan, tags) {
      var ev = tagVal(tags, '+ev');
      var key = norm(chan);
      if (!key) return;
      if (ev === 'off') {
        published[key] = false;
        pins[key] = {};
        bump();
        return;
      }
      if (ev === 'on' || ev === 'sync') {
        published[key] = true;
        pins[key] = {};
        bump();
        return;
      }
      if (ev === 'set') {
        var slot = tagVal(tags, '+slot');
        var text = tagVal(tags, '+text');
        if (!slot || !text) return;
        published[key] = true;
        pinMap(chan)[String(slot)] = { text: text, nick: tagVal(tags, '+nick') };
        bump();
        return;
      }
      if (ev === 'del') {
        var gone = tagVal(tags, '+slot');
        if (gone && pins[key]) delete pins[key][String(gone)];
        bump();
      }
    }

    function sendPins(chan, rest) {
      if (!chan) return;
      queryChan = chan;
      // cs_pins is a ChanServ command, not an ircd verb (raw PINS → 421 + beep).
      orbit.irc.msg('ChanServ', CMD + ' ' + chan + ' ' + rest);
    }

    function sendText(chan, verb, text) {
      var clean = String(text || '').replace(/[\r\n\t]+/g, ' ').replace(/ +/g, ' ').trim();
      orbit.irc.msg('ChanServ', CMD + ' ' + chan + ' ' + verb + ' :' + clean);
    }

    var refreshTimer = 0;
    var refreshWant = '';
    function refreshOps(chan) {
      if (!chan) return;
      refreshWant = chan;
      if (refreshTimer) return;
      // One burst per channel switch / panel open (STATUS + LIST + PENDING).
      refreshTimer = setTimeout(function () {
        refreshTimer = 0;
        var target = refreshWant;
        if (!target) return;
        sendPins(target, 'STATUS');
        sendPins(target, 'LIST');
        if (isManager(target)) sendPins(target, 'PENDING');
      }, 120);
    }

    function rememberPin(chan, slot, text, nick) {
      var map = reserve[norm(chan)] || (reserve[norm(chan)] = {});
      map[String(slot)] = { text: text, nick: nick || '' };
      var live = pinMap(chan);
      if (live[String(slot)]) live[String(slot)].nick = nick || live[String(slot)].nick || '';
    }

    function forgetPin(chan, slot) {
      var map = reserve[norm(chan)];
      if (map) delete map[String(slot)];
    }

    function upsertPending(chan, id, nick, text) {
      var list = pending[norm(chan)] || (pending[norm(chan)] = []);
      var found = false;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) !== String(id)) continue;
        list[i] = { id: String(id), nick: nick, text: text };
        found = true;
        break;
      }
      if (!found) list.push({ id: String(id), nick: nick, text: text });
    }

    function dropPending(chan, id) {
      var key = norm(chan);
      pending[key] = (pending[key] || []).filter(function (item) {
        return String(item.id) !== String(id);
      });
    }

    function channelIn(text) {
      var match = String(text || '').match(/(#[^\s,]+)/);
      return match ? match[1] : '';
    }

    function statusChannel(target) {
      var raw = String(target || '');
      var at = raw.indexOf('#');
      if (at < 0) at = raw.indexOf('&');
      return at < 0 ? '' : raw.slice(at);
    }

    function plain(text) {
      return String(text || '')
        .replace(/[\u0002\u001f\u001d\u001e\u0011\u0016]/g, '')
        .replace(/\u0003\d{0,2}(,\d{1,2})?/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function replyChannel(body) {
      return channelIn(body) || queryChan || activeChannel();
    }

    function onServiceReply(text) {
      var body = plain(text);
      if (!body) return;
      var chan = replyChannel(body);
      var key = norm(chan);

      var managers = body.match(/^(.+) proposes pinned topic (\d+): (.*)$/i);
      if (managers && chan) {
        upsertPending(chan, managers[2], managers[1], managers[3]);
        bump();
        return;
      }
      var proposed = body.match(/^(\S+) propose #(\d+) : (.*)$/);
      if (proposed && chan) {
        upsertPending(chan, proposed[2], proposed[1], proposed[3]);
        bump();
        return;
      }

      var pendingRow = body.match(/^Proposal (\d+) by (\S+): (.*)$/i);
      if (pendingRow && chan) {
        upsertPending(chan, pendingRow[1], pendingRow[2], pendingRow[3]);
        bump();
        return;
      }
      var prop = body.match(/^Proposition (\d+) par (\S+) : (.*)$/);
      if (prop && chan) {
        upsertPending(chan, prop[1], prop[2], prop[3]);
        bump();
        return;
      }

      var none = body.match(/^There are no proposals waiting on (\S+)/i);
      if (none) {
        pending[norm(none[1])] = [];
        bump();
        return;
      }
      if (/^Aucune proposition/.test(body) && key) {
        pending[key] = [];
        bump();
        return;
      }

      var sent = body.match(/^Proposal (\d+) was sent to the operators of (\S+)/i);
      if (sent) {
        showNote(norm(sent[2]), pick({
          fr: 'Sujet proposé aux opérateurs de ' + sent[2] + '. Il est en attente de validation.',
          en: 'Topic proposed to the operators of ' + sent[2] + '. It is waiting for approval.',
        }), true);
        bump();
        return;
      }
      var sentFr = body.match(/^Proposition (\d+) envoyée aux opérateurs de (\S+)/);
      if (sentFr) {
        showNote(norm(sentFr[2]), pick({
          fr: 'Sujet proposé aux opérateurs de ' + sentFr[2] + '. Il est en attente de validation.',
          en: 'Topic proposed to the operators of ' + sentFr[2] + '. It is waiting for approval.',
        }), true);
        bump();
        return;
      }

      var dropped = body.match(/^Proposal (\d+) was rejected on (\S+)/i);
      if (dropped) {
        dropPending(dropped[2], dropped[1]);
        showNote(norm(dropped[2]), body);
        bump();
        return;
      }
      var droppedFr = body.match(/^Proposition (\d+) refusée/);
      if (droppedFr && chan) {
        dropPending(chan, droppedFr[1]);
        showNote(key, body);
        bump();
        return;
      }

      var accepted = body.match(/^Proposal (\d+) is now pinned topic (\d+) on (\S+)/i);
      if (accepted) {
        dropPending(accepted[3], accepted[1]);
        showNote(norm(accepted[3]), body);
        bump();
        return;
      }
      var acceptedFr = body.match(/^Proposition (\d+) acceptée comme sujet (\d+)/);
      if (acceptedFr && chan) {
        dropPending(chan, acceptedFr[1]);
        showNote(key, body);
        bump();
        return;
      }

      var listed = body.match(/^(\d+): (.*) \(by (\S+)\)$/i);
      if (listed && chan) {
        rememberPin(chan, listed[1], listed[2], listed[3]);
        var live = pinMap(chan);
        if (published[key]) {
          if (!live[listed[1]]) live[listed[1]] = { text: listed[2], nick: listed[3] };
          else if (!live[listed[1]].nick) live[listed[1]].nick = listed[3];
        }
        bump();
        return;
      }
      var row = body.match(/^(\d+) : (.*) \(par (\S+)\)$/);
      if (row && chan) {
        rememberPin(chan, row[1], row[2], row[3]);
        bump();
        return;
      }

      var status = body.match(/^(\S+): pinned topics are (shown|hidden)/i);
      if (status) {
        var shown = status[2].toLowerCase() === 'shown';
        published[norm(status[1])] = shown;
        if (!shown) pins[norm(status[1])] = {};
        bump();
        return;
      }
      var toggled = body.match(/^Pinned topics are now (shown|hidden) on (\S+)/i);
      if (toggled) {
        var on = toggled[1].toLowerCase() === 'shown';
        published[norm(toggled[2])] = on;
        if (!on) pins[norm(toggled[2])] = {};
        bump();
        return;
      }

      if (/empty|too long|already a pinned|no proposal|all pinned topic slots|wait a moment|daily proposal|need the |slot must|text is empty|trop long|déjà|introuvable|Attends|Limite|emplacements/i.test(body) && key) {
        showNote(key, body);
        bump();
      }
    }

    function onRaw(msg) {
      if (!msg) return;
      var cmd = String(msg.command || '').toUpperCase();
      if (cmd === 'TAGMSG' || cmd === 'NOTICE' || cmd === 'PRIVMSG') {
        if (tagVal(msg.tags, PIN) === 'v1') {
          var chan = pinChannel(msg);
          if (chan) applyPinTags(chan, msg.tags || {});
          return;
        }
      }
      if (cmd === 'NOTICE' || cmd === 'PRIVMSG') {
        if (/^chanserv$/i.test(String(msg.nick || ''))) {
          var text = (msg.params && msg.params[msg.params.length - 1]) || '';
          onServiceReply(text);
        }
        return;
      }
      if (cmd === 'JOIN') {
        var me = String(orbit.state.nick() || '').toLowerCase();
        var who = String(msg.nick || '').toLowerCase();
        var joined = (msg.params && msg.params[0]) || '';
        if (me && who === me && isChannelName(joined)) joinChan = joined;
        bump();
        return;
      }
      if (cmd === 'PART' || cmd === 'QUIT' || cmd === 'NICK' || cmd === 'MODE' || cmd === '353' || cmd === '366') {
        bump();
      }
    }

    function wantsCard(chan) {
      var key = norm(chan);
      if (!published[key]) return false;
      if (dismissed[key]) return false;
      if (forced[key]) return true;
      return publishedList(chan).length > 0;
    }

    function wantsLauncher(chan) {
      if (!published[norm(chan)]) return false;
      if (wantsCard(chan)) return false;
      if (publishedList(chan).length > 0) return true;
      if (isManager(chan)) return true;
      return canPropose(chan);
    }

    function dismiss(chan) {
      var key = norm(chan);
      dismissed[key] = true;
      forced[key] = false;
      orbit.storage.set('dismissed', dismissed);
      bump();
    }

    function reopen(chan) {
      var key = norm(chan);
      delete dismissed[key];
      forced[key] = true;
      orbit.storage.set('dismissed', dismissed);
      refreshOps(chan);
      bump();
    }

    function ensureHost() {
      var main = document.querySelector('main.main');
      if (!main) return null;
      if (!hostEl || !hostEl.isConnected) {
        hostEl = document.createElement('div');
        hostEl.id = 'orbit-pins-host';
      }
      var hero = main.querySelector('.chan-hero');
      var messages = main.querySelector('.messages');
      var anchor = hero && hero.parentNode === main ? hero : null;
      if (anchor) anchor.insertAdjacentElement('afterend', hostEl);
      else if (messages && messages.parentNode === main) main.insertBefore(hostEl, messages);
      else main.appendChild(hostEl);
      return hostEl;
    }

    function newsBoxes() {
      var found = [];
      [
        'main.main > .orx .orx__chip',
        'main.main > .orx .orx__bubble',
        'main.main > .orx .orx__arch',
        '#orx-stack-layer',
        '#orx-arch-layer',
      ].forEach(function (sel) {
        document.querySelectorAll(sel).forEach(function (el) {
          if (!el || el.hidden) return;
          if (!el.getClientRects().length) return;
          var rect = el.getBoundingClientRect();
          if (rect.width < 8 || rect.height < 8) return;
          found.push(rect);
        });
      });
      return found;
    }

    function placeBesideNews() {
      var root = hostEl && hostEl.querySelector('.opins');
      var card = hostEl && hostEl.querySelector('.opins__card');
      if (!card || !root || root.classList.contains('opins--solo')) {
        if (card) card.style.maxWidth = '';
        if (root) root.style.paddingRight = '';
        return;
      }
      root.style.paddingRight = '';
      var hostBox = hostEl.getBoundingClientRect();
      var left = Infinity;
      newsBoxes().forEach(function (rect) {
        var beside = rect.bottom > hostBox.top - 4 && rect.top < hostBox.bottom + 4;
        if (!beside) return;
        if (rect.left < left) left = rect.left;
      });
      if (!isFinite(left)) {
        card.style.maxWidth = '';
        return;
      }
      var room = Math.floor(left - hostBox.left - 12 - 58);
      if (room < 160) room = 160;
      var next = room + 'px';
      if (card.style.maxWidth === next) return;
      card.style.maxWidth = next;
    }

    function scheduleBeside() {
      placeBesideNews();
      if (scheduleBeside.frame) return;
      scheduleBeside.frame = requestAnimationFrame(function () {
        scheduleBeside.frame = 0;
        placeBesideNews();
      });
    }

    var newsWatch = false;
    function watchNewsBox(el) {
      if (!el || el.__pinsWatch) return;
      el.__pinsWatch = true;
      new MutationObserver(scheduleBeside).observe(el, {
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
        childList: true,
        subtree: true,
      });
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(scheduleBeside).observe(el);
      }
    }

    function watchNews() {
      if (newsWatch) return;
      newsWatch = true;
      window.addEventListener('resize', scheduleBeside);
      window.addEventListener('pointerup', scheduleBeside);
      function attach() {
        watchNewsBox(document.querySelector('main.main > .orx'));
        watchNewsBox(document.getElementById('orx-stack-layer'));
        watchNewsBox(document.getElementById('orx-arch-layer'));
      }
      attach();
      if (typeof MutationObserver === 'undefined') return;
      new MutationObserver(function () {
        attach();
        scheduleBeside();
      }).observe(document.body, { childList: true });
    }

    function injectCss() {
      if (document.getElementById('orbit-pins-css')) return;
      var style = document.createElement('style');
      style.id = 'orbit-pins-css';
      style.textContent = [
        '#orbit-pins-host{flex:0 0 auto;min-width:0;container-type:inline-size}',
        /* Pin alone: float over the transcript. Messages keep their full width
           and scroll underneath, instead of being shortened or pushed down. */
        '#orbit-pins-host:has(.opins--solo){position:relative;z-index:5;height:0;min-height:0;margin:0;padding:0;overflow:visible;pointer-events:none}',
        '.opins{position:relative;margin-top:0;padding:0 12px 8px;width:max-content;max-width:100%;--opins:#e4572e}',
        '.opins--solo{margin:0;padding:0;width:0;max-width:none;pointer-events:none}',
        '.opins__launch{position:absolute;top:10px;left:12px;z-index:2;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;margin:0;border:1px solid var(--opins);border-radius:12px;background:color-mix(in srgb,var(--opins) 10%,var(--bg));color:var(--opins);cursor:pointer;pointer-events:auto;box-shadow:0 6px 16px -8px rgba(20,30,45,.35)}',
        '.opins__launch:hover{background:color-mix(in srgb,var(--opins) 18%,var(--bg))}',
        '.opins__n{position:absolute;top:-5px;right:-5px;min-width:16px;height:16px;padding:0 4px;border-radius:99px;background:var(--opins);color:#fff;font-size:.62rem;font-weight:750;line-height:16px;text-align:center;box-shadow:0 0 0 2px var(--bg)}',
        '.opins__mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;border-radius:7px;color:var(--opins);background:color-mix(in srgb,var(--opins) 14%,transparent)}',
        '.opins__dot{position:absolute;top:5px;right:5px;width:8px;height:8px;border-radius:99px;background:#fff;box-shadow:0 0 0 1.5px var(--opins)}',
        '.opins__card{margin:10px 0 0 46px;width:max-content;max-width:calc(100% - 58px);border:1px solid var(--opins);border-radius:16px;background:linear-gradient(180deg,color-mix(in srgb,var(--opins) 8%,var(--bg)),color-mix(in srgb,var(--bg) 96%,transparent));box-shadow:0 10px 24px -16px color-mix(in srgb,var(--opins) 80%,#000);overflow:hidden}',
        '.opins__head{display:flex;align-items:center;gap:8px;padding:10px 8px 8px 10px;flex-wrap:nowrap}',
        '.opins__title{font-weight:700;font-size:.8rem;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.opins__tools{display:flex;align-items:center;gap:2px;flex:none}',
        '.opins__menu{display:none}',
        '.opins__count{display:inline-grid;place-items:center;min-width:1.15rem;height:1.15rem;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--opins) 16%,transparent);color:var(--opins);font-size:.7rem;font-weight:750}',
        '.opins__spacer{flex:1}',
        '.opins__tool,.opins__x,.opins__quiet,.opins__mini{position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--ink-2,var(--muted));cursor:pointer}',
        '.opins__tool.opins__more{display:none}',
        '.opins__tool.is-on,.opins__quiet:not(.is-off){color:var(--opins);background:color-mix(in srgb,var(--opins) 14%,transparent)}',
        '.opins__tool:hover,.opins__x:hover,.opins__quiet:hover,.opins__mini:hover{background:color-mix(in srgb,var(--opins) 12%,transparent);color:var(--ink)}',
        '.opins__mini.is-danger{color:var(--danger,#dc2626)}',
        '.opins__mini.is-danger:hover{color:var(--danger,#dc2626);background:color-mix(in srgb,var(--danger,#dc2626) 12%,transparent)}',
        '.opins__mini.is-ok{color:#1a7f4b}',
        '.opins__mini.is-ok:hover{color:#1a7f4b;background:color-mix(in srgb,#1a7f4b 12%,transparent)}',
        '.opins__badge{position:absolute;top:1px;right:1px;min-width:14px;height:14px;padding:0 3px;border-radius:99px;background:var(--opins);color:#fff;font-size:.6rem;font-weight:750;line-height:14px;text-align:center}',
        '.opins__send{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border:0;border-radius:50%;background:var(--opins);color:#fff;cursor:pointer;flex:none}',
        '.opins__send:disabled{opacity:.4;cursor:default}',
        '.opins__note{margin:0;padding:0 12px 8px;color:var(--muted);font-size:.8rem}',
        '.opins__note--ok{color:var(--opins);font-weight:650}',
        '.opins__list{display:flex;flex-direction:column;gap:6px;padding:0 10px 10px}',
        '.opins__item{border-radius:12px;background:color-mix(in srgb,var(--bg) 86%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--opins) 18%,var(--border))}',
        '.opins__sizer{height:0;overflow:hidden;visibility:hidden;pointer-events:none;width:max-content}',
        '.opins__sizer .opins__line{width:max-content}',
        '.opins__line{display:flex;align-items:center;gap:2px;max-width:100%}',
        '.opins__sum{flex:1;min-width:0;display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border:0;background:transparent;color:var(--ink);font:inherit;text-align:left}',
        '.opins__slot{display:inline-grid;place-items:center;min-width:1.35rem;height:1.35rem;padding:0 5px;border-radius:999px;background:color-mix(in srgb,var(--opins) 16%,transparent);color:var(--opins);font-weight:750;font-size:.72rem;flex:none}',
        '.opins__clip{flex:1;min-width:0;overflow:hidden;white-space:normal;line-height:1.35}',
        '.opins__sizer .opins__clip{white-space:nowrap;overflow:visible;flex:none}',
        '.opins__rowacts{display:flex;flex:none;padding-right:4px}',
        '.opins__by{flex:none;max-width:34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:.78rem;padding-top:.15rem}',
        '.opins__body,.opins__by--fold,.opins__phoneacts{display:none}',
        '.opins__menu button{display:flex;width:100%;align-items:center;gap:8px;border:0;background:transparent;color:var(--ink);font:inherit;font-size:.84rem;font-weight:650;text-align:left;padding:8px 10px;border-radius:8px;cursor:pointer}',
        '.opins__menu button:hover{background:color-mix(in srgb,var(--opins) 12%,transparent)}',
        '@container (max-width: 540px){',
        '.opins__tools,.opins__quiet,.opins__rowacts,.opins__by{display:none}',
        '.opins__tool.opins__more{display:inline-flex}',
        '.opins__menu{display:flex;flex-direction:column;gap:2px;margin:0 10px 8px;padding:4px;border-radius:12px;background:color-mix(in srgb,var(--bg) 90%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--opins) 24%,var(--border))}',
        '.opins__body{display:flex;align-items:center;gap:8px;padding:0 8px 8px 12px}',
        '.opins__by--fold{display:block;flex:1;min-width:0;color:var(--muted);font-size:.78rem}',
        '.opins__phoneacts{display:flex;flex:none;position:relative}',
        '}',
        '.opins__empty{margin:0;padding:2px 12px 12px;color:var(--muted)}',
        '.opins__form{display:flex;flex-direction:column;gap:8px;padding:4px 12px 10px;border-top:1px solid color-mix(in srgb,var(--opins) 22%,var(--border))}',
        '.opins__composer{display:flex;align-items:flex-end;gap:6px;padding:6px 10px 8px;border-top:1px solid color-mix(in srgb,var(--opins) 22%,var(--border))}',
        '.opins__slots{display:flex;flex-wrap:wrap;gap:4px;max-width:42%;padding-bottom:3px}',
        '.opins__slotpick{display:inline-grid;place-items:center;min-width:1.45rem;height:1.45rem;padding:0 5px;border:0;border-radius:999px;background:color-mix(in srgb,var(--opins) 14%,transparent);color:var(--opins);font:inherit;font-weight:750;font-size:.72rem;cursor:pointer}',
        '.opins__slotpick.is-on{background:var(--opins);color:#fff}',
        '.opins__composer .opins__slot{margin-bottom:3px}',
        '.opins__field{flex:1;min-width:0;display:flex;align-items:flex-end;gap:2px;padding:1px 2px 1px 12px;border-radius:16px;background:color-mix(in srgb,var(--bg) 92%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--opins) 32%,var(--border))}',
        '.opins__field:focus-within{box-shadow:inset 0 0 0 1.5px var(--opins)}',
        '.opins__field textarea{flex:1;min-width:0;width:auto;margin:0;border:0;outline:none;resize:none;background:transparent;color:var(--ink);font:inherit;font-size:.86rem;line-height:1.35;padding:7px 0;field-sizing:content;max-height:4.6rem;overflow:auto}',
        '.opins__field .opins__meter{margin:0;padding:0 2px 8px;font-size:.64rem;font-variant-numeric:tabular-nums;color:var(--muted);white-space:nowrap}',
        '.opins__field .opins__meter.is-near{color:var(--opins);font-weight:700}',
        '.opins__composer .opins__send{width:28px;height:28px;margin:0 1px 2px 0}',
        '.opins__hint{margin:0;padding:8px 12px 10px;border-top:1px solid color-mix(in srgb,var(--opins) 22%,var(--border));color:var(--muted);font-size:.8rem}',
        '.opins__mini.is-on{color:var(--opins);background:color-mix(in srgb,var(--opins) 14%,transparent)}',
        '.opins__row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
        '.opins__quiet.is-off{color:var(--muted);background:transparent}',
        '.opins__prop{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border)}',
        '.opins__prop p{margin:0}',
        '.opins__who{color:var(--muted);font-size:.78rem}',
        '.opins-admin{display:flex;align-items:center;justify-content:space-between;gap:.75rem;margin-top:.75rem;padding-top:.65rem;border-top:1px solid var(--border)}',
        '.opins-admin__lab{position:relative;display:inline-flex;align-items:center;gap:.35rem;min-width:0;margin:0;font-size:.72rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}',
        '.opins-admin__info{display:inline-grid;place-items:center;width:15px;height:15px;padding:0;border:1px solid currentColor;border-radius:50%;background:transparent;color:var(--muted);font:italic 750 .68rem/1 Georgia,serif;letter-spacing:0;text-transform:none;cursor:pointer}',
        '.opins-admin__info:hover,.opins-admin__info.is-on{color:var(--ink);background:color-mix(in srgb,var(--muted) 14%,transparent)}',
        '.opins-admin__tip{position:absolute;z-index:8;left:0;top:calc(100% + 8px);width:min(280px,72vw);margin:0;padding:.5rem .65rem;border-radius:10px;background:var(--ink);color:var(--bg);font:550 .78rem/1.4 var(--font,inherit);letter-spacing:0;text-transform:none;box-shadow:0 10px 24px rgba(20,30,45,.22)}',
      ].join('');
      document.head.appendChild(style);
    }

    function pinIcon(size) {
      var px = size || 18;
      return html`<svg viewBox="0 0 24 24" width=${px} height=${px} aria-hidden="true" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4.5h6l-.8 5.2 2.3 2.3H7.5l2.3-2.3z" stroke="none"/><path d="M12 12v7.5" fill="none"/></svg>`;
    }

    function strokeIcon(px, inner) {
      return html`<svg viewBox="0 0 24 24" width=${px} height=${px} aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
    }

    function iconWrite(px) {
      return strokeIcon(px || 16, html`<path d="M12 20h8"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>`);
    }

    function iconInbox(px) {
      return strokeIcon(px || 16, html`<path d="M4 13l2.2-7h11.6L20 13"/><path d="M4 13v6h16v-6"/><path d="M4 13h4.2a2 2 0 0 0 1.8 1h4a2 2 0 0 0 1.8-1H20"/>`);
    }

    function iconPlus(px) {
      return strokeIcon(px || 16, html`<path d="M12 5v14"/><path d="M5 12h14"/>`);
    }

    function iconPower(px) {
      return strokeIcon(px || 16, html`<path d="M12 3v8"/><path d="M7.2 6.2a7 7 0 1 0 9.6 0"/>`);
    }

    function iconX(px) {
      return strokeIcon(px || 16, html`<path d="M6 6l12 12"/><path d="M18 6L6 18"/>`);
    }

    function iconSend(px) {
      return strokeIcon(px || 15, html`<path d="M4.5 11.5 19 5l-6.5 14.5-2.2-6.3z"/><path d="M10.3 13.2 19 5"/>`);
    }

    function iconCheck(px) {
      return strokeIcon(px || 16, html`<path d="M5 12.5 9.5 17 19 7"/>`);
    }

    function iconTrash(px) {
      return strokeIcon(px || 15, html`<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M7 7l1 13h8l1-13"/>`);
    }

    function iconDots(px) {
      var n = px || 16;
      return html`<svg viewBox="0 0 24 24" width=${n} height=${n} aria-hidden="true" fill="currentColor"><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18" cy="12" r="1.7"/></svg>`;
    }

    function Panel(props) {
      var chan = props.chan;
      var key = norm(chan);
      useSyncExternalStore(subscribe, getRev, getRev);
      var sheetState = useState('');
      var sheet = sheetState[0];
      var setSheet = sheetState[1];
      var slotState = useState('1');
      var slot = slotState[0];
      var setSlot = slotState[1];
      var draftState = useState('');
      var draft = draftState[0];
      var setDraft = draftState[1];
      var confirmState = useState('');
      var confirm = confirmState[0];
      var setConfirm = confirmState[1];
      var editState = useState('');
      var editing = editState[0];
      var setEditing = editState[1];

      var manager = isManager(chan);
      var voice = canPropose(chan);
      var live = published[key] ? publishedList(chan) : [];
      var stored = reserveList(chan);
      var rows = live.length ? live : (manager ? stored : []);
      var proposals = pendingList(key);
      var bytes = utf8len(draft);
      var menuState = useState(false);
      var menu = menuState[0];
      var setMenu = menuState[1];
      var actsState = useState('');
      var acts = actsState[0];
      var setActs = actsState[1];
      var showReserve = manager && !published[key] && rows.length > 0;

      useEffect(function () {
        refreshOps(chan);
      }, [chan, manager]);

      var used = Object.create(null);
      rows.forEach(function (row) { used[row.slot] = true; });
      var free = [];
      for (var i = 1; i <= maxPins(); i++) {
        var n = String(i);
        if (!used[n]) free.push(n);
      }
      var creating = sheet === 'write' && !editing;
      var writeSlot = editing || (free.indexOf(slot) !== -1 ? slot : (free[0] || ''));

      function openCreate() {
        if (sheet === 'write' && !editing) {
          setSheet('');
          return;
        }
        setEditing('');
        setSlot(free[0] || '');
        setDraft('');
        setSheet('write');
        setActs('');
      }

      function openEdit(row) {
        setEditing(row.slot);
        setSlot(row.slot);
        setDraft(row.text || '');
        setSheet('write');
        setActs('');
      }

      function fieldBox(placeholder, sendIcon, sendTitle, canSend) {
        return html`<div class="opins__field">
          <textarea rows="1" maxlength=${MAXTEXT} value=${draft} placeholder=${placeholder} onInput=${function (event) { setDraft(event.target.value); }} />
          ${draft ? html`<span class=${'opins__meter' + (bytes > MAXTEXT - 20 ? ' is-near' : '')}>${bytes}/${MAXTEXT}</span>` : null}
          <button type="submit" class="opins__send" title=${sendTitle} aria-label=${sendTitle} disabled=${!canSend}>${sendIcon}</button>
        </div>`;
      }

      if (!wantsCard(chan)) {
        if (!wantsLauncher(chan)) return null;
        return html`<div class="opins opins--solo">
          <button type="button" class="opins__launch" onClick=${function () { reopen(chan); }} title=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })} aria-label=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' }) + (live.length ? ', ' + live.length : '')}>
            ${pinIcon()}
            ${live.length ? html`<span class="opins__n">${live.length}</span>` : null}
          </button>
        </div>`;
      }

      return html`<div class="opins">
        <button type="button" class="opins__launch" onClick=${function () { dismiss(chan); }} title=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })} aria-label=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' }) + (rows.length ? ', ' + rows.length : '')}>
          ${pinIcon()}
          ${rows.length ? html`<span class="opins__n">${rows.length}</span>` : null}
        </button>
        <section class="opins__card" aria-label=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })}>
          <div class="opins__sizer" aria-hidden="true">${rows.map(function (row) {
            return html`<div class="opins__line" key=${row.slot}>
              <span class="opins__slot">${row.slot}</span>
              <span class="opins__clip">${row.text}</span>
              ${row.nick ? html`<span class="opins__by">${row.nick}</span>` : null}
            </div>`;
          })}</div>
          <div class="opins__head">
            ${manager ? (published[key]
              ? html`<button type="button" class="opins__quiet" title=${pick({ fr: 'Désactiver', en: 'Turn off' })} aria-label=${pick({ fr: 'Désactiver', en: 'Turn off' })} onClick=${function () { sendPins(chan, 'OFF'); }}>${iconPower(15)}</button>`
              : html`<button type="button" class="opins__quiet is-off" title=${pick({ fr: 'Activer', en: 'Turn on' })} aria-label=${pick({ fr: 'Activer', en: 'Turn on' })} onClick=${function () { sendPins(chan, 'ON'); }}>${iconPower(15)}</button>`) : null}
            <span class="opins__title">${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })}</span>
            <span class="opins__count">${rows.length}</span>
            <span class="opins__spacer"></span>
            <div class="opins__tools">
              ${manager ? html`<button type="button" class=${'opins__tool' + (creating ? ' is-on' : '')} title=${pick({ fr: 'Nouveau sujet', en: 'New topic' })} aria-label=${pick({ fr: 'Nouveau sujet', en: 'New topic' })} onClick=${openCreate}>${iconWrite(16)}</button>` : null}
              ${manager ? html`<button type="button" class=${'opins__tool' + (sheet === 'pending' ? ' is-on' : '')} title=${pick({ fr: 'Propositions', en: 'Proposals' })} aria-label=${pick({ fr: 'Propositions', en: 'Proposals' })} onClick=${function () { setSheet(sheet === 'pending' ? '' : 'pending'); refreshOps(chan); }}>${iconInbox(16)}${proposals.length ? html`<span class="opins__badge">${proposals.length}</span>` : null}</button>` : null}
              ${voice && !manager ? html`<button type="button" class=${'opins__tool' + (sheet === 'propose' ? ' is-on' : '')} title=${pick({ fr: 'Proposer', en: 'Propose' })} aria-label=${pick({ fr: 'Proposer', en: 'Propose' })} onClick=${function () { setSheet(sheet === 'propose' ? '' : 'propose'); }}>${iconPlus(16)}</button>` : null}
            </div>
            ${(manager || (voice && !manager)) ? html`<button type="button" class=${'opins__tool opins__more' + (menu ? ' is-on' : '')} title=${pick({ fr: 'Actions', en: 'Actions' })} aria-label=${pick({ fr: 'Actions', en: 'Actions' })} aria-expanded=${menu} onClick=${function () { setMenu(!menu); }}>${iconDots(16)}${manager && proposals.length ? html`<span class="opins__badge">${proposals.length}</span>` : null}</button>` : null}
            <button type="button" class="opins__x" onClick=${function () { dismiss(chan); }} title=${pick({ fr: 'Masquer', en: 'Hide' })} aria-label=${pick({ fr: 'Masquer les sujets épinglés', en: 'Hide pinned topics' })}>${iconX(15)}</button>
          </div>
          ${menu ? html`<div class="opins__menu">
            ${manager ? html`<button type="button" onClick=${function () { setMenu(false); sendPins(chan, published[key] ? 'OFF' : 'ON'); }}>${iconPower(15)}<span>${published[key] ? pick({ fr: 'Désactiver', en: 'Turn off' }) : pick({ fr: 'Activer', en: 'Turn on' })}</span></button>` : null}
            ${manager ? html`<button type="button" onClick=${function () { setMenu(false); openCreate(); }}>${iconWrite(16)}<span>${pick({ fr: 'Nouveau sujet', en: 'New topic' })}</span></button>` : null}
            ${manager ? html`<button type="button" onClick=${function () { setMenu(false); setSheet(sheet === 'pending' ? '' : 'pending'); refreshOps(chan); }}>${iconInbox(16)}<span>${pick({ fr: 'Propositions', en: 'Proposals' })}${proposals.length ? ' ' + proposals.length : ''}</span></button>` : null}
            ${voice && !manager ? html`<button type="button" onClick=${function () { setMenu(false); setSheet(sheet === 'propose' ? '' : 'propose'); }}>${iconPlus(16)}<span>${pick({ fr: 'Proposer', en: 'Propose' })}</span></button>` : null}
          </div>` : null}
          ${note[key] ? html`<p class=${'opins__note' + (noteOk[key] ? ' opins__note--ok' : '')}>${note[key]}</p>` : null}
          ${waiting[key] ? html`<p class="opins__note">${pick({ fr: 'En attente : le salon n’est pas encore publié.', en: 'Waiting: this channel is not published yet.' })}</p>` : null}
          ${showReserve ? html`<p class="opins__note">${pick({ fr: 'Ces sujets ne sont pas encore visibles du salon.', en: 'These topics are not visible to the channel yet.' })}</p>` : null}
          ${!published[key] && manager && !rows.length ? html`<p class="opins__empty">${pick({ fr: 'Les sujets épinglés sont éteints sur ce salon.', en: 'Pinned topics are off in this channel.' })}</p>` : null}
          ${published[key] && !rows.length ? html`<p class="opins__empty">${pick({ fr: 'Aucun sujet épinglé.', en: 'No pinned topic.' })}</p>` : null}
          ${rows.length ? html`<div class="opins__list">${rows.map(function (row) {
            function editBtn() {
              return html`<button type="button" class=${'opins__mini' + (sheet === 'write' && editing === row.slot ? ' is-on' : '')} title=${pick({ fr: 'Modifier', en: 'Edit' })} aria-label=${pick({ fr: 'Modifier', en: 'Edit' })} onClick=${function () { openEdit(row); }}>${iconWrite(15)}</button>`;
            }
            function delBtn() {
              return confirm === row.slot
                ? html`<button type="button" class="opins__mini is-danger" title=${pick({ fr: 'Confirmer la suppression', en: 'Confirm delete' })} aria-label=${pick({ fr: 'Confirmer la suppression', en: 'Confirm delete' })} onClick=${function () { sendPins(chan, 'DEL ' + row.slot); setConfirm(''); setActs(''); }}>${iconCheck(15)}</button>`
                : html`<button type="button" class="opins__mini is-danger" title=${pick({ fr: 'Supprimer', en: 'Delete' })} aria-label=${pick({ fr: 'Supprimer', en: 'Delete' })} onClick=${function () { setConfirm(row.slot); }}>${iconTrash(15)}</button>`;
            }
            return html`<div class="opins__item" key=${row.slot}>
              <div class="opins__line">
                <div class="opins__sum">
                  <span class="opins__slot">${row.slot}</span>
                  <span class="opins__clip">${row.text}</span>
                  ${row.nick ? html`<span class="opins__by">${row.nick}</span>` : null}
                </div>
                ${manager ? html`<div class="opins__rowacts">${editBtn()}${delBtn()}</div>` : null}
              </div>
              ${(row.nick || manager) ? html`<div class="opins__body">
                ${row.nick ? html`<span class="opins__by--fold">${row.nick}</span>` : html`<span class="opins__by--fold"></span>`}
                ${manager ? html`<div class="opins__phoneacts">
                  ${acts === row.slot ? html`${editBtn()}${delBtn()}` : html`<button type="button" class="opins__mini" title=${pick({ fr: 'Actions du sujet', en: 'Topic actions' })} aria-label=${pick({ fr: 'Actions du sujet', en: 'Topic actions' })} onClick=${function () { setActs(row.slot); }}>${iconDots(16)}</button>`}
                </div>` : null}
              </div>` : null}
            </div>`;
          })}</div>` : null}
          ${sheet === 'write' && manager ? (writeSlot ? html`<form class="opins__composer" onSubmit=${function (event) {
            event.preventDefault();
            if (!draft.trim() || bytes > MAXTEXT || !writeSlot) return;
            sendText(chan, 'SET ' + writeSlot, draft);
            setDraft('');
            setEditing('');
            setSheet('');
          }}>
            ${editing || free.length < 2
              ? html`<span class="opins__slot" title=${pick({ fr: 'Emplacement', en: 'Slot' })}>${writeSlot}</span>`
              : html`<div class="opins__slots">${free.map(function (n) {
                return html`<button type="button" class=${'opins__slotpick' + (writeSlot === n ? ' is-on' : '')} key=${n} title=${pick({ fr: 'Emplacement', en: 'Slot' }) + ' ' + n} aria-label=${pick({ fr: 'Emplacement', en: 'Slot' }) + ' ' + n} onClick=${function () { setSlot(n); }}>${n}</button>`;
              })}</div>`}
            ${fieldBox(
              editing ? pick({ fr: 'Modifier le sujet', en: 'Edit the topic' }) : pick({ fr: 'Nouveau sujet', en: 'New topic' }),
              iconCheck(16),
              editing ? pick({ fr: 'Enregistrer', en: 'Save' }) : pick({ fr: 'Publier', en: 'Publish' }),
              !!(draft.trim() && bytes <= MAXTEXT)
            )}
          </form>` : html`<p class="opins__hint">${pick({ fr: 'Tous les emplacements sont pris. Modifiez un sujet avec son icône.', en: 'Every slot is taken. Edit a topic with its icon.' })}</p>`) : null}
          ${sheet === 'propose' && voice && !manager ? html`<form class="opins__composer" onSubmit=${function (event) {
            event.preventDefault();
            if (!draft.trim() || bytes > MAXTEXT || !published[key]) return;
            sendText(chan, 'PROPOSE', draft);
            setDraft('');
            setSheet('');
          }}>
            ${fieldBox(
              pick({ fr: 'Proposer un sujet', en: 'Propose a topic' }),
              iconSend(15),
              pick({ fr: 'Proposer', en: 'Propose' }),
              !!(draft.trim() && bytes <= MAXTEXT && published[key])
            )}
          </form>` : null}
          ${sheet === 'pending' && manager ? html`<div class="opins__form">
            ${proposals.length ? proposals.map(function (item) {
              return html`<div class="opins__prop" key=${item.id}>
                <p><span class="opins__who">${item.nick ? pick({ fr: 'par', en: 'by' }) + ' ' + item.nick : pick({ fr: 'pseudo inconnu', en: 'unknown nick' })}</span><br />${item.text}</p>
                <div class="opins__row">
                  <button type="button" class="opins__mini is-ok" title=${pick({ fr: 'Accepter', en: 'Accept' })} aria-label=${pick({ fr: 'Accepter', en: 'Accept' })} onClick=${function () { sendPins(chan, 'ACCEPT ' + item.id); }}>${iconCheck(16)}</button>
                  <button type="button" class="opins__mini is-danger" title=${pick({ fr: 'Refuser', en: 'Reject' })} aria-label=${pick({ fr: 'Refuser', en: 'Reject' })} onClick=${function () { sendPins(chan, 'REJECT ' + item.id); }}>${iconX(15)}</button>
                </div>
              </div>`;
            }) : html`<p class="opins__empty">${pick({ fr: 'Aucune proposition en attente.', en: 'No proposal waiting.' })}</p>`}
          </div>` : null}
        </section>
      </div>`;
    }

    function PinsAdminSwitch() {
      useSyncExternalStore(subscribe, getRev, getRev);
      var chan = activeChannel();
      var hoverState = useState(false);
      var hover = hoverState[0];
      var setHover = hoverState[1];
      var lockState = useState(false);
      var locked = lockState[0];
      var setLocked = lockState[1];
      var tip = hover || locked;
      useEffect(function () {
        if (!locked) return undefined;
        function close(event) {
          var node = event.target;
          if (node && node.closest && node.closest('.opins-admin__info, .opins-admin__tip')) return;
          setLocked(false);
        }
        document.addEventListener('pointerdown', close);
        return function () { document.removeEventListener('pointerdown', close); };
      }, [locked]);
      if (!chan || !isManager(chan)) return null;
      var key = norm(chan);
      var on = !!published[key];
      var help = pick({
        fr: 'Messages courts affichés en haut du salon, sous le thème, visibles par tout le monde. Les opérateurs les écrivent, les voix peuvent en proposer. Ils ne remplacent pas le thème.',
        en: 'Short notes shown at the top of the channel, under the theme, visible to everyone. Operators write them, voiced users can propose one. They do not replace the theme.',
      });
      return html`<div class="opins-admin">
        <span class="opins-admin__lab">${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })}
          <button type="button" class=${'opins-admin__info' + (tip ? ' is-on' : '')} aria-label=${pick({ fr: 'À propos des sujets épinglés', en: 'About pinned topics' })} aria-expanded=${tip} onPointerEnter=${function (event) { if (event.pointerType !== 'touch') setHover(true); }} onPointerLeave=${function (event) { if (event.pointerType !== 'touch') setHover(false); }} onClick=${function (event) { event.preventDefault(); event.stopPropagation(); setLocked(!locked); }}>i</button>
          ${tip ? html`<span class="opins-admin__tip" role="tooltip">${help}</span>` : null}
        </span>
        <button type="button" class=${'switch' + (on ? ' is-on' : '')} role="switch" aria-checked=${on} aria-label=${pick({ fr: 'Sujets épinglés', en: 'Pinned topics' })} onClick=${function () {
          if (on) {
            published[key] = false;
            pins[key] = {};
            forced[key] = false;
            bump();
            sendPins(chan, 'OFF');
            return;
          }
          published[key] = true;
          reopen(chan);
          sendPins(chan, 'ON');
        }}>
          <span class="switch__dot"></span>
        </button>
      </div>`;
    }

    function PinsOverlay() {
      useSyncExternalStore(subscribe, getRev, getRev);
      var readyState = useState(false);
      var ready = readyState[0];
      var setReady = readyState[1];
      var chan = activeChannel();

      useEffect(function () {
        injectCss();
        watchNews();
        if (ensureHost()) setReady(true);
        placeBesideNews();
      });

      if (!ready || !hostEl || !chan || (!wantsCard(chan) && !wantsLauncher(chan))) {
        if (hostEl) hostEl.hidden = true;
        return null;
      }
      hostEl.hidden = false;
      return orbit.ReactDOM.createPortal(html`<${Panel} key=${norm(chan)} chan=${chan} />`, hostEl);
    }

    injectCss();
    orbit.addUi('overlay', function () { return html`<${PinsOverlay} />`; });
    orbit.addUi('chanadmin_topic', function () { return html`<${PinsAdminSwitch} />`; });
    orbit.addMessageFilter(function (message) {
      if (!message) return false;
      var cmd = String(message.command || '').toUpperCase();
      if (cmd !== 'NOTICE' && cmd !== 'PRIVMSG') return false;
      return tagVal(message.tags, PIN) === 'v1';
    });

    orbit.on('raw', onRaw);
    orbit.on('connected', function () {
      joinChan = '';
      queryChan = '';
      published = Object.create(null);
      pins = Object.create(null);
      pending = Object.create(null);
      bump();
    });
    orbit.on('buffer.active', function () { bump(); });
    orbit.on('status', function () { bump(); });
  });
})();
