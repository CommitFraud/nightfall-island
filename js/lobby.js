// Multiplayer menus. On your own game page: "Host a game" or "Join with a
// code". On a host's page (where the world is played): enter the world.
import { decodeCode, onlineCode, onlineRoom } from './joincode.js';
import { serverInfo } from './multiplayer.js';
import { updateState, checkForUpdate } from './update.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(`nightfall.${k}`) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(`nightfall.${k}`, v); } catch { /* ignore */ } }
};

// Where to go when leaving: only ever this computer's own game page.
const safeBack = (url) => (url === `${location.origin}/` || /^http:\/\/(localhost|127\.0\.0\.1):\d+\/$/.test(url) ? url : '');

export class Lobby {
  // net: Multiplayer. ui: { showPage, openMenu, isRunning, onEnter(), onLeft() }
  constructor(net, ui) {
    this.net = net;
    this.ui = ui;
    this.host = null;     // set when this page is a hosted world
    this.canHost = false; // set when start.bat found Python
    this.codes = [];
    const hash = new URLSearchParams(location.hash.slice(1));
    this.roomId = onlineRoom(location.pathname);
    this.inviteSecret = this.roomId || (/^#[0-9a-f]{6}$/i.test(location.hash) ? location.hash.slice(1).toLowerCase() : '');
    this.code = hash.get('join') || store.get('code');
    this.back = safeBack(hash.get('back') || '');
    this.autoName = hash.get('name') || '';
    this.expectedVersion = hash.get('version') || '';
    this.auto = hash.has('join') && !!this.autoName;

    $('btnMulti').addEventListener('click', () => this.openMulti());
    $('btnBack4').addEventListener('click', () => ui.showPage('main'));
    $('hostForm').addEventListener('submit', (e) => { e.preventDefault(); this.startHosting(); });
    $('codeForm').addEventListener('submit', (e) => { e.preventDefault(); this.joinWithCode(); });
    $('joinBox').addEventListener('submit', (e) => { e.preventDefault(); this.joinHere(); });
    $('hostWorld').addEventListener('change', () => { $('hostNew').hidden = $('hostWorld').value !== ''; });
    $('btnLeave').addEventListener('click', () => this.leave());
    $('inviteNetwork').addEventListener('change', () => this.showInvite());
    $('inviteLink').addEventListener('focus', () => $('inviteLink').select());
    $('btnCopy').addEventListener('click', () => this.copyInvite());
    net.onClosed = (reason) => this.leave(reason);
    net.onLobby = (session, previous) => {
      this.refreshMain();
      ui.onSession(session, previous);
    };
    net.onStartDenied = () => {
      ui.returnToLobby();
      $('lockMsg').textContent = 'A player is still getting ready.';
    };
  }

  async start() {
    this.host = await serverInfo();
    if (!this.host && !location.hostname.endsWith('.github.io')) {
      checkForUpdate();
      window.addEventListener('online', () => checkForUpdate(this.ui.canInstallUpdate));
    }
    if (this.host) {
      $('joinName').value = this.autoName || store.get('name');
      $('joinCode').value = this.code;
      $('joinCode').hidden = !!this.inviteSecret;
      this.ui.showPage('main');
      if (this.auto) await this.joinHere();
    }
  }

  // --- your own game page -----------------------------------------------
  async openMulti() {
    this.ui.showPage('multi');
    $('multiName').value = $('multiName').value || store.get('name');
    $('multiMsg').textContent = '';
    let info = null;
    try {
      const r = await fetch('api/launcher', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (r.ok) info = await r.json();
    } catch { /* plain file server: joining still works */ }
    this.canHost = !!info?.launcher;
    this.online = info?.online ?? location.protocol === 'https:';
    $('codeInput').placeholder = this.online ? '7-character room code' : 'XXXXX-XXXXX-XXXXX';
    $('btnHost').disabled = !this.canHost;
    $('hostHelp').textContent = this.canHost
      ? (this.online ? 'Create a room and share its link. Friends can join from anywhere.'
        : 'Share the invite link with friends on your network. Keep the game window open while they play.')
      : (this.online ? 'The online server is unavailable. Reconnect and open Multiplayer again.'
        : 'Hosting needs Python. Install it from python.org (tick “Add to PATH”), then run start.bat again.');
    const list = $('hostWorld');
    list.textContent = '';
    for (const name of info?.worlds || []) list.add(new Option(name, name));
    list.add(new Option('New world…', ''));
    list.hidden = this.online;
    const last = store.get('world');
    if (info?.worlds?.includes(last)) list.value = last;
    $('hostNew').hidden = list.value !== '';
  }

  name() {
    if (updateState.available) {
      $('multiMsg').textContent = 'Update the game first (main menu), so everyone plays the same version.';
      return '';
    }
    const name = $('multiName').value.trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-z0-9 _-]{1,16}$/.test(name)) {
      $('multiMsg').textContent = 'Type your name first (letters and numbers, up to 16).';
      $('multiName').focus();
      return '';
    }
    store.set('name', name);
    return name;
  }

  goTo(address, code, name, version = '') {
    const destination = new URL(address);
    const params = new URLSearchParams({ join: code, name, back: `${location.origin}/` });
    if (version) params.set('version', version);
    destination.hash = params;
    location.href = destination.href;
  }

  async startHosting() {
    const button = $('btnHost');
    if (button.disabled) return;
    const name = this.name();
    if (!name) return;
    const world = ($('hostWorld').value || $('hostNew').value.trim() || 'My World').replace(/\s+/g, ' ');
    button.disabled = true;
    $('multiMsg').textContent = 'Opening your world…';
    try {
      const r = await fetch('api/host', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ world })
      });
      const reply = await r.json();
      if (!r.ok) throw new Error(reply.error || 'Could not host.');
      store.set('world', reply.world);
      if (reply.roomUrl) {
        const room = new URL(reply.roomUrl);
        const id = onlineRoom(room.pathname);
        if (room.origin !== location.origin || !id) throw new Error('The online room URL is invalid.');
        room.pathname = `/${id}/`;
        this.goTo(room.href, id, name);
        return;
      }
      this.goTo(`http://${reply.hostAddress || 'localhost'}:${reply.port}`, reply.localCode || reply.codes[0].code, name);
    } catch (error) {
      $('multiMsg').textContent = error.message || 'Could not reach the game window. Is start.bat still open?';
    } finally {
      button.disabled = !this.canHost;
    }
  }

  joinWithCode() {
    const name = this.name();
    if (!name) return;
    if (this.online) {
      if (!navigator.onLine) {
        $('multiMsg').textContent = 'Reconnect to the internet to join a room.';
        return;
      }
      const code = onlineCode($('codeInput').value);
      if (!code) {
        $('multiMsg').textContent = 'Enter the 7-character room code.';
        return;
      }
      this.goTo(`${location.origin}/${code}/`, code, name);
      return;
    }
    const target = decodeCode($('codeInput').value);
    if (!target) {
      $('multiMsg').textContent = 'That code doesn’t look right. It has 15 letters and numbers.';
      return;
    }
    $('multiMsg').textContent = 'Opening the host’s game…';
    const origin = `http://${target.address}:${target.port}`;
    this.goTo(origin, target.code, name, updateState.current);
  }

  // --- a hosted world's page ----------------------------------------------
  async joinHere() {
    if ($('btnJoin').disabled) return;
    const name = $('joinName').value.trim();
    const target = decodeCode($('joinCode').value, { allowAnyAddress: true });
    if (!name) { $('joinMsg').textContent = 'Type a name first.'; return; }
    const secret = this.inviteSecret || target?.secret;
    if (!secret) { $('joinMsg').textContent = 'Type the join code for this world.'; return; }
    if (this.expectedVersion && this.host.version && this.host.version !== this.expectedVersion) {
      $('joinMsg').textContent = `The host has version ${this.host.version} and you have ${this.expectedVersion}. Restart and update the older copy, then try again.`;
      return;
    }
    $('btnJoin').disabled = true;
    $('joinMsg').textContent = 'Joining…';
    try {
      await this.net.join(name, secret);
      store.set('name', name);
      if (target && !this.inviteSecret) store.set('code', target.code);
      this.codes = this.net.codes.filter(({ address }) => !address.startsWith('127.'));
      $('inviteNetwork').replaceChildren(...this.codes.map(({ address }, i) =>
        new Option(`${address}:${location.port}`, i)));
      $('inviteNetwork').hidden = this.codes.length < 2;
      this.showInvite();
      if (location.hash && (this.roomId || !this.inviteSecret)) history.replaceState(null, '', location.pathname);
      this.ui.onEnter();
      $('joinMsg').textContent = '';
    } catch (error) {
      $('joinMsg').textContent = error.message;
    }
    $('btnJoin').disabled = false;
    this.ui.showPage('main');
  }

  showInvite() {
    const online = this.net.publicInvite;
    const invite = this.codes[$('inviteNetwork').selectedIndex];
    $('inviteDetails').hidden = !online && !invite;
    $('inviteHeading').textContent = online ? 'Invite anyone with this link' : 'Invite friends on your network';
    $('inviteStatus').textContent = online || invite ? '' : 'No LAN address is available. Connect to your network and reopen the world.';
    if (online) {
      $('inviteCode').textContent = this.roomId;
      $('inviteLink').value = online;
      $('inviteLink').scrollLeft = 0;
      return;
    }
    if (!invite) return;
    $('inviteCode').textContent = invite.code;
    const secret = decodeCode(invite.code, { allowAnyAddress: true }).secret;
    $('inviteLink').value = `http://${invite.address}:${location.port}/#${secret}`;
    $('inviteLink').scrollLeft = 0;
  }

  async copyInvite() {
    const link = $('inviteLink');
    try {
      await navigator.clipboard.writeText(link.value);
      $('inviteStatus').textContent = 'Invite link copied.';
    } catch {
      link.focus();
      link.select();
      $('inviteStatus').textContent = document.execCommand?.('copy')
        ? 'Invite link copied.' : 'Copy the selected invite link.';
    }
  }

  async leave(message = '') {
    this.net.leave();
    this.ui.onLeft();
    if (this.back && !message) { location.href = this.back; return; }
    this.host = (await serverInfo()) || this.host;
    this.ui.openMenu();
    $('joinMsg').textContent = message;
  }

  // Show the right buttons each time the main menu appears.
  refreshMain() {
    $('btnMulti').hidden = !!this.host || this.ui.isRunning();
    if (!this.host) {
      $('joinBox').hidden = true;
      $('inviteBox').hidden = true;
      $('stageBox').hidden = true;
      $('btnLeave').hidden = true;
      return;
    }
    const inWorld = this.net.connected;
    const ended = this.host.ended;
    $('btnRoomExit').hidden = !ended;
    $('btnRoomExit').href = this.back || location.origin + '/';
    $('joinBox').hidden = inWorld;
    for (const id of ['joinName', 'btnJoin']) $(id).hidden = !!ended;
    $('joinCode').hidden = !!ended || !!this.inviteSecret;
    if (ended) $('joinMsg').textContent = 'This run has ended. Use a new invite to play again.';
    $('btnPlay').hidden = !inWorld;
    $('btnPlay').textContent = this.ui.isRunning() ? 'Resume' : 'Enter world';
    $('btnLeave').hidden = !inWorld;
    for (const id of ['btnDaily', 'dailyInfo', 'btnLoadout', 'btnRestart']) $(id).hidden = true;
    $('joinTitle').textContent = `World “${this.host.world}” · ${this.host.players}/${this.host.max} connected`;
    $('inviteBox').hidden = !inWorld;
    const session = this.net.session;
    const waiting = inWorld && !session?.started;
    $('stageBox').hidden = !waiting;
    $('btnPlay').disabled = waiting && !session;
    if (!waiting || !session) return;
    const host = session.host === this.net.id;
    const allReady = session.players.every((p) => p.id === session.host || p.ready);
    $('btnPlay').textContent = host ? 'Start game' : 'Ready up';
    $('btnPlay').disabled = host && !allReady;
    $('stagePlayers').replaceChildren(...session.players.map((p) => {
      const row = document.createElement('li');
      const status = p.id === session.host ? 'Host' : p.ready ? 'Ready' : 'Getting ready';
      row.textContent = `${p.name} · ${status}`;
      return row;
    }));
    $('stageStatus').textContent = host
      ? (allReady ? 'Share the invite or start when your group is here.' : 'Waiting for everyone to ready up.')
      : 'Ready up when you’re ready for the host to start.';
  }
}
