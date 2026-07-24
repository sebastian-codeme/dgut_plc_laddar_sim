/* =========================================================================
 * variables.js — 变量表管理
 * 支持 I/Q/M/T/C 区域的增删改查，名称、数据类型、地址管理，
 * 运行时实时查看/修改值
 * ========================================================================= */
(function (P) {
  'use strict';

  const VarTable = {
    container: null,
    init(refs) { this.container = refs.container; this.render(); },

    render() {
      if (!this.container) return;
      const c = this.container;
      let html = `
        <div class="vt-toolbar">
          <select id="vt-area">
            ${P.AREAS.map(a => `<option value="${a}">${a} - ${P.AREA_LABEL[a]}</option>`).join('')}
          </select>
          <input id="vt-num" type="number" min="0" value="0" title="字节/编号" style="width:62px">
          <input id="vt-bit" type="number" min="0" max="7" value="0" title="位(仅 I/Q/M)" style="width:52px">
          <input id="vt-name" placeholder="符号名" style="width:120px">
          <select id="vt-type">
            <option value="BOOL">BOOL</option>
            <option value="INT">INT</option>
            <option value="TIMER">TIMER</option>
            <option value="COUNTER">COUNTER</option>
          </select>
          <button id="vt-add" class="btn-primary">+ 添加变量</button>
        </div>
        <div class="vt-tablewrap">
        <table class="vt-table">
          <thead><tr>
            <th>区域</th><th>地址</th><th>符号名</th><th>数据类型</th>
            <th>当前值</th><th>强制</th><th>操作</th>
          </tr></thead>
          <tbody>`;
      for (const addr of P.state.symbolOrder) {
        const s = P.state.symbols[addr];
        html += this._row(s);
      }
      html += `</tbody></table></div>`;
      c.innerHTML = html;

      c.querySelector('#vt-add').addEventListener('click', () => this._add());
      c.querySelectorAll('[data-edit-name]').forEach(i => i.addEventListener('change', (e) => {
        const s = P.state.symbols[e.target.getAttribute('data-edit-name')];
        if (s) { s.name = e.target.value; this._changed(); }
      }));
      c.querySelectorAll('[data-set]').forEach(i => i.addEventListener('click', (e) => {
        const s = P.state.symbols[e.target.getAttribute('data-set')];
        this._toggleValue(s);
      }));
      c.querySelectorAll('[data-force]').forEach(i => i.addEventListener('change', (e) => {
        const s = P.state.symbols[e.target.getAttribute('data-force')];
        s.forced = e.target.checked;
        if (s.forced) s.forcedValue = s.value;
        this._changed();
      }));
      c.querySelectorAll('[data-force-val]').forEach(i => i.addEventListener('click', (e) => {
        const s = P.state.symbols[e.target.getAttribute('data-force-val')];
        s.forcedValue = !s.forcedValue;
        this._changed();
      }));
      c.querySelectorAll('[data-del]').forEach(i => i.addEventListener('click', (e) => {
        this._del(e.target.getAttribute('data-del'));
      }));
    },

    _row(s) {
      const addr = s.area + (s.area === 'T' || s.area === 'C' ? s.number : (s.number + '.' + s.bit));
      let valCell;
      if (s.area === 'I' || s.area === 'Q' || s.area === 'M') {
        const v = !!s.value;
        valCell = `<button class="vt-val ${v ? 'on' : ''}" data-set="${addr}">${v ? 'TRUE' : 'FALSE'}</button>`;
      } else if (s.area === 'T') {
        valCell = `<span class="vt-tc">ET ${fmt(s.et)}s · Q ${s.q ? '1' : '0'}</span>`;
      } else {
        valCell = `<span class="vt-tc">CV ${s.cv} · Q ${s.q ? '1' : '0'}</span>`;
      }
      const forceCell = (s.area === 'I' || s.area === 'Q' || s.area === 'M')
        ? `<input type="checkbox" data-force="${addr}" ${s.forced ? 'checked' : ''}>
           ${s.forced ? `<button class="vt-val ${s.forcedValue ? 'on' : ''}" data-force-val="${addr}" title="强制值">${s.forcedValue ? '1' : '0'}</button>` : ''}`
        : `<span class="vt-na">—</span>`;
      return `<tr>
        <td><span class="vt-area area-${s.area}">${s.area}</span></td>
        <td class="vt-addr">${addr}</td>
        <td><input class="vt-name-in" data-edit-name="${addr}" value="${escapeAttr(s.name)}" style="width:110px"></td>
        <td>${s.type}</td>
        <td>${valCell}</td>
        <td>${forceCell}</td>
        <td><button class="vt-del" data-del="${addr}">删除</button></td>
      </tr>`;
    },

    _add() {
      const area = this.container.querySelector('#vt-area').value;
      const number = parseInt(this.container.querySelector('#vt-num').value) || 0;
      const bit = parseInt(this.container.querySelector('#vt-bit').value) || 0;
      const name = this.container.querySelector('#vt-name').value.trim();
      const type = this.container.querySelector('#vt-type').value;
      if (area === 'T' || area === 'C') {
        if (P.getSymbol(area + number)) { P.toast && P.toast('该地址已存在'); return; }
        P.addSymbol({ area, number, name, type, preset: type === 'TIMER' ? 2 : 3 });
      } else {
        const addr = P.addrKey(area, number, bit);
        if (P.getSymbol(addr)) { P.toast && P.toast('该地址已存在'); return; }
        P.addSymbol({ area, number, bit, name, type });
      }
      this._changed();
    },

    _del(addr) {
      // 同时清理梯形图中引用该地址的图元
      for (const nw of P.state.program.networks)
        for (const rung of nw.rungs)
          cleanRef(rung.segments, addr);
      P.removeSymbol(addr);
      this._changed();
    },

    _toggleValue(s) {
      s.value = !s.value;
      if (s.forced) s.forcedValue = s.value;
      this._changed();
    },

    _changed() {
      if (P.refreshAll) P.refreshAll();
    },
  };

  function cleanRef(segs, addr) {
    for (const seg of segs) {
      if (seg.kind === 'elem') { if (seg.elem.ref === addr) seg.elem.ref = ''; }
      else if (seg.kind === 'branch') seg.paths.forEach(p => cleanRef(p, addr));
    }
  }
  function fmt(n) { return (n || 0).toFixed(2); }
  function escapeAttr(s) { return String(s).replace(/"/g, '&quot;'); }

  P.VarTable = VarTable;
})(window.PLC = window.PLC || {});
