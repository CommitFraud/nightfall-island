import { onlineRoom } from './joincode.js';
import { offerInstallation } from './install.js';

const url = new URL(location.href);
const ua = navigator.userAgent;
const invite = !!onlineRoom(url.pathname)
  || /^#[0-9a-f]{6}$/i.test(url.hash) || new URLSearchParams(url.hash.slice(1)).has('join');
const embedded = /\bwv\b|FBAN|FBAV|FB_IAB|Instagram|TikTok|Snapchat|Line\/|GSA\/|; WebView/i.test(ua)
  || (/iPhone|iPad|iPod/.test(ua) && /AppleWebKit/.test(ua) && !/Safari|CriOS|FxiOS|EdgiOS/.test(ua));

async function launch() {
  offerInstallation();
  try {
    await import('./main.js');
  } catch (error) {
    document.getElementById('loadingText').textContent =
      /WebGL/i.test(error.message)
        ? 'The game could not start WebGL. Check that hardware acceleration is enabled.'
        : 'The game files couldn’t load. Retry, or run the latest Nightfall Island installer.';
    document.querySelector('.loading-bar').hidden = true;
    document.getElementById('retryGame').hidden = false;
    console.error(error);
  }
}

if (invite && embedded) {
  const handoff = document.getElementById('browserHandoff');
  handoff.hidden = false;
  const input = document.getElementById('browserInvite');
  input.value = url.href;
  input.addEventListener('focus', () => input.select());
  if (/Android/i.test(ua)) {
    const chrome = document.getElementById('openChrome');
    chrome.href = `intent://${url.host}${url.pathname}${url.search}${url.hash}#Intent;scheme=${url.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
    chrome.hidden = false;
  }
  document.getElementById('copyBrowserInvite').addEventListener('click', async () => {
    const status = document.getElementById('browserInviteStatus');
    try {
      await navigator.clipboard.writeText(url.href);
      status.textContent = 'Link copied.';
    } catch {
      input.focus();
      input.select();
      status.textContent = document.execCommand?.('copy')
        ? 'Link copied. Paste it into your browser.' : 'Copy the selected link and paste it into your browser.';
    }
  });
} else {
  launch();
}

