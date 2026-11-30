// "Update available" prompt. With start.bat + Python the game can install the
// update itself; otherwise it links to the download.
import './offline-assets.js';

const $ = (id) => document.getElementById(id);

const newer = (a, b) => {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
};

async function getJson(url, options) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000), ...options });
  return { ok: r.ok, body: await r.json() };
}

export const updateState = { available: false, current: '' };

export async function checkForUpdate(installIfIdle = () => false) {
  const loadedVersion = window.nightfallRelease.version;
  $('versionLine').textContent = `Game version ${loadedVersion}`;
  let info = null;
  let download = '';
  try {
    const r = await getJson('api/update');
    if (r.ok) info = r.body;
  } catch { /* no Python server */ }
  if (!info) {
    try {
      const current = (await (await fetch('VERSION', { cache: 'no-store' })).text()).trim();
      const { manifest } = (await getJson('update.json')).body;
      if (manifest?.startsWith('https://')) {
        const m = (await getJson(manifest)).body;
        info = { current, latest: m.version, notes: m.notes, available: newer(m.version, current) };
        download = new URL(m.url, manifest).href;
        if (!download.startsWith('https://')) download = '';
      } else info = { current, available: false };
    } catch { return; } // offline: never block playing
  }
  updateState.current = info.current;
  updateState.available = !!info.available;
  if (info.current && info.current !== loadedVersion) {
    $('versionLine').textContent = `Game version ${loadedVersion} · Server ${info.current}`;
  }
  if (!info.available) return;

  $('updateBox').hidden = false;
  $('updateText').textContent = `Version ${info.latest} is out (you have ${info.current}).`;
  $('updateNotes').textContent = info.notes || '';
  const button = $('btnUpdate');
  if (button.disabled) return;
  if (download) {
    button.textContent = 'Download update';
    button.onclick = () => window.open(download, '_blank', 'noopener');
    $('updateMsg').textContent = 'Unzip it over your game folder, then run start.bat again.';
    return;
  }
  button.textContent = 'Update now';
  button.onclick = async () => {
    button.disabled = true;
    $('updateMsg').textContent = 'Downloading and installing…';
    try {
      const r = await getJson('api/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(r.body.error || 'The update failed.');
      $('updateMsg').textContent = `Installed ${r.body.version}. Restarting…`;
      // wait for the game's server to come back, then reload with the new files
      for (let i = 0; i < 60; i++) {
        await new Promise((done) => setTimeout(done, 1000));
        try {
          const back = await getJson('api/launcher');
          if (back.ok && back.body.version === r.body.version) { location.reload(); return; }
        } catch { /* still restarting */ }
      }
      $('updateMsg').textContent = 'Installed. Close the game window and run start.bat again.';
    } catch (error) {
      button.disabled = false;
      $('updateMsg').textContent = error.message;
    }
  };
  if (installIfIdle()) await button.onclick();
}
