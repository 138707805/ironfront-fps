import { APP_VERSION } from './version';
import type { Mode } from './core/mode';
import { Game } from './game';
import { TAGLINE } from './story';

declare global {
  interface Window {
    __IRONFRONT__?: { getState: Game['getState']; perf: Game['perf']; startMatch: (mode?: Mode) => void; debug: Game['debug']; titleState: Game['title']['state']; mp: Pick<Game['mp'], 'open' | 'close' | 'create' | 'join' | 'leave' | 'state'>; mpDebug: Game['mp']['debug'] };
  }
}

document.getElementById('version')!.textContent = `v${APP_VERSION}`;
document.getElementById('tagline')!.textContent = TAGLINE;
try {
  const game = new Game(document.getElementById('view') as HTMLCanvasElement);
  const { mp } = game;
  window.__IRONFRONT__ = { getState: () => game.getState(), perf: () => game.perf(), startMatch: (mode) => game.debug.startMatch(mode), debug: game.debug, titleState: () => game.title.state(), mp: { open: () => mp.open(), close: () => mp.close(), create: () => mp.create(), join: (code) => mp.join(code), leave: () => mp.leave(), state: () => mp.state() }, mpDebug: mp.debug };
  // 공유 링크(#mp=ABCD)로 열렸으면 그 방으로 바로 들어간다
  mp.follow();
} catch (e) {
  console.warn(e);
  const fault = document.getElementById('title-fault')!;
  fault.hidden = false;
  fault.textContent = '이 브라우저에서 WebGL을 시작할 수 없습니다. 하드웨어 가속을 켜거나 다른 브라우저로 접속해 주세요.';
  document.querySelectorAll<HTMLButtonElement>('#title-menu button, #play').forEach((b) => (b.disabled = true));
}
