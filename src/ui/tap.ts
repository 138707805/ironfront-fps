/**
 * 손가락이 닿는 순간 반응하는 단추. 다른 손가락이 스틱을 잡고 있으면 브라우저가 click을 보내지 않아
 * 움직이는 동안 누를 수 있어야 하는 단추에 쓴다.
 */
export function tap(el: HTMLElement, f: () => void): void {
  let touched = false;
  el.addEventListener('pointerdown', (e) => {
    touched = e.pointerType !== 'mouse';
    if (touched) f();
  });
  el.addEventListener('click', (e) => {
    // 손가락은 이미 처리했다. 글쇠로 누른 click(detail 0)은 언제나 받는다.
    if (!touched || !e.detail) f();
    touched = false;
  });
}
