/* =========================================================================
 * editor.js — 梯形图(LAD)可视化编辑器
 * SVG 绘制、指令面板、选中/属性编辑、串并联编排、删除插入
 * ========================================================================= */
(function (P) {
  'use strict';

  const COL_W = 72, ELEM_W = 48, ELEM_H = 44, ROW_H = 60, RAIL_X = 30;
  // 能流(RLO)与母线采用博图(TIA Portal)默认绿色配色；C_TEXT 为配套的深绿文字色
  const C_ON = '#00b000', C_OFF = '#8a93a6', C_SEL = '#ffd54f', C_RAIL = '#00b000', C_TEXT = '#0a7d34';

  const Editor = {
    canvas: null, palette: null, inspector: null,
    init(refs) {
      this.canvas = refs.canvas; this.palette = refs.palette; this.inspector = refs.inspector;
      this.renderPalette();
      // 事件委托：① 单击选中图元（显示黄框）；② 已选中图元再次单击改变状态（仅限输入触点）
      this._toggleTimer = null;
      this.canvas.addEventListener('click', (e) => {
        const g = e.target.closest('[data-elem]');
        if (!g) return;
        const id = g.getAttribute('data-elem');
        // 已选中该图元 → 再次单击改变状态（仅输入触点 I 引用的常开/常闭触点）
        if (id === P.state.selectedId) {
          const loc = P.findElement(id);
          const el = loc && loc.list[loc.index].elem;
          if (el && P.ELEM_TYPES[el.type] && P.ELEM_TYPES[el.type].kind === 'contact') {
            const sym = P.getSymbol(el.ref);
            if (sym && sym.area === 'I') {
              // 延迟 200ms 执行切换：避免与“双击修改操作数”冲突——若紧接着触发 dblclick 则取消切换
              if (this._toggleTimer) clearTimeout(this._toggleTimer);
              const symRef = sym;
              this._toggleTimer = setTimeout(() => {
                this._toggleTimer = null;
                // 强制时操作的是 forcedValue（readBool 实际返回它），否则操作 value
                if (symRef.forced) { symRef.forcedValue = !symRef.forcedValue; symRef.value = symRef.forcedValue; }
                else { symRef.value = !symRef.value; }
                if (P.refreshAll) P.refreshAll();
              }, 200);
              return;
            }
          }
          return; // 非输入触点：保持选中，无其他操作
        }
        // 首次单击 → 选中（显示黄框）
        P.state.selectedId = id;
        this.render();
        P.onSelect && P.onSelect();
      });
      // 双击：内联修改操作数（变量）；若挂起切换计时器则取消，避免误切换
      this.canvas.addEventListener('dblclick', (e) => {
        const g = e.target.closest('[data-elem]');
        if (!g) return;
        if (this._toggleTimer) { clearTimeout(this._toggleTimer); this._toggleTimer = null; }
        if (P.VarEdit) P.VarEdit.beginEditOperand(g.getAttribute('data-elem'));
      });
      // 右键：上下文菜单（修改操作数 / 重命名变量 / 删除）
      this.canvas.addEventListener('contextmenu', (e) => {
        const g = e.target.closest('[data-elem]');
        if (g && P.VarEdit) { e.preventDefault(); P.VarEdit.showContextMenu(e.clientX, e.clientY, g.getAttribute('data-elem')); }
      });
    },

    /* ----------------------------- 指令面板 ----------------------------- */
    renderPalette() {
      const groups = [
        { title: '基本位逻辑', items: [
          { type: 'NO', icon: '| |', name: '常开' },
          { type: 'NC', icon: '|/|', name: '常闭' },
          { type: 'COIL', icon: '( )', name: '线圈' },
        ]},
        { title: '取反 / 置位复位', items: [
          { type: 'NEG_CONTACT', icon: '|¬|', name: '取反触点' },
          { type: 'NOT', icon: '(¬)', name: '反向线圈' },
          { type: 'SET', icon: '(S)', name: '置位线圈' },
          { type: 'RESET', icon: '(R)', name: '复位线圈' },
        ]},
        { title: '沿检测', items: [
          { type: 'P_CONTACT', icon: 'P↑', name: 'P触点' },
          { type: 'N_CONTACT', icon: 'N↓', name: 'N触点' },
          { type: 'P_COIL', icon: '(P)', name: 'P线圈' },
          { type: 'N_COIL', icon: '(N)', name: 'N线圈' },
        ]},
        { title: '定时器 / 计数器', items: [
          { type: 'TON', icon: 'TON', name: '接通延时' },
          { type: 'TOF', icon: 'TOF', name: '断开延时' },
          { type: 'TP', icon: 'TP', name: '脉冲' },
          { type: 'CTU', icon: 'CTU', name: '加计数' },
          { type: 'CTD', icon: 'CTD', name: '减计数' },
        ]},
      ];
      let html = '';
      for (const g of groups) {
        html += `<div class="pal-group-title">${g.title}</div>`;
        for (const it of g.items) {
          html += `<button class="palette-btn" draggable="true" data-type="${it.type}" title="拖入或点击后插入">
            <span class="pal-ico">${it.icon}</span><span class="pal-name">${it.name}</span></button>`;
        }
      }
      html += `<hr class="pal-sep">
        <button class="palette-btn branch-btn" data-act="branch" title="将选中图元并联一个对称支路">⫴ 并联支路</button>
        <button class="palette-btn branch-btn down" data-act="branch-down" title="从选中图元向下分流一条并联子路径">⤓ 向下分支</button>
        <button class="palette-btn branch-btn up" data-act="branch-up" title="从选中图元向上分流一条并联子路径">⤒ 向上分支</button>
        <button class="palette-btn del-btn" data-act="delete" title="删除选中图元">✕ 删除选中</button>
        <div class="pal-hint">提示：先选中一个图元，再点击指令插入到其后；可拖拽到画布空白处追加。</div>`;
      this.palette.innerHTML = html;

      // 点击插入
      this.palette.querySelectorAll('[data-type]').forEach(btn => {
        btn.addEventListener('click', () => this.insertAfterSelected(btn.getAttribute('data-type')));
        btn.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', JSON.stringify({ type: btn.getAttribute('data-type') })));
      });
      this.palette.querySelector('[data-act="branch"]').addEventListener('click', () => this.wrapBranch());
      this.palette.querySelector('[data-act="branch-down"]').addEventListener('click', () => this.wrapBranchDir('down'));
      this.palette.querySelector('[data-act="branch-up"]').addEventListener('click', () => this.wrapBranchDir('up'));
      this.palette.querySelector('[data-act="delete"]').addEventListener('click', () => this.deleteSelected());

      // 画布放置拖拽
      this.canvas.addEventListener('dragover', (e) => e.preventDefault());
      this.canvas.addEventListener('drop', (e) => {
        e.preventDefault();
        try {
          const d = JSON.parse(e.dataTransfer.getData('text/plain'));
          if (d.type) this.insertAfterSelected(d.type);
        } catch (_) {}
      });
    },

    /* ----------------------------- 插入/删除 ----------------------------- */
    insertAfterSelected(type) {
      const ref = P.makeElement(type, defaultRefFor(type));
      const sel = P.state.selectedId;
      if (sel) {
        const loc = P.findElement(sel);
        if (loc) {
          loc.list.splice(loc.index + 1, 0, { kind: 'elem', elem: ref });
          P.state.selectedId = ref.id;
          this.afterEdit(); return;
        }
      }
      // 无选中：追加到选中网络的第一个支路末尾
      const nw = this.currentNetwork();
      const rung = nw.rungs[nw.rungs.length - 1];
      rung.segments.push({ kind: 'elem', elem: ref });
      P.state.selectedId = ref.id;
      this.afterEdit();
    },

    wrapBranch() {
      const sel = P.state.selectedId;
      if (!sel) { P.toast && P.toast('请先选中一个图元'); return; }
      const loc = P.findElement(sel);
      if (!loc) return;
      const orig = loc.list[loc.index];
      const sibling = { kind: 'elem', elem: P.makeElement('NO', defaultRefFor('NO')) };
      const branch = { kind: 'branch', dir: 'both', paths: [[orig], [sibling]], inPower: false, outPower: false };
      loc.list[loc.index] = branch;
      // 选中新支路的元素便于编辑
      P.state.selectedId = sibling.elem.id;
      this.afterEdit();
    },

    // 方向分支：将选中图元作为“主轴路径”(mainIndex=0)，并向其下/上方并联一条子路径。
    // dir='down' 子路径向下分流；dir='up' 子路径向上分流。两者与主能流同色、方向明确。
    wrapBranchDir(dir) {
      const sel = P.state.selectedId;
      if (!sel) { P.toast && P.toast('请先选中一个图元'); return; }
      const loc = P.findElement(sel);
      if (!loc) return;
      const orig = loc.list[loc.index];
      const sibling = { kind: 'elem', elem: P.makeElement('NO', defaultRefFor('NO')) };
      const branch = {
        kind: 'branch',
        dir,                       // 'down' | 'up'
        mainIndex: 0,             // 选中图元留在主轴，子路径向其下/上方分流
        paths: [[orig], [sibling]],
        inPower: false, outPower: false,
      };
      loc.list[loc.index] = branch;
      P.state.selectedId = sibling.elem.id;
      this.afterEdit();
    },

    deleteSelected() {
      const sel = P.state.selectedId;
      if (!sel) return;
      const loc = P.findElement(sel);
      if (!loc) return;
      loc.list.splice(loc.index, 1);
      // 收拢空支路 / 单支路：将支路内容提升回父级
      if (loc.parent && loc.parent.kind === 'branch') {
        collapseBranch(loc.parent, loc.rung);
      }
      P.state.selectedId = null;
      this.afterEdit();
    },

    afterEdit() {
      if (P.refreshAll) P.refreshAll();
      this.render();
      P.onSelect && P.onSelect();
    },

    currentNetwork() {
      const id = P.state.selectedNetworkId;
      return P.state.program.networks.find(n => n.id === id) || P.state.program.networks[0];
    },

    select(id) { P.state.selectedId = id; this.render(); P.onSelect && P.onSelect(); },

    /* ----------------------------- 渲染画布 ----------------------------- */
    render() {
      if (!this.canvas) return;
      const prog = P.state.program;
      let svg = '';
      let yCursor = 0;
      const TITLE_H = 26, RAIL_PAD = 8, RUNG_GAP = 10, BOT_PAD = 12;
      for (const nw of prog.networks) {
        const isSel = nw.id === P.state.selectedNetworkId;
        // 每条梯级相对其主轴线(ry)的上/下延伸（像素）：含元件高度与并联支路、
        // 向下/向上分支的真实几何，由 _pathExtent 递归计算（非对称，支持方向分支）
        const ext = nw.rungs.map(r => this._pathExtent(r.segments));
        const maxUp = Math.max(0, ...ext.map(e => e.up));
        // 顶部留白：容纳首条梯级上探高度 + 母线外边距 + 标题呼吸区，
        // 确保不遮挡标题与上方网络
        const topPad = maxUp + RAIL_PAD + 12;
        // 预计算每条梯级的主轴 y 与母线顶/底，用于精确推进与背景高度
        const geo = [];
        let ry = yCursor + TITLE_H + topPad;
        for (let i = 0; i < nw.rungs.length; i++) {
          const e = ext[i];
          const railTop = ry - e.up - RAIL_PAD;     // 母线顶（含外边距）
          const railBot = ry + e.down + RAIL_PAD;   // 母线底（含外边距）
          geo.push({ up: e.up, down: e.down, railTop, railBot, ry });
          // 相邻梯级按其“内容下延 + 下条上探 + 母线外边距*2 + 间距”推进，
          // 使元件之间始终保留正间隙，杜绝并联/方向支路跨级遮挡
          ry = railBot + (i < nw.rungs.length - 1 ? (ext[i + 1].up + RAIL_PAD + RUNG_GAP) : BOT_PAD);
        }
        const first = geo[0], last = geo[geo.length - 1];
        const bgH = last.railBot + BOT_PAD - yCursor;
        const bgW = this._width(nw);
        svg += `<g class="nw-group" data-nw="${nw.id}">
          <rect class="nw-bg" x="6" y="${yCursor}" width="${bgW}" height="${bgH}" rx="6" fill="${isSel ? '#eaf7ec' : '#ffffff'}" stroke="${isSel ? '#00b000' : '#e2e6ee'}"/>
          <text class="nw-title" x="16" y="${yCursor + 18}">${escapeXml(nw.title)}</text>`;
        for (let i = 0; i < nw.rungs.length; i++) {
          const rung = nw.rungs[i];
          const g = geo[i];
          // 母线（电源轨）包裹整条梯级的所有支路（含元件 + 外边距），按方向非对称包裹
          const rw = this._measure(rung.segments);
          const rx = RAIL_X + rw;
          const lastOut = tailOut(rung.segments);
          svg += `<line x1="${RAIL_X}" y1="${g.railTop}" x2="${RAIL_X}" y2="${g.railBot}" stroke="${C_RAIL}" stroke-width="3"/>`;
          svg += `<line x1="${rx}" y1="${g.railTop}" x2="${rx}" y2="${g.railBot}" stroke="${lastOut ? C_ON : C_OFF}" stroke-width="3"/>`;
          svg += this._drawSegs(rung.segments, RAIL_X, g.ry, nw.id);
        }
        svg += `</g>`;
        yCursor += bgH + 8; // 网络之间留 8px 间距
      }
      const totalH = Math.max(yCursor + 20, 200);
      let totalW = 360;
      for (const nw of P.state.program.networks) totalW = Math.max(totalW, this._width(nw));
      this.canvas.innerHTML =
        `<svg class="lad-svg" width="${totalW}" height="${totalH}" xmlns="http://www.w3.org/2000/svg">${svg}</svg>`;
      // 网络标题点击切换选中网络
      this.canvas.querySelectorAll('[data-nw]').forEach(g => {
        g.addEventListener('click', (e) => {
          if (e.target.closest('[data-elem]')) return;
          P.state.selectedNetworkId = g.getAttribute('data-nw');
          this.render();
        });
      });
    },

    _width(nw) {
      let w = 0;
      for (const rung of nw.rungs) w = Math.max(w, this._measure(rung.segments));
      return Math.max(w + 60, 360);
    },
    _height(nw) {
      let h = 0;
      for (const rung of nw.rungs) h = Math.max(h, this._levels(rung.segments));
      return Math.max(h, 1) * ROW_H + 4;
    },
    _measure(segs) {
      let w = 0;
      for (const s of segs) {
        if (s.kind === 'elem') w += COL_W;
        else { let mw = 0; for (const p of s.paths) mw = Math.max(mw, this._measure(p)); w += mw; }
      }
      return w;
    },
    _levels(segs) {
      let lv = 0;
      for (const s of segs) {
        if (s.kind === 'elem') lv = Math.max(lv, 1);
        else { let m = 0; for (const p of s.paths) m = Math.max(m, this._levels(p)); lv = Math.max(lv, 1 + m); }
      }
      return lv;
    },
    // 某段相对其主轴线(传入的 y)的上/下延伸（像素），用于精确布局与防重叠。
    // - 元件：上下各 ELEM_H/2。
    // - 支路：按方向(dir)计算各路径偏移，再合并每条路径的上/下延伸。
    //   dir 缺省('both')：路径相对主轴居中（经典并联）；'down'：mainIndex 路径留在主轴，
    //   其余整体向下；'up'：其余整体向上。间距 S 自适应，且与 _drawBranch 保持一致。
    _segExtent(seg) {
      if (seg.kind === 'elem') return { up: ELEM_H / 2, down: ELEM_H / 2 };
      const offs = this._branchOffsets(seg);
      let up = 0, down = 0;
      seg.paths.forEach((p, j) => {
        const ext = this._pathExtent(p);
        const o = offs[j];
        // 路径中心在 y+o，其顶/底相对主轴为 o-ext.up / o+ext.down
        up = Math.max(up, Math.max(0, ext.up - o));
        down = Math.max(down, Math.max(0, ext.down + o));
      });
      return { up, down };
    },
    _pathExtent(segs) {
      let up = 0, down = 0;
      for (const s of segs) {
        const e = this._segExtent(s);
        up = Math.max(up, e.up);
        down = Math.max(down, e.down);
      }
      return { up, down };
    },
    // 计算支路各路径相对主轴 y 的像素偏移：
    //  'both'（默认/并联）：路径居中分布；'down'/'up'：mainIndex 路径留在主轴，其余单向堆叠
    _branchOffsets(seg) {
      let maxPathV = 0;
      for (const p of seg.paths) {
        const e = this._pathExtent(p);
        maxPathV = Math.max(maxPathV, e.up, e.down);
      }
      const S = Math.max(ROW_H, 2 * maxPathV);
      const n = seg.paths.length;
      if (seg.dir === 'down' || seg.dir === 'up') {
        const mi = (seg.mainIndex != null) ? seg.mainIndex : 0;
        const offs = new Array(n).fill(0);
        let k = 1;
        for (let j = 0; j < n; j++) {
          if (j === mi) continue;
          offs[j] = (seg.dir === 'down' ? 1 : -1) * k * S;
          k++;
        }
        return offs;
      }
      // 'both'：对称居中
      const offs = [];
      for (let j = 0; j < n; j++) offs.push((j - (n - 1) / 2) * S);
      return offs;
    },

    _drawSegs(segs, x, y, nwId) {
      let cx = x, out = '';
      for (const seg of segs) {
        if (seg.kind === 'elem') {
          out += this._drawElem(seg.elem, cx, y, nwId);
          cx += COL_W;
        } else {
          // _drawBranch 返回的是该支路的 SVG 字符串；宽度另行按各路径最大宽度推进
          out += this._drawBranch(seg, cx, y, nwId);
          let bw = 0;
          for (const p of seg.paths) bw = Math.max(bw, this._measure(p));
          cx += bw;
        }
      }
      return out;
    },

    _drawBranch(seg, x, y, nwId) {
      const offs = this._branchOffsets(seg);
      const n = seg.paths.length;
      let mw = 0; seg.paths.forEach(p => mw = Math.max(mw, this._measure(p)));
      // 支路内容顶/底（用于右母线竖线覆盖范围）
      let topY = y, botY = y;
      offs.forEach(o => { topY = Math.min(topY, y + o); botY = Math.max(botY, y + o); });
      let out = '';
      let anyOn = false;
      for (let j = 0; j < n; j++) {
        const py = y + offs[j];
        // 分支节点处的连接线：从主轴(x,y)竖直引到该路径起点(x,py)。
        // 主轴路径(offset=0)为零长线，自然由元件左短接线衔接；方向由此连线直观呈现。
        const col = seg.inPower ? C_ON : C_OFF;
        out += line(x, y, x, py, col, 2.5);
        out += this._drawSegs(seg.paths[j], x, py, nwId);
        const endX = x + this._measure(seg.paths[j]);
        // 路径末端连到右母线
        const lastSeg = seg.paths[j][seg.paths[j].length - 1];
        const lastOut = lastSeg ? (lastSeg.kind === 'elem' ? lastSeg.elem.outPower : lastSeg.outPower) : false;
        const pcol = lastOut ? C_ON : C_OFF;
        out += line(endX, py, x + mw, py, pcol, 2.5);
        if (seg.paths[j].outPower) anyOn = true;
      }
      // 分支节点标记：在分流点(x,y)绘制小圆点，使“向下/向上”分流的连接处清晰可辨
      out += `<circle cx="${x}" cy="${y}" r="3.4" fill="${seg.inPower ? C_ON : C_OFF}" stroke="#ffffff" stroke-width="1"/>`;
      // 右母线竖线（覆盖所有路径末端），与左/右母线同色（能流绿 / 断开灰）
      out += line(x + mw, topY, x + mw, botY, anyOn ? C_ON : C_OFF, 2.5);
      return out;
    },

    _drawElem(e, x, y, nwId) {
      const on = e.energized || (P.state.running && e.outPower);
      const sel = e.id === P.state.selectedId;
      const stubIn = e.inPower ? C_ON : C_OFF;
      const stubOut = e.outPower ? C_ON : C_OFF;
      const left = x + (COL_W - ELEM_W) / 2;
      const right = left + ELEM_W;
      let s = '';
      // 左/右短接线
      s += line(x, y, left, y, stubIn, 2.5);
      s += line(right, y, x + COL_W, y, stubOut, 2.5);
      const col = on ? C_ON : C_OFF;
      const meta = P.ELEM_TYPES[e.type];
      const refTxt = e.ref || '???';
      const symName = (e.ref && P.getSymbol(e.ref) && P.getSymbol(e.ref).name) ? P.getSymbol(e.ref).name : '';
      const labelTxt = symName ? (refTxt + ' · ' + symName) : refTxt;
      // 仿真模式下：引用输入(I)的触点可点击切换，加高亮类与提示
      let gClass = 'elem' + (sel ? ' sel' : '');
      let gTitle = '';
      if (meta.kind === 'contact' && P.state.running) {
        const sym = P.getSymbol(e.ref);
        if (sym && sym.area === 'I') {
          gClass += ' toggleable-contact';
          gTitle = `<title>仿真中：点击切换输入 ${escapeXml(e.ref)}（当前 ${sym.value ? '1' : '0'}）</title>`;
        }
      }
      const g = `<g class="${gClass}" data-elem="${e.id}" style="cursor:pointer">${gTitle}
        ${sel ? `<rect x="${left - 4}" y="${y - ELEM_H / 2 - 4}" width="${ELEM_W + 8}" height="${ELEM_H + 8}" rx="4" fill="none" stroke="${C_SEL}" stroke-width="2"/>` : ''}
        ${gClass.indexOf('toggleable-contact') >= 0 ? `<rect class="elem-hit" x="${left - 4}" y="${y - ELEM_H / 2 - 4}" width="${ELEM_W + 8}" height="${ELEM_H + 8}" rx="6"/>` : ''}`;
      let sym = '';
      if (meta.kind === 'contact') {
        sym += line(left, y - ELEM_H / 2, left, y + ELEM_H / 2, '#37474f', 3);
        sym += line(right, y - ELEM_H / 2, right, y + ELEM_H / 2, '#37474f', 3);
        if (on) sym += line(left, y - ELEM_H / 2, right, y + ELEM_H / 2, col, 3);
        else {
          sym += line(left, y - ELEM_H / 2, (left + right) / 2 - 4, y, col, 3);
          sym += line((left + right) / 2 + 4, y, right, y + ELEM_H / 2, col, 3);
        }
        const cx = (left + right) / 2;
        if (e.type === 'NC') sym += line(cx - 8, y - 8, cx + 8, y + 8, '#37474f', 2);
        else if (e.type === 'NEG_CONTACT') sym += `<text x="${cx}" y="${y + 5}" text-anchor="middle" font-size="15" font-weight="bold" fill="${on ? C_ON : '#37474f'}">¬</text>`;
        else if (e.type === 'P_CONTACT') sym += `<text x="${cx}" y="${y + 5}" text-anchor="middle" font-size="13" font-weight="bold" fill="${on ? C_ON : '#37474f'}">P</text>`;
        else if (e.type === 'N_CONTACT') sym += `<text x="${cx}" y="${y + 5}" text-anchor="middle" font-size="13" font-weight="bold" fill="${on ? C_ON : '#37474f'}">N</text>`;
      } else if (meta.kind === 'coil') {
        sym += roundRect(left, y - ELEM_H / 2, ELEM_W, ELEM_H, ELEM_H / 2, on ? C_ON : '#37474f', on ? '#e6f5ea' : '#fff', 3);
        const cx = (left + right) / 2;
        if (e.type === 'COIL') {
          sym += line(cx, y - ELEM_H / 2 + 6, cx, y + ELEM_H / 2 - 6, on ? C_ON : '#37474f', 2);
        } else {
          const marker = { NOT: '¬', SET: 'S', RESET: 'R', P_COIL: 'P', N_COIL: 'N' }[e.type] || '';
          sym += `<text x="${cx}" y="${y + 5}" text-anchor="middle" font-size="15" font-weight="bold" fill="${on ? C_ON : '#37474f'}">${marker}</text>`;
        }
      } else {
        // 定时器/计数器方框
        sym += roundRect(left, y - ELEM_H / 2, ELEM_W, ELEM_H, 6, on ? C_ON : '#37474f', on ? '#e6f5ea' : '#fff', 3);
        sym += `<text x="${x + COL_W / 2}" y="${y - 2}" text-anchor="middle" font-size="11" font-weight="bold" fill="${on ? C_TEXT : '#37474f'}">${meta.sym}</text>`;
        const pv = e.type.startsWith('T') ? 'PT=' + e.preset + 's' : 'PV=' + e.preset;
        sym += `<text x="${x + COL_W / 2}" y="${y + 12}" text-anchor="middle" font-size="9" fill="#607d8b">${pv}</text>`;
      }
      s += g + sym + `</g>`;
      // 地址标签（在图元下方）；存在符号名时一并显示，重命名后所有引用同步
      s += `<text x="${x + COL_W / 2}" y="${y + ELEM_H / 2 + 12}" text-anchor="middle" font-size="10" fill="${on ? C_TEXT : '#607d8b'}">${escapeXml(labelTxt)}</text>`;
      return s;
    },

    /* ----------------------------- 属性巡视窗 ----------------------------- */
    renderInspector() {
      const ins = this.inspector;
      if (!ins) return;
      const id = P.state.selectedId;
      const loc = id ? P.findElement(id) : null;
      const e = loc ? loc.list[loc.index].elem : null;
      if (!e) {
        ins.innerHTML = `<div class="insp-empty">未选中图元。<br>点击画布中的触点/线圈/定时器，或在右侧指令面板点击以插入新图元。</div>`;
        return;
      }
      const meta = P.ELEM_TYPES[e.type];
      let html = `<div class="insp-title">${meta.label}</div>`;
      html += `<div class="insp-row"><span>类型</span><b>${e.type}</b></div>`;

      if (meta.needRef) {
        const pool = refPoolFor(e.type);
        const optLabel = (a) => { const s = P.getSymbol(a); return (s && s.name) ? `${a} · ${s.name}` : a; };
        html += `<div class="insp-row"><span>操作数</span>
          <select id="insp-ref">${pool.map(a => `<option value="${a}" ${a === e.ref ? 'selected' : ''}>${escapeXml(optLabel(a))}</option>`).join('')}</select></div>`;
      }
      if (meta.kind === 'timer') {
        html += `<div class="insp-row"><span>预设 PT(秒)</span><input id="insp-preset" type="number" min="0.1" step="0.1" value="${e.preset}"></div>`;
        html += `<div class="insp-row"><span>分频系数</span><input id="insp-divide" type="number" min="1" step="1" value="${e.divide}"><span class="hint">1=不分频</span></div>`;
        html += `<div class="insp-row"><span>当前 ET</span><b>${e.et.toFixed(2)}s</b></div>`;
      }
      if (meta.kind === 'counter') {
        html += `<div class="insp-row"><span>预设 PV</span><input id="insp-preset" type="number" min="1" step="1" value="${e.preset}"></div>`;
        html += `<div class="insp-row"><span>当前 CV</span><b>${e.cv}</b></div>`;
      }
      html += `<div class="insp-row"><span>状态</span><b style="color:${e.energized ? C_ON : '#90a4ae'}">${e.energized ? '导通' : '断开'}</b></div>`;
      html += `<div class="insp-actions"><button id="insp-del" class="btn-danger">删除图元</button></div>`;
      ins.innerHTML = html;

      const refSel = ins.querySelector('#insp-ref');
      if (refSel) refSel.addEventListener('change', () => { e.ref = refSel.value; this.afterEdit(); });
      const pSel = ins.querySelector('#insp-preset');
      if (pSel) pSel.addEventListener('change', () => { e.preset = Math.max(0.1, parseFloat(pSel.value) || (meta.kind === 'timer' ? 2 : 3)); this.afterEdit(); });
      const dSel = ins.querySelector('#insp-divide');
      if (dSel) dSel.addEventListener('change', () => { e.divide = Math.max(1, parseInt(dSel.value) || 1); this.afterEdit(); });
      ins.querySelector('#insp-del').addEventListener('click', () => this.deleteSelected());
    },
  };

  /* ----------------------------- 工具函数 ----------------------------- */
  function line(x1, y1, x2, y2, color, w) {
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w || 2}" stroke-linecap="round"/>`;
  }
  function roundRect(x, y, w, h, r, stroke, fill, sw) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw || 2}"/>`;
  }
  function escapeXml(s) { return String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c])); }
  function defaultRefFor(type) {
    const meta = P.ELEM_TYPES[type];
    if (!meta.needRef) return '';
    if (meta.kind === 'timer') return 'T1';
    if (meta.kind === 'counter') return 'C1';
    if (meta.kind === 'coil') return 'Q0.0';
    return 'I0.0'; // 触点类默认输入
  }
  function refPoolFor(type) {
    const meta = P.ELEM_TYPES[type];
    if (meta.kind === 'timer') return P.listSymbols('T').map(s => s.area + s.number);
    if (meta.kind === 'counter') return P.listSymbols('C').map(s => s.area + s.number);
    if (meta.kind === 'coil') return P.listSymbols('Q').map(s => s.area + s.number + '.' + s.bit)
      .concat(P.listSymbols('M').map(s => s.area + s.number + '.' + s.bit));
    return P.listSymbols('I').map(s => s.area + s.number + '.' + s.bit)
      .concat(P.listSymbols('Q').map(s => s.area + s.number + '.' + s.bit))
      .concat(P.listSymbols('M').map(s => s.area + s.number + '.' + s.bit));
  }

  P.Editor = Editor;
  /* ----------------------------- 支路收拢/工具 ----------------------------- */
  // 求串联序列末端输出能流（用于右母线着色）
  function tailOut(segs) {
    let p = false;
    for (const s of segs) p = (s.kind === 'elem') ? s.elem.outPower : s.outPower;
    return !!p;
  }

  // 删除图元后收拢空/单支路：将唯一支路内容提升回父级
  function collapseBranch(branch, rung) {
    branch.paths = branch.paths.filter(p => p.length > 0);
    if (branch.paths.length <= 1) {
      const cont = findSegContainer(rung.segments, branch);
      if (!cont) return;
      const repl = branch.paths.length === 1 ? branch.paths[0] : [];
      cont.list.splice(cont.index, 1, ...repl);
    }
  }
  function findSegContainer(segs, target) {
    for (let i = 0; i < segs.length; i++) {
      if (segs[i] === target) return { list: segs, index: i };
      if (segs[i].kind === 'branch') {
        for (const p of segs[i].paths) {
          const r = findSegContainer(p, target);
          if (r) return r;
        }
      }
    }
    return null;
  }

  P.Editor = Editor;
})(window.PLC = window.PLC || {});
