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
  document.getElementById('loading')!.hidden = true;
  window.__NORMANDY__ = { getState: () => game.getState(), startMission: () => game.startMission(), debug: game.debug };
  // 본편과 같은 이름: 함께 깨는 방이 어느 페이지에 있든 한 가지로 살펴본다
  Object.assign(window, { __IRONFRONT__: { getState: () => game.getState(), debug: game.debug, mpDebug: game.coop.debug } });
  game.coop.follow();
} catch (e) {
  console.warn(e);
  document.getElementById('loading')!.hidden = true;
  document.querySelector('.brief')!.textContent = '이 브라우저에서 WebGL을 시작할 수 없습니다. 하드웨어 가속을 켜거나 다른 브라우저로 접속해 주세요.';
  (document.getElementById('mission-play') as HTMLButtonElement).disabled = true;
}
