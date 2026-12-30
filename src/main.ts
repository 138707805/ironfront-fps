import { APP_VERSION } from './version';
import type { Mode } from './core/mode';
import { Game } from './game';
import { TAGLINE } from './story';

declare global {
  interface Window {
    __IRONFRONT__?: { getState: Game['getState']; startMatch: (mode?: Mode) => void; debug: Game['debug'] };
  }
}

document.getElementById('version')!.textContent = `v${APP_VERSION}`;
document.getElementById('tagline')!.textContent = TAGLINE;
try {
  const game = new Game(document.getElementById('view') as HTMLCanvasElement);
  window.__IRONFRONT__ = { getState: () => game.getState(), startMatch: (mode) => game.debug.startMatch(mode), debug: game.debug };
} catch (e) {
  console.warn(e);
  document.querySelector('.brief')!.textContent = '이 브라우저에서 WebGL을 시작할 수 없습니다. 하드웨어 가속을 켜거나 다른 브라우저로 접속해 주세요.';
  (document.getElementById('play') as HTMLButtonElement).disabled = true;
}
