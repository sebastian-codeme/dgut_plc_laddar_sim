/* =========================================================================
 * monitor.js — 在线监控与强制
 * 实时显示各 I/O 点状态变化；可手动强制修改输入变量值测试工况
 *
 * 设计要点（防闪烁 / 单击可靠）：
 *  - 实时帧（startLive 循环）只调用 update()，原地修改已有 DOM 节点的
 *    类与文本，绝不重建/销毁节点 → 悬停态稳定、click 始终落在持久节点上。
 *  - 仅当“被程序引用的地址集合”或运行态发生变化时，才由 render() 重建结构。
 *  - 事件采用委托（容器上绑定一次），不随节点重建而失效。
 * ========================================================================= */
(function (P) {
  'use strict';

  const Monitor = {
    containers: [],
    _sig: null,   // 结构签名：引用地址集合 + 运行态；变化时需重建

    init(refs) { this.mount(refs.container); },

    // 可挂载到多个容器（如“在线监控”Tab 与右侧常驻监控栏），保证结构/数据完全一致
    mount(el) {
      if (el && this.containers.indexOf(el) < 0) {
        // 委托绑定只做一次；旧监听器随节点一并存在，无需在 render 时反复绑定
        if (!el._monBound) {
          el.addEventListener('click', onContainerClick);
          el._monBound = true;
        }
        this.containers.push(el);
      }
      this.render();
    },

    // 结构重建：仅在引用集 / 运行态变化时调用（离散用户操作、仿真起停、切 Tab、清空/载入）
    render() {
      const html = this.buildHtml();
      this.containers.forEach(c => { if (c) c.innerHTML = html; });
      this._sig = this._signature();
    },

    // 实时帧更新：原地修改已有节点，不销毁 DOM → 悬停不闪烁、单击可靠
    update() {
      const sig = this._signature();
      if (sig !== this._sig) { this.render(); return; }  // 结构变了，重建一次
      this.containers.forEach(c => {
        if (!c) return;
        c.querySelectorAll('.mon-cell[data-key]').forEach(cell => {
          const s = P.state.symbols[cell.getAttribute('data-key')];
          if (!s) return;
          const isTC = s.area === 'T' || s.area === 'C';
          const onState = isTC ? !!s.q : !!s.value;
          cell.classList.toggle('on', onState);
          cell.classList.toggle('forced', !!s.forced);
          const v = cell.querySelector('.mon-val');
          if (v) v.textContent = isTC ? ('Q' + (s.q ? 1 : 0)) : (s.value ? '1' : '0');
          const fbtn = cell.querySelector('[data-force]');
          if (fbtn) { fbtn.classList.toggle('on', !!s.forced); fbtn.textContent = s.forced ? '强制中' : '强制'; }
          const sub = cell.querySelector('.mon-sub');
          if (sub) sub.textContent = isTC
            ? (s.area === 'T' ? `ET ${fmt(s.et)}s / PT ${s.preset}s` : `CV ${s.cv} / PV ${s.preset}`)
            : '';
        });
        // 头部：仅更新扫描周期号（运行态变化已通过 render 重建处理）
        const cyc = c.querySelector('[data-cycle]');
        if (cyc) cyc.textContent = '#' + (P.engine.cycle || 0);
      });
    },

    _signature() {
      const used = P.collectReferencedAddrs();
      return (P.state.running ? 'R' : 'S') + '|' + Array.from(used).sort().join(',');
    },

    // 与“在线监控”Tab 完全一致的表格结构：输入 I / 输出 Q / 位存储 M / 定时器计数器
    // 仅展示梯形图中被引用的单元；清空梯形图后所有面板为空，与梯形图保持一致
    buildHtml() {
      const online = P.state.running;
      const used = P.collectReferencedAddrs();
      let html = `<div class="mon-head">
        <span class="mon-led ${online ? 'live' : ''}" data-led></span>
        <b>在线监控</b>：${online ? '运行中 · 实时刷新' : '已停止'}
        <span class="mon-cycle" data-cycle>#${P.engine.cycle || 0}</span>
      </div>`;
      html += this._panel('输入 I', P.listSymbols('I'), true, used);
      html += this._panel('输出 Q', P.listSymbols('Q'), false, used);
      html += this._panel('位存储 M', P.listSymbols('M'), false, used);
      html += this._tcPanel(used);
      return html;
    },

    _panel(title, list, isInput, used) {
      const cells = list.filter(s => used.has(P.addrKey(s.area, s.number, s.bit)));
      if (cells.length === 0)
        return `<div class="mon-panel"><div class="mon-ptitle">${title}</div><div class="mon-empty">（无图元）</div></div>`;
      let html = '';
      for (const s of cells) {
        const on = !!s.value;
        const forced = s.forced;
        const a = P.addrKey(s.area, s.number, s.bit);
        const cellToggle = isInput ? ` data-cell-toggle="${a}"` : '';
        html += `<div class="mon-cell ${on ? 'on' : ''} ${forced ? 'forced' : ''}" data-key="${a}"${cellToggle} title="${s.name || s.area}">
          <span class="mon-dot"></span>
          <span class="mon-addr">${s.area}${s.area === 'T' || s.area === 'C' ? s.number : s.number + '.' + s.bit}</span>
          <span class="mon-val">${on ? '1' : '0'}</span>
          ${isInput ? `<button class="mon-btn" data-toggle="${a}">切换</button>` : ''}
          ${isInput ? `<button class="mon-fbtn ${forced ? 'on' : ''}" data-force="${a}">${forced ? '强制中' : '强制'}</button>` : ''}
        </div>`;
      }
      return `<div class="mon-panel"><div class="mon-ptitle">${title}（${cells.length}）</div><div class="mon-grid">${html}</div></div>`;
    },

    _tcPanel(used) {
      const tList = P.listSymbols('T').filter(s => used.has(P.addrKey(s.area, s.number)));
      const cList = P.listSymbols('C').filter(s => used.has(P.addrKey(s.area, s.number)));
      if (tList.length === 0 && cList.length === 0)
        return `<div class="mon-panel"><div class="mon-ptitle">定时器/计数器</div><div class="mon-empty">（无图元）</div></div>`;
      let cells = '';
      for (const s of tList) {
        const a = P.addrKey(s.area, s.number);
        cells += `<div class="mon-cell tc ${s.q ? 'on' : ''}" data-key="${a}">
          <span class="mon-dot"></span><span class="mon-addr">${s.area}${s.number}</span>
          <span class="mon-val">Q${s.q ? 1 : 0}</span>
          <span class="mon-sub">ET ${fmt(s.et)}s / PT ${s.preset}s</span></div>`;
      }
      for (const s of cList) {
        const a = P.addrKey(s.area, s.number);
        cells += `<div class="mon-cell tc ${s.q ? 'on' : ''}" data-key="${a}">
          <span class="mon-dot"></span><span class="mon-addr">${s.area}${s.number}</span>
          <span class="mon-val">Q${s.q ? 1 : 0}</span>
          <span class="mon-sub">CV ${s.cv} / PV ${s.preset}</span></div>`;
      }
      return `<div class="mon-panel"><div class="mon-ptitle">定时器/计数器</div><div class="mon-grid">${cells}</div></div>`;
    },
  };

  // 容器级点击委托：强制按钮优先（阻止冒泡），否则整单元切换
  function onContainerClick(ev) {
    const force = ev.target.closest('[data-force]');
    if (force) { ev.stopPropagation(); toggleForce(force.getAttribute('data-force')); return; }
    const cell = ev.target.closest('[data-cell-toggle]');
    if (cell) toggleSym(cell.getAttribute('data-cell-toggle'));
  }

  function toggleSym(addr) {
    const s = P.state.symbols[addr];
    if (!s) return;
    if (s.forced) { s.forcedValue = !s.forcedValue; s.value = s.forcedValue; }
    else { s.value = !s.value; }
    if (P.refreshAll) P.refreshAll();
  }

  function toggleForce(addr) {
    const s = P.state.symbols[addr];
    if (!s) return;
    s.forced = !s.forced;
    if (s.forced) s.forcedValue = s.value;
    if (P.refreshAll) P.refreshAll();
  }

  function fmt(n) { return (n || 0).toFixed(2); }
  P.Monitor = Monitor;

})(window.PLC = window.PLC || {});
