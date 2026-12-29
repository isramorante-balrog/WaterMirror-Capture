import { app } from 'electron';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { saveSettings, settings } from './settings';

const args = ['--hidden'];
const linuxFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart', 'zarpa.desktop');
/** Opened by the system at sign-in: no window, only the icon and the shortcuts. */
export const hidden = () => settings().tray && (process.argv.includes('--hidden') || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin));

/** Opening at sign-in is on since 1.4. It is turned on once, and after that the choice of the person stays. */
export function firstTime() {
  if (settings().startupSet) return false;
  saveSettings({ startup: true, startupSet: true });
  return true;
}
export function applyStartup() {
  // A test must not leave its copy of the program registered.
  if (!app.isPackaged || (process.env.ZARPA_DATA_DIR && !process.env.ZARPA_STARTUP)) return;
  const on = settings().startup;
  try {
    if (process.platform === 'linux') {
      if (!on) { rmSync(linuxFile(), { force: true }); return; }
      const exe = process.env.APPIMAGE ?? process.execPath;
      mkdirSync(path.dirname(linuxFile()), { recursive: true });
      writeFileSync(linuxFile(), `[Desktop Entry]\nType=Application\nName=WaterMirror Capture\nExec="${exe.replace(/["\\`$]/g, '\\$&')}" ${args.join(' ')}\nX-GNOME-Autostart-enabled=true\n`);
      return;
    }
    // Written only when it changes: writing it again would undo what was turned off in the Task Manager.
    if (app.getLoginItemSettings({ args }).openAtLogin !== on) app.setLoginItemSettings({ openAtLogin: on, args });
  } catch (e) { console.warn('startup:', e); }
}
