/* StampDesk 官网交互：主题 / Tab / 交互工作台 / 截图画廊 / Releases 对接（零依赖） */
(function (global) {
  'use strict';

  var doc = global.document;
  var I18n = global.StampDeskI18n;
  var t = function (key, vars) { return I18n ? I18n.t(key, vars) : key; };

  var THEME_KEY = 'stampdesk-theme';
  var RELEASES_API = 'https://api.github.com/repos/ruY9527/stamp-desk/releases/latest';

  // 截图槽位：文件名与 docs/assets/screenshots/README.md 保持一致
  var SCREENSHOT_SLOTS = [
    { path: 'assets/screenshots/01-workspace.png', titleKey: 'gallery.slot.1.title' },
    { path: 'assets/screenshots/02-stamp-studio.png', titleKey: 'gallery.slot.2.title' },
    { path: 'assets/screenshots/03-batch-watch.png', titleKey: 'gallery.slot.3.title' },
    { path: 'assets/screenshots/04-export-sign.png', titleKey: 'gallery.slot.4.title' }
  ];

  var PRESETS = [
    { size: 42, shape: 'round', star: '★' },
    { size: 38, shape: 'round', star: '★' },
    { size: 40, shape: 'oval', star: '★' },
    { size: 30, shape: 'sign', star: '签' }
  ];

  var MODES = ['single', 'binding', 'keyword', 'watermark'];

  // ---------------------------------------------------------------- 主题
  function initTheme() {
    var saved = null;
    try { saved = global.localStorage.getItem(THEME_KEY); } catch (e) {}
    var prefersDark = global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = saved === 'dark' || saved === 'light' ? saved : (prefersDark ? 'dark' : 'light');
    applyTheme(theme);

    var btn = doc.getElementById('theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = doc.documentElement.classList.contains('dark') ? 'light' : 'dark';
        applyTheme(next);
        try { global.localStorage.setItem(THEME_KEY, next); } catch (e) {}
      });
    }
  }

  function applyTheme(theme) {
    doc.documentElement.classList.toggle('dark', theme === 'dark');
    var btn = doc.getElementById('theme-toggle');
    if (btn) {
      var labelKey = theme === 'dark' ? 'nav.themeToLight' : 'nav.themeToDark';
      btn.setAttribute('aria-label', t(labelKey));
      btn.setAttribute('title', t(labelKey));
      btn.setAttribute('data-i18n-aria', labelKey);
      btn.setAttribute('data-i18n-title', labelKey);
    }
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0B0F19' : '#DC2626');
  }

  // ---------------------------------------------------------------- 语言切换联动
  function initI18nBridge() {
    var btn = doc.getElementById('lang-toggle');
    if (btn && I18n) btn.addEventListener('click', function () { I18n.toggle(); });

    if (I18n) {
      I18n.onChange(function () {
        applyTheme(doc.documentElement.classList.contains('dark') ? 'dark' : 'light');
        renderDemoHint();
        renderReadout();
        renderWatermark();
        renderOsRecommendation();
        replayDownloadStatus();
      });
    }
  }

  // ---------------------------------------------------------------- 导航 / 移动菜单
  function initNav() {
    var menuBtn = doc.getElementById('menu-toggle');
    var links = doc.getElementById('nav-links');
    if (menuBtn && links) {
      menuBtn.addEventListener('click', function () {
        var open = links.classList.toggle('open');
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      links.addEventListener('click', function (e) {
        if (e.target.tagName === 'A') {
          links.classList.remove('open');
          menuBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  // ---------------------------------------------------------------- Tab 切换
  function initTabs() {
    var tabDemo = doc.getElementById('tab-demo');
    var tabGallery = doc.getElementById('tab-gallery');
    var panelDemo = doc.getElementById('panel-demo');
    var panelGallery = doc.getElementById('panel-gallery');

    function switchTab(target) {
      var isDemo = target === 'demo';
      tabDemo.classList.toggle('active', isDemo);
      tabGallery.classList.toggle('active', !isDemo);
      tabDemo.setAttribute('aria-selected', isDemo ? 'true' : 'false');
      tabGallery.setAttribute('aria-selected', isDemo ? 'false' : 'true');
      panelDemo.classList.toggle('active', isDemo);
      panelGallery.classList.toggle('active', !isDemo);
      panelDemo.hidden = !isDemo;
      panelGallery.hidden = isDemo;
    }

    tabDemo.addEventListener('click', function () { switchTab('demo'); });
    tabGallery.addEventListener('click', function () { switchTab('gallery'); });
    var back = doc.getElementById('back-to-demo');
    if (back) back.addEventListener('click', function () { switchTab('demo'); global.scrollTo({ top: panelDemo.getBoundingClientRect().top + global.scrollY - 90, behavior: 'smooth' }); });
  }

  // ---------------------------------------------------------------- 交互工作台
  var demo = {
    mode: 'single',
    preset: 0,
    opacity: 85,
    rotation: 0,
    size: 42,
    x: 62,   // 百分比坐标（印章中心）
    y: 66,
    dragging: false,
    offsetX: 0,
    offsetY: 0
  };

  function initDemo() {
    var paper = doc.getElementById('paper');
    var seal = doc.getElementById('demo-seal');

    // 模式切换
    Array.prototype.forEach.call(doc.querySelectorAll('.mode-btn'), function (btn) {
      btn.addEventListener('click', function () { setMode(btn.getAttribute('data-mode')); });
    });

    // 预设切换
    Array.prototype.forEach.call(doc.querySelectorAll('.preset'), function (btn) {
      btn.addEventListener('click', function () { setPreset(parseInt(btn.getAttribute('data-preset'), 10)); });
    });

    // 滑杆
    bindRange('opacity-range', 'opacity-value', function (v) { demo.opacity = v; return v + '%'; });
    bindRange('rotation-range', 'rotation-value', function (v) { demo.rotation = v; return v + '°'; });
    bindRange('size-range', 'size-value', function (v) { demo.size = v; return v + ' mm'; });

    var reset = doc.getElementById('reset-preset');
    if (reset) reset.addEventListener('click', function () { setPreset(demo.preset); });

    // 落章：点击画布
    paper.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.demo-seal')) return;
      if (demo.mode === 'watermark') return;
      var rect = paper.getBoundingClientRect();
      var xPct = ((e.clientX - rect.left) / rect.width) * 100;
      var yPct = ((e.clientY - rect.top) / rect.height) * 100;
      moveSeal(clamp(xPct, 4, 96), clamp(yPct, 4, 96));
    });

    // 拖拽印章
    seal.addEventListener('pointerdown', function (e) {
      if (demo.mode === 'watermark') return;
      e.preventDefault();
      e.stopPropagation();
      demo.dragging = true;
      seal.setPointerCapture(e.pointerId);
      var rect = paper.getBoundingClientRect();
      demo.offsetX = ((e.clientX - rect.left) / rect.width) * 100 - demo.x;
      demo.offsetY = ((e.clientY - rect.top) / rect.height) * 100 - demo.y;
    });
    seal.addEventListener('pointermove', function (e) {
      if (!demo.dragging) return;
      var rect = paper.getBoundingClientRect();
      var xPct = ((e.clientX - rect.left) / rect.width) * 100 - demo.offsetX;
      var yPct = ((e.clientY - rect.top) / rect.height) * 100 - demo.offsetY;
      moveSeal(clamp(xPct, 4, 96), clamp(yPct, 4, 96));
    });
    function endDrag(e) {
      if (!demo.dragging) return;
      demo.dragging = false;
      try { seal.releasePointerCapture(e.pointerId); } catch (err) {}
    }
    seal.addEventListener('pointerup', endDrag);
    seal.addEventListener('pointercancel', endDrag);

    // 键盘微调（无障碍：方向键移动印章）
    seal.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 5 : 1;
      var dx = 0, dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;
      e.preventDefault();
      moveSeal(clamp(demo.x + dx, 4, 96), clamp(demo.y + dy, 4, 96));
    });

    setMode('single');
    setPreset(0);
  }

  function bindRange(inputId, outputId, handler) {
    var input = doc.getElementById(inputId);
    var output = doc.getElementById(outputId);
    if (!input || !output) return;
    input.addEventListener('input', function () {
      var v = parseInt(input.value, 10);
      output.textContent = handler(v);
      applySealStyle();
      renderReadout();
    });
  }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function setMode(mode) {
    if (MODES.indexOf(mode) === -1) return;
    demo.mode = mode;
    Array.prototype.forEach.call(doc.querySelectorAll('.mode-btn'), function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });

    var seal = doc.getElementById('demo-seal');
    var keywordTag = doc.getElementById('keyword-tag');
    var keywordTarget = doc.getElementById('keyword-target');
    var bindingLabel = doc.getElementById('binding-label');
    var watermarkLayer = doc.getElementById('watermark-layer');

    seal.style.display = mode === 'watermark' ? 'none' : 'block';
    if (keywordTag) keywordTag.hidden = mode !== 'keyword';
    if (keywordTarget) keywordTarget.style.background = mode === 'keyword' ? 'rgba(220, 38, 38, .35)' : '';
    if (bindingLabel) bindingLabel.hidden = mode !== 'binding';

    if (mode === 'binding') moveSeal(94, demo.y);
    if (mode === 'keyword') moveSeal(60, 72);
    if (mode === 'single') moveSeal(62, 66);

    renderWatermark();
    renderDemoHint();
    renderReadout();
  }

  function setPreset(index) {
    var p = PRESETS[index];
    if (!p) return;
    demo.preset = index;
    demo.size = p.size;

    Array.prototype.forEach.call(doc.querySelectorAll('.preset'), function (btn) {
      btn.classList.toggle('active', parseInt(btn.getAttribute('data-preset'), 10) === index);
    });

    var seal = doc.getElementById('demo-seal');
    seal.classList.toggle('shape-oval', p.shape === 'oval');
    seal.classList.toggle('shape-sign', p.shape === 'sign');
    var ink = doc.getElementById('seal-ink');
    ink.innerHTML = '<span class="seal-star">' + p.star + '</span>';

    var sizeRange = doc.getElementById('size-range');
    var sizeValue = doc.getElementById('size-value');
    if (sizeRange) sizeRange.value = p.size;
    if (sizeValue) sizeValue.textContent = p.size + ' mm';

    applySealStyle();
    renderReadout();
  }

  function applySealStyle() {
    var seal = doc.getElementById('demo-seal');
    var basePx = PRESETS[demo.preset].shape === 'sign' ? 92 : 92;
    var px = basePx * (demo.size / 42);
    seal.style.width = clamp(px, 42, 130) + 'px';
    seal.style.height = clamp(px, 42, 130) + 'px';
    var ink = doc.getElementById('seal-ink');
    ink.style.opacity = (demo.opacity / 100).toFixed(2);
    ink.style.transform = 'rotate(' + demo.rotation + 'deg)';
  }

  function moveSeal(xPct, yPct) {
    var seal = doc.getElementById('demo-seal');
    var guideH = doc.getElementById('guide-h');
    var guideV = doc.getElementById('guide-v');

    // 吸附参考线：靠近中线（±2.5%）时吸附
    var snap = 2.5;
    var snapX = Math.abs(xPct - 50) < snap;
    var snapY = Math.abs(yPct - 50) < snap;
    if (snapX) xPct = 50;
    if (snapY) yPct = 50;
    if (guideH) guideH.classList.toggle('show', snapY && demo.mode === 'single');
    if (guideV) guideV.classList.toggle('show', snapX && demo.mode === 'single');

    demo.x = xPct;
    demo.y = yPct;
    seal.style.left = xPct + '%';
    seal.style.top = yPct + '%';
    renderReadout();
  }

  function renderReadout() {
    var el = doc.getElementById('demo-readout');
    if (!el) return;
    // A4 = 210 × 297 mm
    var xMm = (demo.x / 100 * 210).toFixed(1);
    var yMm = (demo.y / 100 * 297).toFixed(1);
    var p = PRESETS[demo.preset];
    var sizeText = demo.size + ' × ' + (p.shape === 'oval' ? Math.round(demo.size * 0.75) : demo.size);
    el.textContent = t('demo.readoutFormat', { size: sizeText, x: xMm, y: yMm });
  }

  function renderDemoHint() {
    var el = doc.getElementById('demo-hint');
    if (!el) return;
    var key = 'demo.hint.' + demo.mode;
    el.setAttribute('data-i18n', key);
    el.textContent = t(key);
  }

  function renderWatermark() {
    var layer = doc.getElementById('watermark-layer');
    if (!layer) return;
    layer.classList.toggle('show', demo.mode === 'watermark');
    if (demo.mode !== 'watermark') return;
    var text = t('demo.watermark.text');
    var html = '';
    for (var row = -1; row < 8; row++) {
      for (var col = -1; col < 4; col++) {
        html += '<span class="watermark-text" style="left:' + (col * 160) + 'px;top:' + (row * 46 + 30) + 'px">' + text + '</span>';
      }
    }
    layer.innerHTML = html;
  }

  // ---------------------------------------------------------------- 截图画廊 + Lightbox
  var availableShots = []; // { index, src, title }

  function initGallery() {
    var cards = doc.querySelectorAll('.gallery-card');
    SCREENSHOT_SLOTS.forEach(function (slot, index) {
      var card = cards[index];
      if (!card) return;
      var img = card.querySelector('.gallery-img');
      var placeholder = card.querySelector('.gallery-placeholder');
      var probe = new Image();
      probe.onload = function () {
        if (img) {
          img.src = slot.path;
          img.hidden = false;
          img.setAttribute('alt', t(slot.titleKey));
          img.addEventListener('click', function () { openLightbox(availableShots.findIndex(function (s) { return s.index === index; })); });
        }
        if (placeholder) placeholder.hidden = true;
        availableShots.push({ index: index, src: slot.path, titleKey: slot.titleKey });
      };
      probe.onerror = function () {
        // 文件不存在：保留占位卡，不显示裂图
        if (img) img.hidden = true;
        if (placeholder) placeholder.hidden = false;
      };
      probe.src = slot.path;
    });
    initLightbox();
  }

  var lightboxIndex = 0;
  function initLightbox() {
    var box = doc.getElementById('lightbox');
    var img = doc.getElementById('lightbox-img');
    var counter = doc.getElementById('lightbox-counter');
    if (!box || !img) return;

    function show(idx) {
      if (!availableShots.length) return;
      lightboxIndex = (idx + availableShots.length) % availableShots.length;
      var shot = availableShots[lightboxIndex];
      img.src = shot.src;
      img.alt = t(shot.titleKey);
      if (counter) counter.textContent = (lightboxIndex + 1) + ' / ' + availableShots.length;
      box.hidden = false;
      doc.body.style.overflow = 'hidden';
    }
    function close() {
      box.hidden = true;
      doc.body.style.overflow = '';
    }

    global.openLightbox = show;
    doc.getElementById('lightbox-close').addEventListener('click', close);
    doc.getElementById('lightbox-prev').addEventListener('click', function () { show(lightboxIndex - 1); });
    doc.getElementById('lightbox-next').addEventListener('click', function () { show(lightboxIndex + 1); });
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    doc.addEventListener('keydown', function (e) {
      if (box.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') show(lightboxIndex - 1);
      if (e.key === 'ArrowRight') show(lightboxIndex + 1);
    });
  }

  function openLightbox(idx) {
    if (typeof global.openLightbox === 'function') global.openLightbox(idx);
  }

  // ---------------------------------------------------------------- OS 推荐 + Releases 对接
  function detectOS() {
    var ua = global.navigator.userAgent || '';
    var uaData = global.navigator.userAgentData;
    var platform = (uaData && uaData.platform) || '';
    if (/win/i.test(platform) || /Windows/i.test(ua)) return 'win';
    if (/mac/i.test(platform) || /Mac/i.test(ua)) {
      var arch = (uaData && uaData.architecture) || '';
      if (/arm/i.test(arch)) return 'macArm';
      return 'macArm'; // 现代 macOS 默认推荐 Apple Silicon，Intel 用户在下载区仍有独立卡片
    }
    return 'generic';
  }

  function renderOsRecommendation() {
    var el = doc.getElementById('os-detected');
    var btn = doc.getElementById('hero-download');
    var os = detectOS();
    var key = 'hero.os.' + os;
    var label = t(key);
    if (btn) {
      var span = btn.querySelector('[data-i18n="hero.ctaDownload"]');
      if (span) { span.textContent = label; span.removeAttribute('data-i18n'); }
      else { btn.textContent = label; }
    }
    if (el) {
      el.textContent = t('hero.osDetected', { os: os === 'win' ? 'Windows x64' : os === 'macArm' ? 'macOS Apple Silicon' : os === 'macIntel' ? 'macOS Intel' : 'StampDesk' });
      el.hidden = false;
    }
  }

  var downloadStatusState = { kind: 'loading', tag: '', published: '' };

  function formatPublishDate(iso) {
    if (!iso) return '—';
    var locale = I18n && I18n.getLang() === 'zh' ? 'zh-CN' : 'en-US';
    return new Date(iso).toLocaleDateString(locale);
  }

  function renderDownloadStatus(text, state) {
    if (state) downloadStatusState = state;
    var el = doc.getElementById('download-status');
    if (el) el.textContent = text;
  }

  // 语言切换时按当前语言重放下载状态（含日期本地化），避免状态文案被清空
  function replayDownloadStatus() {
    var s = downloadStatusState;
    var text;
    if (s.kind === 'ready') {
      text = t('download.status.ready', { tag: s.tag, date: formatPublishDate(s.published) });
    } else if (s.kind === 'fallback') {
      text = t('download.status.fallback');
    } else {
      text = t('download.status.loading');
    }
    var el = doc.getElementById('download-status');
    if (el) el.textContent = text;
  }

  function matchAsset(assets, kind) {
    // Windows：优先 x64 exe（对应 release.yml 的 win-x64），再退回任意 exe
    if (kind === 'win') {
      var winX64 = null, winAny = null;
      for (var w = 0; w < assets.length; w++) {
        var wn = (assets[w].name || '').toLowerCase();
        if (!/\.exe$/.test(wn)) continue;
        if (!winAny) winAny = assets[w];
        if (/x64/.test(wn) && !winX64) winX64 = assets[w];
      }
      return winX64 || winAny;
    }
    for (var i = 0; i < assets.length; i++) {
      var name = (assets[i].name || '').toLowerCase();
      if (kind === 'macArm' && /arm64/.test(name) && /\.dmg$/.test(name)) return assets[i];
      if (kind === 'macIntel' && /x64/.test(name) && /\.dmg$/.test(name)) return assets[i];
      if (kind === 'checksum' && /sha256sums/.test(name)) return assets[i];
    }
    return null;
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    return (bytes / 1024 / 1024).toFixed(1);
  }

  function renderDownloadStatusFallback() {
    renderDownloadStatus(t('download.status.fallback'), { kind: 'fallback', tag: '', published: '' });
  }

  function initReleases() {
    // OS 推荐按钮在拿到直链前先跳转 Releases 页
    renderOsRecommendation();

    var controller = global.AbortController ? new global.AbortController() : null;
    var timeoutId = global.setTimeout(function () { if (controller) controller.abort(); }, 8000);

    global.fetch(RELEASES_API, {
      headers: { 'Accept': 'application/vnd.github+json' },
      signal: controller ? controller.signal : undefined
    })
      .then(function (resp) { if (!resp.ok) throw new Error('HTTP ' + resp.status); return resp.json(); })
      .then(function (data) {
        global.clearTimeout(timeoutId);
        var assets = Array.isArray(data.assets) ? data.assets : [];
        if (!data.tag_name) throw new Error('No release');

        // 版本徽章
        var badge = doc.getElementById('hero-badge');
        if (badge) { badge.textContent = t('hero.badgeFormat', { version: data.tag_name }); badge.removeAttribute('data-i18n'); }

        // 发布日期（保存原始日期，语言切换时按当前语言重新本地化）
        var dateStr = formatPublishDate(data.published_at);
        renderDownloadStatus(t('download.status.ready', { tag: data.tag_name, date: dateStr }), { kind: 'ready', tag: data.tag_name, published: data.published_at || '' });

        // 平台下载卡片
        ['win', 'macArm', 'macIntel'].forEach(function (kind) {
          var asset = matchAsset(assets, kind);
          var card = doc.querySelector('.download-card[data-asset="' + kind + '"]');
          if (!card) return;
          var btn = card.querySelector('.download-btn');
          var sizeEl = card.querySelector('.asset-size');
          if (asset) {
            if (btn) { btn.href = asset.browser_download_url; }
            if (sizeEl && asset.size) sizeEl.textContent = t('download.size', { size: formatSize(asset.size) });
          }
        });

        // 校验文件
        var sum = matchAsset(assets, 'checksum');
        var checksumLink = doc.getElementById('checksum-link');
        if (sum && checksumLink) checksumLink.href = sum.browser_download_url;

        // Hero 主下载按钮直链到当前 OS 资产
        var os = detectOS();
        var heroAsset = matchAsset(assets, os);
        var heroBtn = doc.getElementById('hero-download');
        if (heroAsset && heroBtn) heroBtn.href = heroAsset.browser_download_url;
      })
      .catch(function () {
        global.clearTimeout(timeoutId);
        renderDownloadStatusFallback();
      });
  }

  // ---------------------------------------------------------------- 复制按钮
  function initCopyButtons() {
    Array.prototype.forEach.call(doc.querySelectorAll('.copy-btn'), function (btn) {
      btn.addEventListener('click', function () {
        var text = btn.getAttribute('data-copy') || '';
        function done() {
          var original = t('download.copy');
          btn.textContent = t('download.copied');
          global.setTimeout(function () { btn.textContent = original; }, 1600);
        }
        if (global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
        } else {
          fallbackCopy(text, done);
        }
      });
    });
  }

  function fallbackCopy(text, done) {
    var ta = doc.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    try { doc.execCommand('copy'); done(); } catch (e) {}
    doc.body.removeChild(ta);
  }

  // ---------------------------------------------------------------- 启动
  function boot() {
    if (I18n) I18n.apply();
    initTheme();
    initI18nBridge();
    initNav();
    initTabs();
    initDemo();
    initGallery();
    initReleases();
    initCopyButtons();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
