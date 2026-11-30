export function offerInstallation() {
  if (!window.isSecureContext) return;
  const manifest = document.querySelector('link[rel="manifest"]');
  if (!manifest) return;
  if (navigator.serviceWorker) {
    const url = new URL('service-worker.js', manifest.href);
    navigator.serviceWorker.register(url, { updateViaCache: 'none' })
      .then(setupBrowserUpdates).catch(console.error);
  }

  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (installed) return;

  const button = document.getElementById('btnInstall');
  const help = document.getElementById('installHelp');
  const ios = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let prompt;
  button.hidden = false;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event;
    help.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    button.hidden = true;
    help.hidden = true;
  });
  button.addEventListener('click', async () => {
    if (prompt) {
      const install = prompt;
      prompt = null;
      try {
        const { outcome } = await install.prompt();
        if (outcome === 'accepted') {
          button.hidden = true;
          help.hidden = true;
          return;
        }
      } catch {
        // A browser can revoke the prompt. Its menu is still available.
      }
    }
    help.textContent = ios
      ? 'Open Share and choose Add to Home Screen.'
      : 'Open your browser menu and choose Install app or Add to Home Screen if available.';
    help.hidden = false;
  });
}

function setupBrowserUpdates(registration) {
  if (location.pathname !== new URL(registration.scope).pathname) return;
  const workers = navigator.serviceWorker;
  const check = document.getElementById('btnBrowserUpdate');
  const dialog = document.getElementById('browserUpdate');
  const status = document.getElementById('browserUpdateStatus');
  const update = document.getElementById('browserUpdateNow');
  const later = document.getElementById('browserUpdateLater');
  let deferred;
  let busy = false;
  const candidate = () => registration.waiting || registration.installing;
  const canUpdate = () => {
    const game = window.game;
    return !game || (!game.net?.connected && ['menu', 'gameover'].includes(game.director?.state));
  };
  const show = (message, available = false) => {
    if (!dialog.open) dialog.showModal();
    status.textContent = message;
    update.hidden = !available;
  };
  const showAvailable = () => show('A new version is available. Update now to load the latest game files.', true);
  const offer = () => {
    const worker = candidate();
    if (workers.controller && worker && worker !== deferred && !dialog.open && canUpdate()) showAvailable();
  };
  const dismiss = () => {
    deferred = candidate();
    dialog.close();
  };
  later.onclick = dismiss;
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!busy) dismiss();
  });
  check.hidden = false;
  check.onclick = async () => {
    if (!canUpdate()) {
      show('Finish or leave your game before checking for updates.');
      return;
    }
    if (candidate() && workers.controller) {
      showAvailable();
      return;
    }
    show('Checking for updates…');
    try {
      await registration.update();
      if (dialog.open) {
        if (candidate() && workers.controller) showAvailable();
        else show('You’re up to date.');
      }
    } catch {
      if (dialog.open) show('Couldn’t check for updates. Check your connection and try again.');
    }
  };
  update.onclick = async () => {
    const worker = candidate();
    if (!worker || busy) {
      if (!busy) {
        show('The update status changed. Reopening the game…');
        location.reload();
      }
      return;
    }
    busy = update.disabled = later.disabled = true;
    try {
      status.textContent = 'Preparing the new game files…';
      await waitForWorker(worker, ['installed', 'activating', 'activated'], 90000);
      status.textContent = 'Applying update and reopening the game…';
      if (workers.controller !== worker) {
        if (worker.state === 'installed') worker.postMessage('activate-on-launch');
        await waitForWorker(worker, ['activated'], 12000);
      }
      location.reload();
    } catch {
      show('The update couldn’t finish. Try again or keep playing this version.', !!candidate());
    } finally {
      busy = update.disabled = later.disabled = false;
    }
  };

  registration.addEventListener('updatefound', offer);
  offer();
  registration.update().then(offer).catch(() => {});
}

function waitForWorker(worker, states, limit) {
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', onChange);
      if (error) reject(error);
      else resolve();
    };
    const onChange = () => {
      if (states.includes(worker.state)) finish();
      else if (worker.state === 'redundant') finish(new Error('Update discarded'));
    };
    const timer = setTimeout(() => finish(new Error('Update timed out')), limit);
    worker.addEventListener('statechange', onChange);
    onChange();
  });
}
