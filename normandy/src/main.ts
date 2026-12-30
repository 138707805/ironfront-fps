import { APP_VERSION } from '../../src/version';
import { Game } from './game';

declare global {
  interface Window {
    __NORMANDY__?: { getState: Game['getState']; startMission: () => void; debug: Game['debug'] };
  }
}

document.getElementById('version')!.textContent = `v${APP_VERSION}`;
try {
  const game = new Game(document.getElementById('view') as HTMLCanvasElement);
  window.__NORMANDY__ = { getState: () => game.getState(), startMission: () => game.startMission(), debug: game.debug };
} catch (e) {
  console.warn(e);
  document.querySelector('.brief')!.textContent = '이 브라우저에서 WebGL을 시작할 수 없습니다. 하드웨어 가속을 켜거나 다른 브라우저로 접속해 주세요.';
  (document.getElementById('mission-play') as HTMLButtonElement).disabled = true;
}
document.getElementById('loading')!.hidden = true;
