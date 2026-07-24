/* =========================================================================
 * keymap.js — 键盘数字键 → PLC 输入地址映射（外部输入交互）
 *
 * 映射（集中定义，清晰可改）：
 *   数字键 0-7  → I0.0 … I0.7
 *   数字键 8-9  → I1.0 … I1.1
 *
 * 交互模型：瞬动（momentary）——按下对应键 = 外部按钮接通（输入=1），
 *           松开 = 断开（输入=0）。等价于把物理按钮接到 PLC 输入端，最贴近真实外部输入。
 *
 * 可靠性要点：
 *   - 忽略系统按键自动重复（e.repeat），避免每帧重建 DOM 引发闪烁/刷新风暴；
 *   - 在输入框（变量编辑等）内打字不触发 PLC 输入；
 *   - 带修饰键（Ctrl/Meta/Alt）不触发，避免冲突浏览器快捷键；
 *   - 窗口失焦 / 标签页切后台时全部释放，防止“卡在 1”；
 *   - 实时刷新走 Monitor.update()（原地、不闪烁），运行中同时刷新梯形图。
 * ========================================================================= */
(function (P) {
  'use strict';

  // 数字键 → 输入地址（唯一事实来源）
  const KEY_TO_ADDR = {
    '0': 'I0.0', '1': 'I0.1', '2': 'I0.2', '3': 'I0.3',
    '4': 'I0.4', '5': 'I0.5', '6': 'I0.6', '7': 'I0.7',
    '8': 'I1.0', '9': 'I1.1',
  };

  const held = Object.create(null); // addr -> true 表示当前按键按住（去重 / 防重复触发）

  function isEditable(el) {
    if (!el) return false;
    const t = el.tagName;
    return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || el.isContentEditable;
  }

  // 将物理输入信号写入符号，并刷新视图（无延迟、不闪烁）
  function applyInput(addr, on) {
    const s = P.ensureSymbol(addr);   // 若符号尚未存在则自动创建
    if (!s) return;
    if (s.value === on && (on ? held[addr] : !held[addr])) { /* 无需重复写 */ }
    s.value = on;
    if (P.state.running) {
      if (P.Editor && P.Editor.render) P.Editor.render();   // 运行中：梯形图及时响应
    }
    // 监控栏始终原地更新输入位（即使 STOP 态，输入信号也是“活”的，符合真实 PLC）
    if (P.Monitor && P.Monitor.update) P.Monitor.update();
    else if (P.refreshAll) P.refreshAll();
  }

  function onKeyDown(e) {
    if (e.repeat) return;                              // 忽略自动重复
    if (e.ctrlKey || e.metaKey || e.altKey) return;     // 不抢浏览器/系统快捷键
    if (isEditable(e.target)) return;                  // 在输入框中打字不映射
    const addr = KEY_TO_ADDR[e.key];
    if (!addr) return;
    if (held[addr]) return;                             // 已按住，防重复
    held[addr] = true;
    applyInput(addr, true);
    e.preventDefault();
  }

  function onKeyUp(e) {
    const addr = KEY_TO_ADDR[e.key];
    if (!addr || !held[addr]) return;
    held[addr] = false;
    applyInput(addr, false);
  }

  // 失焦 / 切后台：全部释放，避免“卡在 1”
  function releaseAll() {
    for (const addr in held) {
      if (held[addr]) { held[addr] = false; applyInput(addr, false); }
    }
  }

  P.KeyInput = {
    init() {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', releaseAll);
      document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
    },
    map: KEY_TO_ADDR,
    isHeld: (addr) => !!held[addr],
  };

})(window.PLC = window.PLC || {});
