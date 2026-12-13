/* 由 deepseek-shell/scripts/apply-shell-ui.mjs 注入到 dist/
 *
 * 右上角「控制台」入口：位于「自动朗读」左边一格（right: 114px）。
 * 面板本身在 chat-demo 内（React Modal），这里只负责派发 `dsh:console:open` 事件。
 * 与「关于」「自动朗读」一样挂在 App 的 .frame 里，这样抽屉的 z-index 能盖住它。
 */
(() => {
  'use strict';

  if (window.__dshConsoleInstalled) return;
  window.__dshConsoleInstalled = true;

  const BTN_ID = 'dsh-console-btn';

  // 控制台图标：终端窗口（线条，与相邻图标同粗细）
  const ICON =
    '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">' +
    '<rect x="3" y="4.2" width="14" height="11.6" rx="2.4" stroke="currentColor" stroke-width="1.5"/>' +
    '<path d="M6.6 9.2 8.8 11.2 6.6 13.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.4 13.3h3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '</svg>';

  /** 与其它壳层按钮一致：挂在 .frame 内，才能被侧边栏抽屉盖住 */
  const mountHost = () => document.querySelector('[class*="frame-"]') || document.body;

  const install = () => {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.className = 'dsh-console-btn';
    btn.setAttribute('aria-label', '控制台 / Console');
    btn.setAttribute('title', '控制台 / Console');
    btn.innerHTML = ICON;
    btn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('dsh:console:open'));
    });
    mountHost().append(btn);
    // 抽屉开合时隐藏自己：用事件改 class，不用 CSS :has()（:has() 锚在 .frame 上，
    // 会让整棵子树在每次 DOM 改动时重算样式，长会话下打字要卡 100ms+）
    const syncDrawer = (hidden) => btn.classList.toggle('dsh-drawer-hidden', hidden);
    window.addEventListener('dsh:drawer', (event) => syncDrawer(!!event.detail));
    syncDrawer(!!document.querySelector('[class*="drawer-"]'));
    // frame 万一被重建，重新挂回去
    setInterval(() => {
      const el = document.getElementById(BTN_ID);
      const host = mountHost();
      if (!el) return;
      if (el.parentElement !== host) host.append(el);
    }, 1000);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
