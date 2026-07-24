/* =========================================================================
 * varedit.js — 梯形图变量内联编辑
 * 双击 / 右键菜单修改触点(线圈/定时器/计数器)关联的操作数或变量名；
 * 支持自动补全、与变量表关联校验、不存在则提示新建；重命名后所有引用同步。
 * 依赖：model.js(符号表/解析)、editor.js(画布定位/删除)、app.js(P.refreshAll)
 * ========================================================================= */
(function (P) {
  'use strict';

  const VarEdit = {};
  let active = null;   // 浮层输入框状态
  let ctxMenu = null;  // 右键菜单

  function escapeHtml(s) { return String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }
  function symOf(id) {
    const loc = P.findElement(id);
    const el = loc && loc.list[loc.index].elem;
    return el ? el : null;
  }
  function currentSymbol(id) {
    const el = symOf(id);
    return el && el.ref ? P.getSymbol(el.ref) : null;
  }

  /* ----------------------------- 浮层输入框 ----------------------------- */
  function clearOverlay() {
    if (active && active.root && active.root.parentNode) active.root.parentNode.removeChild(active.root);
    active = null;
    document.removeEventListener('mousedown', onDocDown, true);
  }
  function onDocDown(e) {
    if (!active) return;
    if (active.root.contains(e.target)) return;
    commit(); // 点击外部：提交当前输入
  }

  function placeRect(id) {
    const g = P.Editor.canvas.querySelector('[data-elem="' + id + '"]');
    return g ? g.getBoundingClientRect() : null;
  }

  function openEditor(id, initial, mode) {
    clearOverlay();
    const rect = placeRect(id);
    if (!rect) return;
    const root = document.createElement('div');
    root.className = 've-overlay';
    const input = document.createElement('input');
    input.className = 've-input';
    input.value = initial || '';
    input.placeholder = mode === 'name' ? '符号名' : '操作数 或 变量名';
    input.spellcheck = false;
    const suggest = document.createElement('div');
    suggest.className = 've-suggest';
    root.appendChild(input);
    root.appendChild(suggest);
    document.body.appendChild(root);

    root.style.left = Math.max(4, rect.left - 4) + 'px';
    root.style.top = (rect.top - 2) + 'px';
    root.style.width = Math.max(rect.width + 10, 170) + 'px';
    root.addEventListener('mousedown', e => e.stopPropagation());

    active = { root, input, suggest, id, mode, items: [], sel: -1 };

    input.addEventListener('input', renderSuggest);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); clearOverlay(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (active) commit(); }, 140));
    document.addEventListener('mousedown', onDocDown, true);
    renderSuggest();
    setTimeout(() => input.focus(), 0);
  }

  function renderSuggest() {
    if (!active) return;
    const token = active.input.value.trim();
    const items = buildSuggest(token, active.mode);
    active.items = items;
    active.sel = -1;
    active.suggest.innerHTML = items.map((it, i) =>
      `<div class="ve-opt ${it.cls || ''}" data-i="${i}">${it.html}</div>`).join('');
    active.suggest.style.display = items.length ? 'block' : 'none';
    active.suggest.querySelectorAll('.ve-opt').forEach(opt => {
      opt.addEventListener('mousedown', e => { e.preventDefault(); pick(parseInt(opt.getAttribute('data-i'), 10)); });
    });
  }

  function moveSel(d) {
    if (!active || !active.items.length) return;
    active.sel = (active.sel + d + active.items.length) % active.items.length;
    active.suggest.querySelectorAll('.ve-opt').forEach((o, i) => o.classList.toggle('hl', i === active.sel));
    if (active.items[active.sel] && active.items[active.sel].addr) active.input.value = active.items[active.sel].addr;
    else if (active.items[active.sel] && active.items[active.sel].token) active.input.value = active.items[active.sel].token;
  }

  function buildSuggest(token, mode) {
    const out = [];
    const low = token.toLowerCase();
    if (mode === 'operand') {
      const seen = {};
      for (const addr of P.state.symbolOrder) {
        const s = P.state.symbols[addr];
        const hay = (addr + ' ' + (s.name || '')).toLowerCase();
        if (!token || hay.indexOf(low) >= 0) {
          out.push({ cls: 'exist', addr: addr, html: `<span class="ve-tag area-${s.area}">${s.area}</span><b>${escapeHtml(s.name || addr)}</b><i>${addr}</i>` });
          seen[addr] = true;
        }
        if (out.length >= 8) break;
      }
      if (token) {
        const norm = P.normalizeAddr(token);
        const byName = P.findSymbolByName(token);
        if (!norm && !byName) {
          out.push({ cls: 'new', token: token, html: `<span class="ve-tag new">＋</span>新建变量 “<b>${escapeHtml(token)}</b>”（自动分配地址）` });
        } else if (norm && !seen[norm]) {
          out.push({ cls: 'new', token: norm, html: `<span class="ve-tag new">＋</span>使用 / 新建地址 <b>${norm}</b>` });
        }
      }
    } else { // name 模式
      if (token) {
        const cur = currentSymbol(active.id);
        const dup = P.findSymbolByName(token);
        if (dup && (!cur || dup !== cur)) {
          out.push({ cls: 'warn', html: `⚠ 名称 “${escapeHtml(token)}” 已被 ${P.addrKey(dup.area, dup.number, dup.bit)} 使用` });
        }
        out.push({ cls: 'use', token: token, html: `使用名称 “<b>${escapeHtml(token)}</b>”` });
      } else {
        out.push({ cls: 'warn', html: '请输入符号名' });
      }
    }
    return out;
  }

  function pick(i) {
    const it = active && active.items[i];
    if (!it) { commit(); return; }
    if (active.mode === 'operand') {
      if (it.addr) applyOperand(active.id, it.addr);
      else if (it.token) resolveCreate(active.id, it.token);
    } else if (it.token != null) {
      applyName(active.id, it.token);
    }
    clearOverlay();
  }

  function commit() {
    if (!active) return;
    const id = active.id, mode = active.mode, token = active.input.value.trim();
    if (mode === 'operand') { if (token) resolveOperand(id, token); }
    else { if (token) applyName(id, token); }
    clearOverlay();
  }

  /* ----------------------------- 应用修改 ----------------------------- */
  function resolveOperand(id, token) {
    const norm = P.normalizeAddr(token);
    if (norm) { applyOperand(id, norm); return; }
    const byName = P.findSymbolByName(token);
    if (byName) { applyOperand(id, byName.addr); return; }
    resolveCreate(id, token); // 全新变量名 -> 建新
  }

  function applyOperand(id, addr) {
    const el = symOf(id);
    if (!el) return;
    if (el.ref === addr) { return; }
    el.ref = addr;
    if (P.refreshAll) P.refreshAll();
    P.toast && P.toast('已关联 ' + addr);
  }

  function applyName(id, name) {
    const cur = currentSymbol(id);
    if (!cur) { P.toast && P.toast('该图元尚未关联变量'); return; }
    name = (name || '').trim();
    if (!name) return;
    const dup = P.findSymbolByName(name);
    if (dup && dup !== cur) { P.toast && P.toast('名称 “' + name + '” 已存在'); return; }
    if (cur.name === name) return;
    cur.name = name;
    if (P.refreshAll) P.refreshAll();
    P.toast && P.toast('已重命名，所有引用同步更新');
  }

  // 解析“新建”意图：名称不存在 -> 弹窗选区域/地址后创建并绑定
  function resolveCreate(id, token) {
    const el = symOf(id);
    const type = el ? el.type : 'NO';
    openCreateModal(id, token, type);
  }

  /* ----------------------------- 新建变量弹窗 ----------------------------- */
  function openCreateModal(id, name, type) {
    const defArea = (type === 'COIL') ? 'M' : (type === 'NO' || type === 'NC') ? 'I' : 'M';
    const order = (type === 'COIL') ? ['M', 'Q', 'I', 'T', 'C'] : ['I', 'M', 'Q', 'T', 'C'];
    const back = document.createElement('div');
    back.className = 've-modal-back';
    const box = document.createElement('div');
    box.className = 've-modal';
    box.innerHTML = `
      <div class="ve-modal-title">新建变量 “${escapeHtml(name)}”</div>
      <div class="ve-modal-row">区域
        <select class="ve-area">${order.map(a => `<option value="${a}" ${a === defArea ? 'selected' : ''}>${a} - ${P.AREA_LABEL[a]}</option>`).join('')}</select>
      </div>
      <div class="ve-modal-row">地址
        <input class="ve-num" type="number" min="0" value="0" style="width:62px">
        <span class="ve-bitwrap">.<input class="ve-bit" type="number" min="0" max="7" value="0" style="width:46px"></span>
        <span class="ve-prev"></span>
      </div>
      <div class="ve-modal-actions">
        <button class="ve-cancel">取消</button>
        <button class="ve-ok btn-primary">创建并绑定</button>
      </div>`;
    back.appendChild(box);
    document.body.appendChild(back);

    const areaSel = box.querySelector('.ve-area');
    const numIn = box.querySelector('.ve-num');
    const bitIn = box.querySelector('.ve-bit');
    const bitWrap = box.querySelector('.ve-bitwrap');
    const prev = box.querySelector('.ve-prev');

    function syncPreview() {
      const area = areaSel.value;
      const free = P.nextFreeAddress(area);
      const m = free.match(/^([IQMT])(\d+)(?:\.(\d+))?$/);
      numIn.value = m[2];
      bitIn.value = m[3] != null ? m[3] : 0;
      bitWrap.style.display = (area === 'T' || area === 'C') ? 'none' : '';
      const addr = P.addrKey(area, parseInt(numIn.value) || 0, (area === 'T' || area === 'C') ? 0 : (parseInt(bitIn.value) || 0));
      prev.textContent = '→ ' + addr;
      prev.style.color = P.getSymbol(addr) ? '#ef9a9a' : '#9ccc65';
    }
    areaSel.addEventListener('change', syncPreview);
    numIn.addEventListener('input', () => { const a = areaSel.value; const addr = P.addrKey(a, parseInt(numIn.value) || 0, (a === 'T' || a === 'C') ? 0 : (parseInt(bitIn.value) || 0)); prev.textContent = '→ ' + addr; prev.style.color = P.getSymbol(addr) ? '#ef9a9a' : '#9ccc65'; });
    bitIn.addEventListener('input', () => { const a = areaSel.value; const addr = P.addrKey(a, parseInt(numIn.value) || 0, (a === 'T' || a === 'C') ? 0 : (parseInt(bitIn.value) || 0)); prev.textContent = '→ ' + addr; prev.style.color = P.getSymbol(addr) ? '#ef9a9a' : '#9ccc65'; });
    syncPreview();

    function closeModal() { if (back.parentNode) back.parentNode.removeChild(back); }
    box.querySelector('.ve-cancel').addEventListener('click', closeModal);
    back.addEventListener('mousedown', e => { if (e.target === back) closeModal(); });
    box.querySelector('.ve-ok').addEventListener('click', () => {
      const area = areaSel.value;
      const number = parseInt(numIn.value) || 0;
      const bit = (area === 'T' || area === 'C') ? 0 : (parseInt(bitIn.value) || 0);
      const addr = P.addrKey(area, number, bit);
      if (P.getSymbol(addr)) { P.toast && P.toast('地址 ' + addr + ' 已存在'); return; }
      const type = area === 'T' ? 'TIMER' : area === 'C' ? 'COUNTER' : 'BOOL';
      const preset = area === 'T' ? 2 : area === 'C' ? 3 : undefined;
      P.addSymbol({ area, number, bit, name: name, type, preset });
      const el = symOf(id);
      if (el) el.ref = addr;
      closeModal();
      if (P.refreshAll) P.refreshAll();
      P.toast && P.toast('已创建 ' + addr + '（“' + name + '”）');
    });
  }

  /* ----------------------------- 右键上下文菜单 ----------------------------- */
  function closeCtx() {
    if (ctxMenu && ctxMenu.parentNode) ctxMenu.parentNode.removeChild(ctxMenu);
    ctxMenu = null;
  }
  VarEdit.showContextMenu = function (x, y, id) {
    closeCtx();
    const el = symOf(id);
    if (!el) return;
    const hasSym = !!(el.ref && P.getSymbol(el.ref));
    const menu = document.createElement('div');
    menu.className = 've-context';
    menu.innerHTML = `
      <div class="ve-ctx-item" data-act="operand">✎ 修改操作数</div>
      <div class="ve-ctx-item ${hasSym ? '' : 'disabled'}" data-act="rename">🏷 重命名变量</div>
      <div class="ve-ctx-sep"></div>
      <div class="ve-ctx-item danger" data-act="delete">🗑 删除图元</div>`;
    document.body.appendChild(menu);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.querySelectorAll('.ve-ctx-item').forEach(it => {
      it.addEventListener('click', () => {
        const act = it.getAttribute('data-act');
        closeCtx();
        if (it.classList.contains('disabled')) return;
        if (act === 'operand') VarEdit.beginEditOperand(id);
        else if (act === 'rename') VarEdit.beginRename(id);
        else if (act === 'delete') { P.state.selectedId = id; P.Editor.deleteSelected(); }
      });
    });
    function onDown(e) { if (!menu.contains(e.target)) { closeCtx(); document.removeEventListener('mousedown', onDown, true); } }
    setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
    ctxMenu = menu;
  };

  /* ----------------------------- 公开入口 ----------------------------- */
  VarEdit.beginEditOperand = function (id) {
    const el = symOf(id);
    if (!el) return;
    if (!P.ELEM_TYPES[el.type].needRef) { P.toast && P.toast('该图元无操作数'); return; }
    openEditor(id, el.ref || '', 'operand');
  };
  VarEdit.beginRename = function (id) {
    const cur = currentSymbol(id);
    if (!cur) { P.toast && P.toast('该图元尚未关联变量'); return; }
    openEditor(id, cur.name || '', 'name');
  };

  P.VarEdit = VarEdit;
})(window.PLC = window.PLC || {});
