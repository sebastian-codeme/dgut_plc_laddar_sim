/* =========================================================================
 * app.js — 应用主控：布局、Tab 切换、仿真控制、渲染循环、提示
 * ========================================================================= */
(function (P) {
  'use strict';

  /* ----------------------------- 全局刷新 ----------------------------- */
  P.refreshAll = function () {
    P.Editor.render();
    P.Editor.renderInspector();
    P.VarTable.render();
    P.Monitor.render();
    P.Config.render();
    P.StatusBar.render();
  };

  /* 底部状态栏：显示仿真状态、仿真时间、扫描周期等关键信息（固定于底部、不随页面滚动） */
  const StatusBar = {
    el: null,
    init(refs) { this.el = refs.el; this.render(); },
    render() {
      if (!this.el) return;
      const running = P.state.running;
      const e = P.engine;
      const simTime = (e.cycle || 0) * (e.dt || 0.1);
      this.el.innerHTML =
        `<span class="sb-item sb-state ${running ? 'run' : 'stop'}"><span class="sb-dot"></span>${running ? '运行中' : '已停止'}</span>` +
        `<span class="sb-sep"></span>` +
        `<span class="sb-item">仿真时间 <b>${simTime.toFixed(2)}</b> s</span>` +
        `<span class="sb-item">扫描周期 <b>#${e.cycle || 0}</b></span>` +
        `<span class="sb-item">扫描步长 <b>${(e.dt || 0.1).toFixed(2)}</b> s</span>` +
        `<span class="sb-item">扫描间隔 <b>${e.scanInterval || 100}</b> ms</span>` +
        `<span class="sb-spacer"></span>` +
        `<span class="sb-item sb-hint">SIMATIC LAD Simulator · 纯前端零依赖仿真</span>`;
    },
  };
  P.StatusBar = StatusBar;

  /* 仿真运行状态变化回调（引擎调用） */
  P.onSimState = function (running) {
    const run = document.getElementById('btn-run');
    const stop = document.getElementById('btn-stop');
    if (run) run.disabled = running;
    if (stop) stop.disabled = !running;
    const badge = document.getElementById('sim-badge');
    if (badge) { badge.textContent = running ? '● 仿真运行中' : '○ 已停止'; badge.className = 'sim-badge ' + (running ? 'live' : ''); }
    P.Monitor.render();
    P.StatusBar.render();
  };

  /* 选中图元回调 */
  P.onSelect = function () { P.Editor.renderInspector(); };

  /* 轻提示 */
  P.toast = function (msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove('show'), 1800);
  };

  /* 实时刷新循环：仿真运行时刷新画布与监控 */
  let liveTimer = null;
  function startLive() {
    if (liveTimer) return;
    liveTimer = setInterval(() => {
      if (!P.state.running) { stopLive(); return; }
      P.Editor.render();
      P.Monitor.update();   // 原地更新，不销毁节点 → 悬停不闪烁、单击可靠
      P.StatusBar.render();
      const cfg = document.getElementById('panel-config');
      const active = document.activeElement;
      if (cfg && !(active && cfg.contains(active))) P.Config.render();
    }, 130);
  }
  function stopLive() { if (liveTimer) { clearInterval(liveTimer); liveTimer = null; } }

  /* ----------------------------- Tab 切换 ----------------------------- */
  function setupTabs() {
    document.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        const pid = 'panel-' + tab.getAttribute('data-tab');
        const panel = document.getElementById(pid);
        if (panel) panel.classList.add('active');
        // 进入监控/变量/组态时刷新一次
        if (pid === 'panel-monitor') P.Monitor.render();
        if (pid === 'panel-vars') P.VarTable.render();
        if (pid === 'panel-config') P.Config.render();
      });
    });
  }

  /* ----------------------------- 仿真控制 ----------------------------- */
  function setupControls() {
    document.getElementById('btn-run').addEventListener('click', () => { P.startSim(); startLive(); });
    document.getElementById('btn-stop').addEventListener('click', () => { P.stopSim(); stopLive(); P.refreshAll(); });
    document.getElementById('btn-reset').addEventListener('click', () => { P.resetSim(); stopLive(); P.refreshAll(); });
    document.getElementById('btn-step').addEventListener('click', () => { P.scan(); P.refreshAll(); });
    document.getElementById('btn-clear').addEventListener('click', () => {
      if (!confirm('确定清空全部梯形图网络？此操作不可撤销，右侧监控栏将同步复位为空。')) return;
      P.clearProgram();
      stopLive();
      P.Editor.render();
      P.Editor.renderInspector();
      P.refreshAll();
      P.toast('已清空梯形图');
    });

    document.getElementById('btn-new-nw').addEventListener('click', () => {
      const nw = P.addNetwork('网络 ' + (P.state.program.networks.length + 1));
      P.state.selectedNetworkId = nw.id;
      P.Editor.render();
    });
    document.getElementById('btn-del-nw').addEventListener('click', () => {
      const id = P.state.selectedNetworkId;
      P.state.program.networks = P.state.program.networks.filter(n => n.id !== id);
      if (P.state.program.networks.length === 0) P.addNetwork('网络 1');
      P.state.selectedNetworkId = P.state.program.networks[0].id;
      P.refreshAll();
    });
  }

  /* ----------------------------- 启动 ----------------------------- */
  function boot() {
    P.seedDefaults();

    P.Editor.init({
      canvas: document.getElementById('lad-canvas'),
      palette: document.getElementById('lad-palette'),
      inspector: document.getElementById('lad-inspector'),
    });
    P.VarTable.init({ container: document.getElementById('panel-vars') });
    P.Monitor.init({ container: document.getElementById('panel-monitor') });
    P.Monitor.mount(document.getElementById('monitor-side'));
    P.Config.init({ container: document.getElementById('panel-config') });
    P.StatusBar.init({ el: document.getElementById('status-bar') });

    setupTabs();
    setupControls();
    if (P.KeyInput && P.KeyInput.init) P.KeyInput.init();   // 键盘数字键 → 输入地址映射
    P.Editor.render();
    P.Editor.renderInspector();
    P.onSimState(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.PLC = window.PLC || {});
