/* eslint-disable */
export function probe() {
  const found = [];
  const add = (check, detail) => found.push({ check, detail: String(detail).replace(/\s+/g, ' ').trim().slice(0, 160) });
  const describe = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls ? `.${cls}` : ''}>`;
  };

  const elements = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      elements.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);

  const visible = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();

  let painted = false;
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'template', 'noscript', 'title', 'head', 'meta', 'link'].includes(tag)) continue;
    if (!visible(el)) continue;
    const text = ownText(el);
    if (text || ['img', 'svg', 'canvas', 'video', 'input', 'iframe'].includes(tag)) painted = true;
    if (tag === 'img' && el.complete && el.naturalWidth === 0 && el.getAttribute('src')) add('broken-image', el.getAttribute('src').split('?')[0]);
    if (!text) continue;
    if (/^[A-Za-z][\w-]*(\.[A-Za-z_][\w-]*){1,}$/.test(text) && /^[A-Z0-9_.]+$|_/.test(text) && text.includes('.')) add('raw-text', `번역 키가 그대로 보임: ${text}`);
    if (/\{\{.*?\}\}|\$\{\w+\}/.test(text)) add('raw-text', `치환되지 않은 틀: ${text}`);
    if (/\[object \w+\]|^(undefined|null|NaN)$|\b(undefined|NaN)\b(?=\s*(원|건|개|%|$))/.test(text)) add('raw-text', `값이 비정상: ${text}`);
    const s = getComputedStyle(el);
    const cuts = ['hidden', 'clip'].includes(s.overflowX) && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2;
    if (cuts && s.whiteSpace.includes('nowrap')) add('clipped-text', `${describe(el)} ${text}`);
  }
  if (!painted) add('blank', '보이는 글자나 그림이 없음');

  const page = document.scrollingElement;
  if (page.scrollWidth > innerWidth + 1) {
    const widest = elements
      .filter((el) => el.getBoundingClientRect().right > innerWidth + 1 && visible(el))
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
    add('overflow-x', `가로로 ${page.scrollWidth - innerWidth}px 넘침 ${widest ? describe(widest) : ''}`);
  }
  return found;
}
