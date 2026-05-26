'use strict';

// ── Detect context ───────────────────────────────────────────────
const IS_ELECTRON = typeof window.electronAPI !== 'undefined';

// ── Theme ────────────────────────────────────────────────────────

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  // Sync the native Electron title bar colour
  if (IS_ELECTRON) window.electronAPI.setTheme(theme);
}

function initTheme() {
  const saved = localStorage.getItem('ka-theme');
  const sys   = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(saved ?? sys);

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
    if (!localStorage.getItem('ka-theme')) applyTheme(e.matches ? 'dark' : 'light');
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    const cur  = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    localStorage.setItem('ka-theme', next);
  });
}

// ── Slider fill ──────────────────────────────────────────────────

function updateSliderFill(slider) {
  const pct = ((+slider.value - +slider.min) / (+slider.max - +slider.min)) * 100;
  slider.style.setProperty('--pct', pct + '%');
}

// ── Pill builder ─────────────────────────────────────────────────

function makePill(id, icon, label, selected, onClick) {
  const btn = document.createElement('button');
  btn.className = 'pill' + (selected ? ' selected' : '');
  btn.id = id;
  btn.innerHTML = `${icon}<span>${label}</span>`;
  btn.addEventListener('click', onClick);
  return btn;
}

const ICONS = {
  mouse:     `<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><rect x="7" y="2" width="10" height="16" rx="5" stroke="currentColor" stroke-width="1.75"/><path d="M12 2v7" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/><circle cx="12" cy="20" r="2" fill="currentColor"/></svg>`,
  powerSave: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M12 2a5 5 0 0 1 5 5v3H7V7a5 5 0 0 1 5-5z" stroke="currentColor" stroke-width="1.75"/><rect x="3" y="10" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.75"/></svg>`,
  wakeLock:  `<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M12 2a5 5 0 0 1 5 5v3H7V7a5 5 0 0 1 5-5z" stroke="currentColor" stroke-width="1.75"/><rect x="3" y="10" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.75"/></svg>`,
  audio:     `<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M11 5L6 9H2v6h4l5 4V5z" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>`,
};

// ── KeepAlive ────────────────────────────────────────────────────

class KeepAlive {
  constructor() {
    this.active      = false;
    this.wakeLock    = null;
    this.audioCtx    = null;
    this.audioSrc    = null;
    this.startTime   = null;
    this.uptimeTick  = null;
    this.rafHandle   = null;
    this.interval    = 10;

    // Defaults differ by context
    this.useMouseJiggle = IS_ELECTRON;
    this.usePowerSave   = IS_ELECTRON;
    this.useWakeLock    = !IS_ELECTRON;
    this.useAudio       = true;

    this._bindUI();
    this._buildMethodPills();
    this._buildInfoList();
    this._restoreSettings();

    if (IS_ELECTRON) {
      // Flash the ring each time the main process confirms a real jiggle
      window.electronAPI.onTick(() => this._flashTick());
    }
  }

  // ── UI setup ───────────────────────────────────────────────────

  _bindUI() {
    this.btnToggle  = document.getElementById('toggleBtn');
    this.lblToggle  = document.getElementById('toggleLabel');
    this.lblStatus  = document.getElementById('statusLabel');
    this.ring       = document.getElementById('statusRing');
    this.dot1       = document.getElementById('stat1Dot');
    this.dot2       = document.getElementById('stat2Dot');
    this.val1       = document.getElementById('stat1Value');
    this.val2       = document.getElementById('stat2Value');
    this.lbl1       = document.getElementById('stat1Label');
    this.lbl2       = document.getElementById('stat2Label');
    this.valUptime  = document.getElementById('uptime');
    this.slider     = document.getElementById('intervalSlider');
    this.sliderVal  = document.getElementById('intervalValue');
    this.infoToggle = document.getElementById('infoToggle');
    this.infoBody   = document.getElementById('infoBody');

    // Stat labels differ by mode
    if (IS_ELECTRON) {
      this.lbl1.textContent = 'Mouse Jiggle';
      this.lbl2.textContent = 'Power Save';
    } else {
      this.lbl1.textContent = 'Wake Lock';
      this.lbl2.textContent = 'Audio';
    }

    this.btnToggle.addEventListener('click', () => this.toggle());

    this.slider.addEventListener('input', () => {
      this.interval = +this.slider.value;
      this.sliderVal.textContent = `${this.interval}s`;
      updateSliderFill(this.slider);
      this._saveSettings();
      this._updateJiggleSpeed();
      if (this.active && IS_ELECTRON) {
        window.electronAPI.updateInterval(this.interval);
      }
    });

    this.infoToggle.addEventListener('click', () => {
      const open = this.infoToggle.getAttribute('aria-expanded') === 'true';
      this.infoToggle.setAttribute('aria-expanded', String(!open));
      this.infoBody.classList.toggle('open', !open);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.active && this.useWakeLock) {
        this._acquireWakeLock();
      }
    });
  }

  _buildMethodPills() {
    const container = document.getElementById('methodPills');
    container.innerHTML = '';

    if (IS_ELECTRON) {
      container.appendChild(makePill('pillMouse', ICONS.mouse, 'Mouse Jiggle', this.useMouseJiggle, () => {
        this.useMouseJiggle = !this.useMouseJiggle;
        document.getElementById('pillMouse').classList.toggle('selected', this.useMouseJiggle);
        this._saveSettings();
      }));
      container.appendChild(makePill('pillPowerSave', ICONS.powerSave, 'Power Save', this.usePowerSave, () => {
        this.usePowerSave = !this.usePowerSave;
        document.getElementById('pillPowerSave').classList.toggle('selected', this.usePowerSave);
        this._saveSettings();
      }));
      container.appendChild(makePill('pillAudio', ICONS.audio, 'Silent Audio', this.useAudio, () => {
        this.useAudio = !this.useAudio;
        document.getElementById('pillAudio').classList.toggle('selected', this.useAudio);
        this._saveSettings();
      }));
    } else {
      container.appendChild(makePill('pillWakeLock', ICONS.wakeLock, 'Wake Lock', this.useWakeLock, () => {
        this.useWakeLock = !this.useWakeLock;
        document.getElementById('pillWakeLock').classList.toggle('selected', this.useWakeLock);
        this._saveSettings();
      }));
      container.appendChild(makePill('pillAudio', ICONS.audio, 'Silent Audio', this.useAudio, () => {
        this.useAudio = !this.useAudio;
        document.getElementById('pillAudio').classList.toggle('selected', this.useAudio);
        this._saveSettings();
      }));
    }
  }

  _buildInfoList() {
    const list = document.getElementById('infoList');
    const note = document.getElementById('infoNote');

    if (IS_ELECTRON) {
      list.innerHTML = `
        <li><strong>Mouse Jiggle</strong> — Moves the real system cursor ±1 pixel on a timer via PowerShell. Resets the OS idle counter — the same thing Teams &amp; WebEx check.</li>
        <li><strong>Power Save Blocker</strong> — Tells Windows directly to keep the display and system awake. More reliable than the browser Wake Lock API.</li>
        <li><strong>Silent Audio</strong> — Plays an inaudible tone. Acts as a secondary keep-alive for apps that monitor audio activity.</li>
      `;
      note.textContent = '';
    } else {
      list.innerHTML = `
        <li><strong>Wake Lock API</strong> — Asks the browser to keep the screen from sleeping. Supported in Chrome, Edge, and Safari.</li>
        <li><strong>Silent Audio</strong> — Plays an inaudible tone using the Web Audio API. Some systems treat active audio as user activity.</li>
        <li><strong>Teams &amp; WebEx</strong> — These apps check OS-level idle time. For real mouse jiggling, run the Electron desktop app instead.</li>
      `;
      if (!('wakeLock' in navigator)) {
        note.textContent = 'Wake Lock is not supported in this browser. Try Chrome or Edge for the best experience.';
      }
    }
  }

  // ── Settings persistence ───────────────────────────────────────

  _saveSettings() {
    localStorage.setItem('ka-settings', JSON.stringify({
      interval:       this.interval,
      useMouseJiggle: this.useMouseJiggle,
      usePowerSave:   this.usePowerSave,
      useWakeLock:    this.useWakeLock,
      useAudio:       this.useAudio,
    }));
  }

  _restoreSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('ka-settings') ?? '{}');
      if (s.interval != null)                        this.interval       = s.interval;
      if (IS_ELECTRON && s.useMouseJiggle != null)   this.useMouseJiggle = s.useMouseJiggle;
      if (IS_ELECTRON && s.usePowerSave   != null)   this.usePowerSave   = s.usePowerSave;
      if (!IS_ELECTRON && s.useWakeLock   != null)   this.useWakeLock    = s.useWakeLock;
      if (s.useAudio != null)                        this.useAudio       = s.useAudio;
    } catch { /* ignore */ }

    this.slider.value           = this.interval;
    this.sliderVal.textContent  = `${this.interval}s`;
    updateSliderFill(this.slider);
    this._updateJiggleSpeed();

    // Sync pill states after restoring settings
    if (IS_ELECTRON) {
      document.getElementById('pillMouse')?.classList.toggle('selected', this.useMouseJiggle);
      document.getElementById('pillPowerSave')?.classList.toggle('selected', this.usePowerSave);
    } else {
      document.getElementById('pillWakeLock')?.classList.toggle('selected', this.useWakeLock);
    }
    document.getElementById('pillAudio')?.classList.toggle('selected', this.useAudio);
  }

  // ── Toggle ─────────────────────────────────────────────────────

  async toggle() {
    if (this.active) await this._deactivate();
    else             await this._activate();
  }

  async _activate() {
    this.active    = true;
    this.startTime = Date.now();

    if (IS_ELECTRON) {
      await window.electronAPI.start({
        interval:       this.interval,
        useMouseJiggle: this.useMouseJiggle,
        usePowerSave:   this.usePowerSave,
      });
      // Stat 1 = Mouse Jiggle, Stat 2 = Power Save
      this._setStat(this.dot1, this.val1, this.useMouseJiggle, 'Active', 'Skipped');
      this._setStat(this.dot2, this.val2, this.usePowerSave,   'Active', 'Skipped');
    } else {
      if (this.useWakeLock) await this._acquireWakeLock();
    }

    if (this.useAudio) this._startAudio();
    this._startRaf();

    this.uptimeTick = setInterval(() => this._tickUptime(), 1000);
    this._renderUI();
  }

  async _deactivate() {
    this.active = false;

    if (IS_ELECTRON) {
      await window.electronAPI.stop();
      window.electronAPI.offTick();
      window.electronAPI.onTick(() => this._flashTick()); // re-register for next session
    } else {
      await this._releaseWakeLock();
    }

    this._stopAudio();
    this._stopRaf();
    clearInterval(this.uptimeTick);
    this.uptimeTick = null;
    this._renderUI();
  }

  // ── Browser: Wake Lock ─────────────────────────────────────────

  async _acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this._setStat(this.dot1, this.val1, false, 'Acquired', 'Off');
        if (this.active && this.useWakeLock) this._acquireWakeLock();
      });
      this._setStat(this.dot1, this.val1, true, 'Acquired', 'Off');
    } catch {
      this._setStat(this.dot1, this.val1, false, 'Failed', 'Off');
    }
  }

  async _releaseWakeLock() {
    if (this.wakeLock) {
      try { await this.wakeLock.release(); } catch { /* ignore */ }
      this.wakeLock = null;
    }
    this._setStat(this.dot1, this.val1, false, 'Acquired', 'Off');
  }

  // ── Silent Audio ───────────────────────────────────────────────

  _startAudio() {
    try {
      this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const buf = this.audioCtx.createBuffer(1, this.audioCtx.sampleRate, this.audioCtx.sampleRate);
      this.audioSrc = this.audioCtx.createBufferSource();
      this.audioSrc.buffer = buf;
      this.audioSrc.loop = true;
      this.audioSrc.connect(this.audioCtx.destination);
      this.audioSrc.start(0);
      if (!IS_ELECTRON) this._setStat(this.dot2, this.val2, true, 'Playing', 'Off');
    } catch {
      if (!IS_ELECTRON) this._setStat(this.dot2, this.val2, false, 'Unavailable', 'Off');
    }
  }

  _stopAudio() {
    try { this.audioSrc?.stop(); } catch { /* ignore */ }
    try { this.audioCtx?.close(); } catch { /* ignore */ }
    this.audioSrc = null;
    this.audioCtx = null;
    if (!IS_ELECTRON) this._setStat(this.dot2, this.val2, false, 'Off', 'Off');
  }

  // ── rAF keep-alive ─────────────────────────────────────────────

  _startRaf() {
    const tick = () => { if (this.active) this.rafHandle = requestAnimationFrame(tick); };
    this.rafHandle = requestAnimationFrame(tick);
  }

  _stopRaf() {
    if (this.rafHandle != null) { cancelAnimationFrame(this.rafHandle); this.rafHandle = null; }
  }

  // ── Uptime ─────────────────────────────────────────────────────

  _tickUptime() {
    const sec = Math.floor((Date.now() - this.startTime) / 1000);
    const h   = Math.floor(sec / 3600);
    const m   = Math.floor((sec % 3600) / 60);
    const s   = sec % 60;
    const pad = n => String(n).padStart(2, '0');
    this.valUptime.textContent = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  // ── Jiggle tick flash (Electron) ────────────────────────────────

  _flashTick() {
    this.ring.classList.add('tick-flash');
    setTimeout(() => this.ring.classList.remove('tick-flash'), 300);
  }

  // ── Jiggle speed ───────────────────────────────────────────────

  _updateJiggleSpeed() {
    this.ring.classList.remove('fast-jiggle', 'slow-jiggle');
    if (this.interval <= 5)  this.ring.classList.add('fast-jiggle');
    if (this.interval >= 30) this.ring.classList.add('slow-jiggle');
  }

  // ── UI helpers ─────────────────────────────────────────────────

  _renderUI() {
    const on = this.active;
    this.lblToggle.textContent = on ? 'Deactivate' : 'Activate';
    this.btnToggle.classList.toggle('is-active', on);
    this.lblStatus.textContent = on ? 'Active' : 'Inactive';
    this.lblStatus.classList.toggle('active-label', on);
    this.ring.classList.toggle('active', on);

    if (!on) {
      this._setStat(this.dot1, this.val1, false, '', 'Off');
      this._setStat(this.dot2, this.val2, false, '', 'Off');
      this.valUptime.textContent = '0:00';
    }
  }

  _setStat(dot, valEl, on, onText, offText) {
    dot.classList.toggle('on', on);
    valEl.classList.toggle('on', on);
    valEl.textContent = on ? onText : offText;
  }
}

// ── Boot ─────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  if (IS_ELECTRON) document.body.classList.add('is-electron');
  initTheme();
  window._ka = new KeepAlive();

  const verbs = [
    'scroll', 'nap', 'snack', 'vibe', 'spiral', 'plot', 'shop',
    'cry', 'thrive', 'scheme', 'rot', 'manifest', 'slay', 'lurk',
    'snooze', 'gossip', 'doomscroll', 'exist', 'cook', 'stan',
  ];
  document.getElementById('cheekyVerb').textContent =
    verbs[Math.floor(Math.random() * verbs.length)];
});
