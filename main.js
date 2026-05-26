'use strict';

const { app, BrowserWindow, ipcMain, powerSaveBlocker, nativeTheme } = require('electron');
const path    = require('path');
const { execFile } = require('child_process');

// ── State ────────────────────────────────────────────────────────
let win            = null;
let powerSaveId    = null;
let jiggleTimer    = null;
let jiggleInterval = 10_000; // ms

// ── Mouse jiggler ────────────────────────────────────────────────
//   Moves the cursor 1px right then back — imperceptible but resets
//   the OS idle timer, keeping Teams/WebEx status green.

function jiggleMouse() {
  if (process.platform === 'win32') {
    // Use System.Windows.Forms via PowerShell — no native addon needed
    const cmd =
      'Add-Type -AssemblyName System.Windows.Forms; ' +
      '$p = [System.Windows.Forms.Cursor]::Position; ' +
      '[System.Windows.Forms.Cursor]::Position = ' +
        'New-Object System.Drawing.Point(($p.X + 1), $p.Y); ' +
      'Start-Sleep -Milliseconds 50; ' +
      '[System.Windows.Forms.Cursor]::Position = $p';

    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd],
      { windowsHide: true },
      (err) => { if (err) console.error('[jiggle] PowerShell error:', err.message); }
    );
  } else if (process.platform === 'darwin') {
    // macOS: AppleScript mouse warp
    const script =
      'tell application "System Events"\n' +
      '  set {x, y} to get the position of the mouse\n' +
      '  set position of the mouse to {x + 1, y}\n' +
      '  delay 0.05\n' +
      '  set position of the mouse to {x, y}\n' +
      'end tell';
    execFile('osascript', ['-e', script], (err) => {
      if (err) console.error('[jiggle] osascript error:', err.message);
    });
  }
  // Notify renderer so it can show a "last jiggled" tick
  win?.webContents.send('ka:tick', Date.now());
}

// ── IPC handlers ─────────────────────────────────────────────────

ipcMain.handle('ka:start', (_e, opts = {}) => {
  const { interval = 10, usePowerSave = true, useMouseJiggle = true } = opts;
  jiggleInterval = interval * 1000;

  if (usePowerSave && powerSaveId === null) {
    powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
  }

  if (useMouseJiggle) {
    jiggleMouse();                                      // immediate first jiggle
    jiggleTimer = setInterval(jiggleMouse, jiggleInterval);
  }

  return { ok: true, powerSaveId };
});

ipcMain.handle('ka:stop', () => {
  if (jiggleTimer)    { clearInterval(jiggleTimer); jiggleTimer = null; }
  if (powerSaveId !== null) {
    powerSaveBlocker.stop(powerSaveId);
    powerSaveId = null;
  }
  return { ok: true };
});

ipcMain.handle('ka:update-interval', (_e, interval) => {
  jiggleInterval = interval * 1000;
  if (jiggleTimer) {
    clearInterval(jiggleTimer);
    jiggleTimer = setInterval(jiggleMouse, jiggleInterval);
  }
});

// Window controls
ipcMain.on('window:minimize', () => win?.minimize());
ipcMain.on('window:close',    () => win?.close());

// Theme sync — keeps custom title bar overlay colour in step
ipcMain.on('window:set-theme', (_e, theme) => {
  try {
    win?.setTitleBarOverlay({
      color:       theme === 'dark' ? '#1c1c1e' : '#f5f5f7',
      symbolColor: theme === 'dark' ? '#98989d' : '#6e6e73',
      height: 40,
    });
  } catch { /* not supported on this platform */ }
});

// ── Window ───────────────────────────────────────────────────────

function createWindow() {
  const isDark = nativeTheme.shouldUseDarkColors;

  win = new BrowserWindow({
    width:     500,
    height:    810,
    minWidth:  420,
    minHeight: 640,
    center:    true,
    show:      false,
    // Frameless with native overlay controls — clean look on Win 11
    titleBarStyle:   'hidden',
    titleBarOverlay: {
      color:       isDark ? '#1c1c1e' : '#f5f5f7',
      symbolColor: isDark ? '#98989d' : '#6e6e73',
      height: 40,
    },
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
    },
  });

  win.loadFile('index.html');

  win.once('ready-to-show', () => win.show());

  win.on('closed', () => {
    // Clean up if window closes while active
    if (jiggleTimer)        { clearInterval(jiggleTimer); jiggleTimer = null; }
    if (powerSaveId !== null) {
      powerSaveBlocker.stop(powerSaveId);
      powerSaveId = null;
    }
    win = null;
  });
}

// ── App lifecycle ────────────────────────────────────────────────

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
