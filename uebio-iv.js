/* =====================================================================
   uebio-iv.js  ·  Gemeinsame Engine aller Interaktiv-Apps
   © 2026 Sascha Rothenburg

   Übernimmt alles, was bisher in jeder Interaktiv-App einzeln steckte:
     show()            Bildschirmwechsel (scr-start / scr-quiz / scr-result)
     updateProgress()  Fortschrittsbalken + Zähler
     setFeedback()     Rückmeldung unter der Aufgabe
     clearFeedback()
     nextQuestion()    nächste Aufgabe oder Ergebnis
     showResult()      Ergebnis mit Sternen und Lob
     checkStartReady() Startknopf freigeben (Übungsart + Thema gewählt)
     shuffle()         Mischen
   Neu dazu:
     ivLog(ok,label)   merkt sich je Aufgabe, ob sie gesessen hat
     - Ergebnis zeigt die Aufgaben, die noch nicht saßen
     - "Fehler nochmal üben" startet eine Runde nur mit diesen Aufgaben
     - Bestwert (Sterne) je Übungsart + Thema wird lokal gespeichert
       (localStorage, nur auf dem Gerät, kein Konto, keine Übertragung)
       und an den Themen-Kacheln angezeigt
     - Enter = "Weiter"/"Prüfen" (Tastatur am PC)
     Hinweise (optional, je App über cfg.hint):
     ivCheck(ok)       nach jeder Antwort aufrufen. Liefert 'retry', wenn
                       der erste Fehler einen Tipp + zweiten Versuch auslöst,
                       sonst 'done' (beim zweiten Fehler mit Lösungsweg).
     ivAssisted()      true, wenn für diese Aufgabe Hilfe genutzt wurde
                       (Tipp-Knopf oder zweiter Versuch) -> kein Punkt.
     ivLog(ok,label,'tip')  'tip' markiert "mit Tipp gelöst" im Rückblick
     ivLogItem(ok,label,item)  Einzelwertung innerhalb EINER Aufgabe (Zuordnen:
                       jedes Paar einzeln). Mit cfg.retryMode {match:'quiz'}
                       übt die Fehler-Runde diese Paare in einer anderen Übungsart.
     ivUseHelp()       App-eigene Hilfe genutzt (z.B. Buchstabe vorgeben) -> kein Punkt

   Vertrag mit der App (bewusst schlank, damit die bisherigen Apps fast
   unverändert bleiben):
     - globale Variable  state  mit mode, topic, queue, idx, score, total, answered
     - globale Funktion  renderQuestion()
     - Markup wie bisher: #scr-start, #scr-quiz, #scr-result, #progFill,
       #progTxt, #scorePill, #feedback, #qActions, #rBig, #rStars, #rScore,
       #rTxt, #againBtn, #menuBtn, Themen-Kacheln mit data-topic
     - nach dem App-Script:  UebioIV.init({...})   (siehe unten)

   Reihenfolge im HTML:
       1. uebio-iv.js einbinden (im head oder vor dem App-Script)
       2. App-Script, an dessen Ende UebioIV.init({...})
       3. ads.js
   app-back.js findet die globale Funktion show() wie bisher.
   ===================================================================== */

(function (G) {
  'use strict';

  var cfg = {
    app: 'app',                 // Name für den Speicher, z.B. 'einmaleins'
    retry: null,                // Übungsarten, für die "Fehler üben" geht (null = alle mit Log)
    praise: null,               // {top, good, mid, low} – Lobtexte (HTML erlaubt)
    topicOf: function (s) { return s.topic; }, // Thema für Bestwert-Speicher
    topicAttr: 'topic',         // data-Attribut der Themen-Kacheln
    onShow: null,               // Zusatz-Hook bei Bildschirmwechsel
    prepareRetry: null,         // Aufgabe vor der Fehler-Runde zurücksetzen (z.B. Merker löschen)
    hint: null,                 // function(item, mode) -> {tip:'…', steps:['…', …]} oder null
    hintModes: null,            // Übungsarten mit Hinweisen (null = alle, für die hint etwas liefert)
    retryMode: null,            // z.B. {match:'quiz'}: Fehler aus "Zuordnen" werden als "Antwort wählen" geübt
    hintTitle: 'So rechnest du:' // Überschrift über dem Lösungsweg
  };
  var DEFAULT_PRAISE = {
    top:  'Super! Das kannst du richtig gut!',
    good: 'Sehr gut! Fast alles richtig \u2013 weiter so!',
    mid:  'Gut gemacht! \u00dcbe noch ein bisschen, dann sitzt es.',
    low:  'Weiter so! \u00dcbung macht den Meister \u2013 versuch es nochmal.'
  };

  var log = {};          // idx -> {ok, label, item}
  var isRetry = false;   // läuft gerade eine Fehler-Runde?
  var current = 'scr-start';
  var q = { tries: 0, help: false, h: null };   // Zustand der aktuellen Aufgabe
  var itemNo = 0;        // Zähler für Einzelwertungen (ivLogItem)
  var baseMode = null;   // Übungsart vor einer Fehler-Runde in anderer Übungsart
  var STORE = function () { return 'uebio.iv.' + cfg.app; };

  function $(id) { return document.getElementById(id); }
  function st() { return G.state; }

  /* ---------------------------------------------------------- Helfer */
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function starsFor(pct) { return pct >= 90 ? 5 : pct >= 75 ? 4 : pct >= 50 ? 3 : pct >= 30 ? 2 : 1; }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------------------------------------------------------- Speicher
     Struktur: { "<thema>": { "<übungsart>": {best:1..5, n:Anzahl, t:Zeit} } }
     Alles in try/catch: privater Modus, volle Speicher, WebView ohne
     Storage dürfen die Übung nie stören. */
  function load() {
    try { return JSON.parse(G.localStorage.getItem(STORE())) || {}; } catch (e) { return {}; }
  }
  function save(data) {
    try { G.localStorage.setItem(STORE(), JSON.stringify(data)); } catch (e) {}
  }
  function record(topic, mode, stars) {
    if (topic == null || !mode) return false;
    var d = load(); var t = d[topic] || (d[topic] = {});
    var m = t[mode] || (t[mode] = { best: 0, n: 0 });
    var isNew = stars > m.best && m.n > 0;   // erste Runde ist kein "neuer Rekord"
    if (stars > m.best) m.best = stars;
    m.n++; m.t = Date.now();
    save(d);
    return isNew;
  }
  function bestFor(topic, mode) {
    var t = load()[topic]; if (!t) return 0;
    if (mode) return t[mode] ? t[mode].best : 0;
    var b = 0; for (var k in t) { if (t[k].best > b) b = t[k].best; }
    return b;
  }

  /* Sterne an den Themen-Kacheln: bei gewählter Übungsart deren Bestwert,
     sonst der beste über alle Übungsarten. */
  function decorate() {
    var start = $('scr-start'); if (!start) return;
    var s = st() || {};
    var attr = 'data-' + cfg.topicAttr;
    var els = start.querySelectorAll('[' + attr + ']');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var probe = {}; for (var k in s) probe[k] = s[k];
      probe[cfg.topicAttr] = el.getAttribute(attr);
      var b = bestFor(cfg.topicOf(probe), s.mode);
      var badge = el.querySelector('.iv-best');
      if (!b) { if (badge) badge.parentNode.removeChild(badge); continue; }
      var html = ''; for (var j = 0; j < 5; j++) html += j < b ? '\u2605' : '<span class="off">\u2605</span>';
      if (!badge) { badge = document.createElement('span'); badge.className = 'iv-best'; el.appendChild(badge); }
      if (badge.innerHTML !== html) badge.innerHTML = html;
      badge.setAttribute('aria-label', 'Bestwert ' + b + ' von 5 Sternen');
    }
  }

  /* ---------------------------------------------------------- Ablauf */
  function show(scr) {
    var all = document.querySelectorAll('.screen');
    for (var i = 0; i < all.length; i++) all[i].classList.remove('active');
    $(scr).classList.add('active');
    /* Neue Runde beginnt, wenn die Übung von außen betreten wird. */
    if (scr === 'scr-quiz' && current !== 'scr-quiz') { log = {}; itemNo = 0; }
    if (scr === 'scr-start') { isRetry = false; if (baseMode) { st().mode = baseMode; baseMode = null; } decorate(); }
    current = scr;
    if (typeof cfg.onShow === 'function') cfg.onShow(scr);
  }

  function updateProgress() {
    var s = st();
    $('progFill').style.width = Math.round(s.idx / s.total * 100) + '%';
    $('progTxt').textContent = (s.idx + 1) + '/' + s.total;
    $('scorePill').innerHTML = '\u2713 ' + s.score;
  }

  function setFeedback(ok, msg) {
    var f = $('feedback');
    f.className = 'feedback show ' + (ok ? 'ok' : 'no');
    f.textContent = msg || (ok ? '\u2705 Richtig!' : '\u274c Leider falsch');
  }
  function clearFeedback() { var f = $('feedback'); f.className = 'feedback'; f.textContent = ''; }

  function nextQuestion() {
    var s = st();
    s.idx++;
    if (s.idx >= s.total) { G.showResult(); return; }
    s.answered = false;
    G.renderQuestion();
  }

  function checkStartReady() {
    var s = st();
    $('startBtn').disabled = !(s.mode && s.topic);
  }

  /* Merkt sich das Ergebnis der aktuellen Aufgabe. label = wie die Aufgabe
     im Rückblick heißen soll, z.B. "7 × 8 = 56". */
  function ivLog(ok, label, mark) {
    var s = st();
    log[s.idx] = { ok: !!ok, label: label == null ? '' : String(label), item: s.queue[s.idx], tip: mark === 'tip' };
  }

  function ivLogItem(ok, label, item) {
    log[100000 + (itemNo++)] = { ok: !!ok, label: label == null ? '' : String(label), item: item, tip: false };
  }

  /* ---------------------------------------------------------- Hinweise */
  function hintFor() {
    var s = st();
    if (typeof cfg.hint !== 'function') return null;
    if (cfg.hintModes && cfg.hintModes.indexOf(s.mode) < 0) return null;
    try { return cfg.hint(s.queue[s.idx], s.mode) || null; } catch (e) { return null; }
  }
  function resetHint() {
    q = { tries: 0, help: false, h: null };
    var box = $('ivHint'); if (!box) return;
    var has = !!hintFor();
    box.hidden = !has;
    $('ivHintBtn').hidden = !has;
    $('ivHintPanel').hidden = true;
  }
  function renderHint(withSteps) {
    var h = q.h || (q.h = hintFor()); if (!h) return;
    var panel = $('ivHintPanel');
    var html = '<div class="iv-hint-tip">\ud83d\udca1 ' + esc(h.tip || '') + '</div>';
    if (withSteps && h.steps && h.steps.length) {
      html += '<div class="iv-hint-h">' + esc(cfg.hintTitle) + '</div><ol class="iv-hint-steps">';
      h.steps.forEach(function (st_, i) {
        html += '<li style="animation-delay:' + (i * 0.35) + 's">' + esc(st_) + '</li>';
      });
      html += '</ol>';
    }
    panel.innerHTML = html;
    panel.hidden = false;
    $('ivHintBtn').hidden = true;
  }
  function showTip() { q.help = true; renderHint(false); }
  /* Antwort auswerten: erster Fehler -> Tipp + zweiter Versuch */
  function ivCheck(ok) {
    var b = $('ivHintBtn');
    if (ok) {
      if (q.help || q.tries) renderHint(true);   /* Tipp war offen: Lösungsweg zur Bestätigung */
      if (b) b.hidden = true;
      return 'done';
    }
    q.tries++;
    if (q.tries === 1 && hintFor()) { q.help = true; renderHint(false); return 'retry'; }
    if (hintFor()) renderHint(true);
    if (b) b.hidden = true;
    return 'done';
  }
  function ivAssisted() { return q.help || q.tries > 0; }
  function ivUseHelp() { q.help = true; }

  function wrongItems() {
    var out = [];
    Object.keys(log).sort(function (a, b) { return a - b; }).forEach(function (k) {
      if (!log[k].ok) out.push(log[k]);
    });
    return out;
  }

  function showResult() {
    var s = st();
    if (baseMode) { s.mode = baseMode; baseMode = null; }   /* nach Fehler-Runde in anderer Übungsart */
    show('scr-result');
    var pct = s.total ? Math.round(s.score / s.total * 100) : 0;
    $('rScore').textContent = s.score + ' / ' + s.total;
    var stars = starsFor(pct);
    var str = ''; for (var i = 0; i < 5; i++) str += i < stars ? '\u2b50' : '\u2606';
    $('rStars').textContent = str;
    var p = cfg.praise || DEFAULT_PRAISE, big, txt;
    if (pct >= 90) { big = '\ud83c\udf89'; txt = p.top; }
    else if (pct >= 75) { big = '\ud83d\ude04'; txt = p.good; }
    else if (pct >= 50) { big = '\ud83d\ude0a'; txt = p.mid; }
    else { big = '\ud83d\udcaa'; txt = p.low; }
    $('rBig').textContent = big;
    $('rTxt').innerHTML = txt;

    /* Bestwert nur aus normalen Runden – eine Fehler-Runde ist leichter. */
    var newBest = false;
    if (!isRetry) newBest = record(cfg.topicOf(s), s.mode, stars);
    var nb = $('ivNewBest'); if (nb) nb.hidden = !newBest;

    /* Rückblick */
    var wrong = wrongItems();
    var box = $('ivReview'), list = $('ivReviewList'), btn = $('ivRetryBtn');
    if (!box) return;
    if (!wrong.length) { list.innerHTML = ''; box.hidden = true; btn.hidden = true; return; }
    var MAX = 8, html = '';
    wrong.slice(0, MAX).forEach(function (w) {
      if (w.label) html += '<span class="iv-miss' + (w.tip ? ' tip' : '') + '"' + (w.tip ? ' title="mit Tipp gel\u00f6st"' : '') + '>' + esc(w.label) + (w.tip ? ' <small>\ud83d\udca1</small>' : '') + '</span>';
    });
    if (wrong.length > MAX) html += '<span class="iv-more">+ ' + (wrong.length - MAX) + ' weitere</span>';
    list.innerHTML = html;
    box.hidden = !html;
    var canRetry = !cfg.retry || cfg.retry.indexOf(s.mode) >= 0 || !!(cfg.retryMode && cfg.retryMode[s.mode]);
    btn.hidden = !canRetry;
    btn.textContent = wrong.length === 1 ? 'Diese Aufgabe nochmal \u00fcben' : 'Diese ' + wrong.length + ' Aufgaben nochmal \u00fcben';
  }

  function retryWrong() {
    var s = st();
    var items = wrongItems().map(function (w) { return w.item; });
    if (typeof cfg.prepareRetry === 'function') items = items.map(function (it) { return cfg.prepareRetry(it) || it; });
    if (!items.length) return;
    var alt = cfg.retryMode && cfg.retryMode[s.mode];
    if (alt) { baseMode = s.mode; s.mode = alt; }
    s.queue = shuffle(items);
    s.idx = 0; s.score = 0; s.total = s.queue.length; s.answered = false;
    isRetry = true;
    show('scr-quiz');
    G.renderQuestion();
  }

  /* ---------------------------------------------------------- Aufbau */
  function buildResultExtras() {
    var res = document.querySelector('#scr-result .result');
    var actions = document.querySelector('#scr-result .result-actions');
    if (!res || !actions || $('ivReview')) return;

    var nb = document.createElement('div');
    nb.id = 'ivNewBest'; nb.className = 'iv-newbest'; nb.hidden = true;
    nb.textContent = '\ud83c\udfc6 Neuer Bestwert!';
    res.insertBefore(nb, $('rTxt'));

    var box = document.createElement('div');
    box.id = 'ivReview'; box.className = 'iv-review'; box.hidden = true;
    box.innerHTML = '<div class="iv-review-h">Das \u00fcben wir noch</div><div class="iv-review-list" id="ivReviewList"></div>';
    res.insertBefore(box, actions);

    var btn = document.createElement('button');
    btn.id = 'ivRetryBtn'; btn.className = 'act-btn act-primary'; btn.hidden = true;
    btn.addEventListener('click', retryWrong);
    actions.insertBefore(btn, actions.firstChild);
    /* "Nochmal üben" (neue Runde) wird zum Zweitknopf, wenn es Fehler gibt */
    var again = $('againBtn');
    if (again) {
      new MutationObserver(function () {
        again.className = 'act-btn ' + (btn.hidden ? 'act-primary' : 'act-ghost');
      }).observe(btn, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  /* Enter drückt den Hauptknopf der aktuellen Ansicht. Eingabefelder
     behandeln Enter selbst – sonst würde "Prüfen" sofort "Weiter" auslösen. */
  function onKey(e) {
    if (e.key !== 'Enter') return;
    var t = e.target && e.target.tagName;
    if (t === 'INPUT' || t === 'TEXTAREA' || t === 'BUTTON' || t === 'A') return;
    var b = null;
    if (current === 'scr-quiz') b = document.querySelector('#qActions .act-primary');
    else if (current === 'scr-result') b = document.querySelector('#scr-result .result-actions .act-primary');
    else if (current === 'scr-start') { b = $('startBtn'); if (b && b.disabled) b = null; }
    if (b && !b.disabled && !b.hidden) { e.preventDefault(); b.click(); }
  }

  function buildHintBox() {
    var card = $('qCard'); if (!card || $('ivHint')) return;
    var box = document.createElement('div');
    box.id = 'ivHint'; box.className = 'iv-hint'; box.hidden = true;
    box.innerHTML = '<button type="button" class="iv-hint-btn" id="ivHintBtn">\ud83d\udca1 Tipp</button>' +
                    '<div class="iv-hint-panel" id="ivHintPanel" hidden></div>';
    card.parentNode.insertBefore(box, card.nextSibling);
    $('ivHintBtn').addEventListener('click', function () { if (!st().answered) showTip(); });
  }

  function init(opts) {
    opts = opts || {};
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) cfg[k] = opts[k];
    buildResultExtras();
    buildHintBox();
    /* Jede neue Aufgabe setzt den Hinweis-Zustand zurück. Die App ruft
       renderQuestion() über die globale Bindung auf -> Hülle greift. */
    if (typeof G.renderQuestion === 'function' && !G.renderQuestion.__iv) {
      var origRender = G.renderQuestion;
      G.renderQuestion = function () { var r = origRender.apply(this, arguments); resetHint(); return r; };
      G.renderQuestion.__iv = true;
    }
    document.addEventListener('keydown', onKey);
    /* Nach jedem Tipp auf dem Startbildschirm (Übungsart, Reiter, Thema)
       die Sterne aktualisieren – die App baut ihre Kacheln dabei ggf. neu. */
    var start = $('scr-start');
    if (start) start.addEventListener('click', function () { setTimeout(decorate, 0); });
    decorate();
  }

  /* ---------------------------------------------------------- Export
     Als globale Funktionen, weil die App-Scripte und app-back.js sie so
     erwarten. Eine App kann einzelne davon bei Bedarf selbst überschreiben. */
  G.shuffle = shuffle;
  G.show = show;
  G.updateProgress = updateProgress;
  G.setFeedback = setFeedback;
  G.clearFeedback = clearFeedback;
  G.nextQuestion = nextQuestion;
  G.checkStartReady = checkStartReady;
  G.showResult = showResult;
  G.ivLog = ivLog;
  G.ivCheck = ivCheck;
  G.ivAssisted = ivAssisted;
  G.ivLogItem = ivLogItem;
  G.ivUseHelp = ivUseHelp;
  G.UebioIV = { init: init, decorate: decorate, bestFor: bestFor, retryWrong: retryWrong, version: '1.4' };
})(window);
