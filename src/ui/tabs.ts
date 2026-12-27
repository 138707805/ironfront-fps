/** 탭 달린 창에서 한 쪽만 보인다 */
export function showTab(root: HTMLElement, tab: string): void {
  for (const el of root.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const on = el.dataset.tab === tab;
    el.setAttribute('aria-selected', String(on));
    el.tabIndex = on ? 0 : -1;
  }
  for (const el of root.querySelectorAll<HTMLElement>('[role="tabpanel"]')) el.hidden = el.dataset.tab !== tab;
  root.querySelector('.pages')!.scrollTop = 0;
}
/** 탭을 누르거나 좌우 화살표로 옮긴다 */
export function wireTabs(root: HTMLElement, select: (tab: string) => void): void {
  const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
  tabs.forEach((el, i) => {
    el.addEventListener('click', () => select(el.dataset.tab!));
    el.addEventListener('keydown', (e) => {
      const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const to = tabs[(i + step + tabs.length) % tabs.length]!;
      select(to.dataset.tab!);
      to.focus();
    });
  });
}
