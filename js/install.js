export function offerInstallation() {
  if (!window.isSecureContext) return;
  const manifest = document.querySelector('link[rel="manifest"]');
  if (!manifest) return;
  if (navigator.serviceWorker) {
    navigator.serviceWorker.register(new URL('service-worker.js', manifest.href), { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch(console.error);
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
