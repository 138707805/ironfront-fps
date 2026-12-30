// @ts-expect-error node 형식 묶음을 들이지 않는다
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import config from '../../vite.config';

it('본편 첫 화면과 노르망디 페이지가 서로 이어진다', () => {
  const [home, page] = ['index.html', 'normandy/index.html'].map((f) => readFileSync(f, 'utf8')) as [string, string];
  expect(home).toContain('href="normandy/"');
  expect(page).toContain('href="../"');
  expect(JSON.stringify(config)).toContain('normandy/index.html');
  for (const [, f] of page.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) expect(existsSync(`normandy/${f}`), f).toBe(true);
});
it('스크립트가 찾는 이름표가 페이지에 모두 있다', () => {
  const page = readFileSync('normandy/index.html', 'utf8');
  for (const f of ['game', 'input', 'main', 'ui/hud', 'ui/mission']) {
    const code = readFileSync(`normandy/src/${f}.ts`, 'utf8');
    for (const [, id] of code.matchAll(/(?:\$|getElementById|button|tap|on)\('([a-z][\w-]*)'/g)) expect(page, `${f}: ${id}`).toContain(`id="${id}"`);
  }
});
