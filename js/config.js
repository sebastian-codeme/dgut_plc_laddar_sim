/* =========================================================================
 * config.js — 组态配置
 * 定时器(TON/TOF/TP)预设值与分频设置、计数器(CTU/CTD)参数配置，
 * 支持在线修改并即时生效
 * ========================================================================= */
(function (P) {
  'use strict';

  const Config = {
    container: null,
    init(refs) { this.container = refs.container; this.render(); },

    // 收集程序中所有 T/C 图元
    collect() {
      const items = [];
      for (const nw of P.state.program.networks)
        for (const rung of nw.rungs)
          walk(rung.segments, items);
      function walk(segs, out) {
        for (const seg of segs) {
          if (seg.kind === 'elem') {
            const m = P.ELEM_TYPES[seg.elem.type];
            if (m && (m.kind === 'timer' || m.kind === 'counter')) out.push(seg.elem);
          } else if (seg.kind === 'branch') seg.paths.forEach(p => walk(p, out));
        }
      }
      return items;
    },

    render() {
      if (!this.container) return;
      const items = this.collect();
      let html = `<div class="cfg-head">定时器 / 计数器组态（修改即时生效）</div>`;
      if (items.length === 0) {
        html += `<div class="cfg-empty">程序中暂无定时器或计数器。请在梯形图中插入 TON/TOF/TP/CTU/CTD。</div>`;
        this.container.innerHTML = html; return;
      }
      html += `<table class="cfg-table"><thead><tr>
        <th>地址</th><th>类型</th><th>预设值</th><th>分频系数</th><th>当前状态</th>
      </tr></thead><tbody>`;
      for (const e of items) {
        const m = P.ELEM_TYPES[e.type];
        const pvLabel = m.kind === 'timer' ? 'PT (秒)' : 'PV (次)';
        const status = m.kind === 'timer'
          ? `ET ${e.et.toFixed(2)}s · Q${e.q ? 1 : 0}`
          : `CV ${e.cv} · Q${e.q ? 1 : 0}`;
        html += `<tr data-elem="${e.id}">
          <td class="cfg-addr">${e.ref}</td>
          <td>${m.sym}</td>
          <td><input class="cfg-pv" type="number" min="${m.kind === 'timer' ? 0.1 : 1}" step="${m.kind === 'timer' ? 0.1 : 1}" value="${e.preset}" style="width:80px"></td>
          <td>${m.kind === 'timer'
            ? `<input class="cfg-div" type="number" min="1" step="1" value="${e.divide}" style="width:70px"><span class="hint">1=不分频</span>`
            : '<span class="vt-na">—</span>'}</td>
          <td class="cfg-status">${status}</td>
        </tr>`;
      }
      html += `</tbody></table>`;
      html += `<div class="cfg-tip">说明：分频系数 &gt; 1 时，定时器输出 Q 在累计达到该系数个扫描周期后翻转一次，实现输出分频。</div>`;
      this.container.innerHTML = html;

      this.container.querySelectorAll('.cfg-pv').forEach(inp => inp.addEventListener('change', (ev) => {
        const tr = ev.target.closest('[data-elem]');
        const e = this._find(tr.getAttribute('data-elem'));
        if (e) { e.preset = Math.max(m.kind === 'timer' ? 0.1 : 1, parseFloat(ev.target.value) || (m.kind === 'timer' ? 2 : 3)); this._sync(); }
      }));
      this.container.querySelectorAll('.cfg-div').forEach(inp => inp.addEventListener('change', (ev) => {
        const tr = ev.target.closest('[data-elem]');
        const e = this._find(tr.getAttribute('data-elem'));
        if (e) { e.divide = Math.max(1, parseInt(ev.target.value) || 1); this._sync(); }
      }));
    },

    _find(id) { return this.collect().find(e => e.id === id); },
    _sync() { if (P.refreshAll) P.refreshAll(); },
  };

  P.Config = Config;
})(window.PLC = window.PLC || {});
