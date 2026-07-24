/* =========================================================================
 * model.js — 数据模型与全局状态
 * 西门子PLC仿真软件：符号表、梯形图程序结构、工具函数
 * 所有模块挂载到全局 PLC 命名空间，便于直接以 file:// 打开运行
 * ========================================================================= */
(function (P) {
  'use strict';

  // 存储区定义
  P.AREAS = ['I', 'Q', 'M', 'T', 'C'];
  P.AREA_LABEL = { I: '输入', Q: '输出', M: '位存储', T: '定时器', C: '计数器' };

  // 指令类型
  P.ELEM_TYPES = {
    NO:   { label: '常开触点', sym: '| |', needRef: true,  isBox: false, kind: 'contact' },
    NC:   { label: '常闭触点', sym: '|/|', needRef: true,  isBox: false, kind: 'contact' },
    COIL: { label: '线圈',     sym: '( )', needRef: true,  isBox: false, kind: 'coil' },
    // —— 新增位逻辑元件 ——
    NEG_CONTACT: { label: '取反触点',     sym: '|¬|', needRef: true, isBox: false, kind: 'contact' },
    NOT:         { label: '反向输出线圈', sym: '(¬)', needRef: true, isBox: false, kind: 'coil' },
    SET:         { label: '置位线圈',     sym: '(S)', needRef: true, isBox: false, kind: 'coil' },
    RESET:       { label: '复位线圈',     sym: '(R)', needRef: true, isBox: false, kind: 'coil' },
    P_CONTACT:   { label: 'P触点(上升沿)', sym: 'P↑', needRef: true, isBox: false, kind: 'contact' },
    N_CONTACT:   { label: 'N触点(下降沿)', sym: 'N↓', needRef: true, isBox: false, kind: 'contact' },
    P_COIL:      { label: 'P线圈(上升沿)', sym: '(P)', needRef: true, isBox: false, kind: 'coil' },
    N_COIL:      { label: 'N线圈(下降沿)', sym: '(N)', needRef: true, isBox: false, kind: 'coil' },
    // —— 定时器 / 计数器 ——
    TON:  { label: '接通延时', sym: 'TON', needRef: true,  isBox: true, kind: 'timer' },
    TOF:  { label: '断开延时', sym: 'TOF', needRef: true,  isBox: true, kind: 'timer' },
    TP:   { label: '脉冲',     sym: 'TP',  needRef: true,  isBox: true, kind: 'timer' },
    CTU:  { label: '加计数',   sym: 'CTU', needRef: true,  isBox: true, kind: 'counter' },
    CTD:  { label: '减计数',   sym: 'CTD', needRef: true,  isBox: true, kind: 'counter' },
  };

  // 全局状态
  P.state = {
    symbols: {},          // key: 地址字符串 -> symbol 对象
    symbolOrder: [],      // 变量表展示顺序
    program: { networks: [] },
    selectedId: null,     // 当前选中的图元/支路 id
    selectedNetworkId: null,
    running: false,
  };

  let _idSeq = 1;
  P.uid = (p) => `${p || 'e'}_${(_idSeq++).toString(36)}`;

  /* ----------------------------- 符号表 ----------------------------- */
  P.addrKey = function (area, number, bit) {
    if (area === 'T' || area === 'C') return `${area}${number}`;
    return `${area}${number}.${bit == null ? 0 : bit}`;
  };

  P.getSymbol = function (addr) { return P.state.symbols[addr]; };

  P.listSymbols = function (area) {
    return P.state.symbolOrder
      .map(a => P.state.symbols[a])
      .filter(s => !area || s.area === area);
  };

  P.addSymbol = function (s) {
    const addr = P.addrKey(s.area, s.number, s.bit);
    if (P.state.symbols[addr]) return P.state.symbols[addr];
    const sym = {
      id: P.uid('s'),
      area: s.area,
      number: s.number,
      bit: (s.area === 'T' || s.area === 'C') ? undefined : (s.bit || 0),
      name: s.name || '',
      type: s.type || 'BOOL',
      value: s.value != null ? s.value : (s.area === 'I' ? false : false),
      forced: false,
      forcedValue: false,
      preset: s.preset != null ? s.preset : (s.area === 'T' ? 2 : 3),
    };
    P.state.symbols[addr] = sym;
    P.state.symbolOrder.push(addr);
    return sym;
  };

  P.removeSymbol = function (addr) {
    if (!P.state.symbols[addr]) return;
    delete P.state.symbols[addr];
    P.state.symbolOrder = P.state.symbolOrder.filter(a => a !== addr);
  };

  /* --------------------------- 变量名 / 地址解析 --------------------------- */
  // 按符号名查找变量（大小写不敏感、去空格）
  P.findSymbolByName = function (name) {
    const n = String(name == null ? '' : name).trim().toLowerCase();
    if (!n) return null;
    for (const addr of P.state.symbolOrder) {
      const s = P.state.symbols[addr];
      if (s.name && s.name.trim().toLowerCase() === n) return s;
    }
    return null;
  };

  // 解析地址字符串，返回规范化的地址键（如 I0.0 / Q0.1 / M2.3 / T1 / C1）；非法返回 null
  P.normalizeAddr = function (token) {
    const m = String(token || '').trim().toUpperCase().match(/^([IQMT])(\d{1,4})(?:\.(\d{1,3}))?$/);
    if (!m) return null;
    const area = m[1];
    const number = parseInt(m[2], 10);
    if (area === 'T' || area === 'C') return P.addrKey(area, number);
    const bit = m[3] != null ? parseInt(m[3], 10) : 0;
    return P.addrKey(area, number, bit);
  };

  // 为某区域分配下一个空闲地址
  P.nextFreeAddress = function (area) {
    if (area === 'T' || area === 'C') {
      let n = 1;
      while (P.getSymbol(area + n)) n++;
      return P.addrKey(area, n);
    }
    for (let num = 0; num < 256; num++)
      for (let bit = 0; bit < 8; bit++) {
        const a = P.addrKey(area, num, bit);
        if (!P.getSymbol(a)) return a;
      }
    return P.addrKey(area, 0, 0);
  };

  // 确保某地址存在（不存在则按 token 自动创建），返回符号对象
  P.ensureSymbol = function (addr, opts) {
    const s = P.getSymbol(addr);
    if (s) return s;
    const m = String(addr).match(/^([IQMT])(\d+)(?:\.(\d+))?$/);
    if (!m) return null;
    const area = m[1];
    const number = parseInt(m[2], 10);
    const bit = m[3] != null ? parseInt(m[3], 10) : 0;
    const type = area === 'T' ? 'TIMER' : area === 'C' ? 'COUNTER' : 'BOOL';
    return P.addSymbol(Object.assign({ area, number, bit, type }, opts || {}));
  };

  /* --------------------------- 运行时读写 --------------------------- */
  // 读取一个 BOOL 量（输入可被强制覆盖）
  P.readBool = function (addr) {
    const s = P.state.symbols[addr];
    if (!s) return false;
    if (s.area === 'I' && s.forced) return !!s.forcedValue;
    return !!s.value;
  };

  // 线圈写入（仅非输入区）
  P.writeBool = function (addr, val) {
    const s = P.state.symbols[addr];
    if (!s) return;
    if (s.area === 'I') return; // 输入不可被程序写
    s.value = !!val;
  };

  // 取/设定时器、计数器运行时状态
  P.getTC = function (addr) { return P._tc && P._tc[addr]; };
  P._tc = {}; // addr -> { et, cv, q, prevIn, kind }

  /* --------------------------- 图元与程序 --------------------------- */
  P.makeElement = function (type, ref) {
    const meta = P.ELEM_TYPES[type];
    const e = {
      id: P.uid('el'),
      type,
      ref: ref || '',
      preset: meta && meta.kind === 'timer' ? 2 : 3, // PT(s) 或 PV
      divide: 1,            // 分频系数（组态）
      // 运行时
      inPower: false,
      outPower: false,
      energized: false,
      et: 0, cv: 0, q: false, prevIn: false,
      _prevOperand: false,  // 边沿触点：上一扫描周期被监视操作数的值
      active: false,        // TP 脉冲激活
    };
    return e;
  };

  P.makeNetwork = function (title) {
    return {
      id: P.uid('nw'),
      title: title || '网络',
      rungs: [{ segments: [] }],
    };
  };

  P.addNetwork = function (title) {
    const nw = P.makeNetwork(title);
    P.state.program.networks.push(nw);
    return nw;
  };

  // 收集程序中被引用的全部地址（触点/线圈/定时器/计数器 elem.ref），
  // 供右侧“在线监控”栏同步显示：仅展示梯形图中实际使用的单元
  P.collectReferencedAddrs = function () {
    const set = new Set();
    for (const nw of P.state.program.networks)
      for (const rung of nw.rungs)
        walk(rung.segments);
    function walk(segs) {
      for (const seg of segs) {
        if (seg.kind === 'elem') {
          if (seg.elem.ref) set.add(seg.elem.ref);
        } else if (seg.kind === 'branch') {
          for (const path of seg.paths) walk(path);
        }
      }
    }
    return set;
  };

  // 清空梯形图：移除全部程序网络，并对符号表执行“切复位”（清值、清强制、清 T/C 累计），
  // 使梯形图编辑区与右侧在线监控栏均恢复为空白且状态一致
  P.clearProgram = function () {
    P.stopSim();
    P.state.program.networks = [];
    P.state.selectedId = null;
    P.state.selectedNetworkId = null;
    // 切复位：清空所有符号运行时值与强制状态、定时器/计数器累计
    P.state.symbolOrder.forEach(addr => {
      const s = P.state.symbols[addr];
      s.value = false; s.forced = false; s.forcedValue = false;
      s.et = 0; s.cv = 0; s.q = false;
    });
    P.engine.cycle = 0;
    if (P.onSimState) P.onSimState(false);
  };

  // 定位：在某个 segments 列表中查找元素 id，返回 {parent, index, list}
  P.findInSegments = function (segments, id, parent) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.kind === 'elem' && seg.elem.id === id) {
        return { list: segments, index: i, parent };
      }
      if (seg.kind === 'branch') {
        const r = P.findInSegments(seg.paths[0], id, seg); // 简化：存于第一支路
        if (r) return r;
        for (const path of seg.paths) {
          const rr = P.findInSegments(path, id, seg);
          if (rr) return rr;
        }
      }
    }
    return null;
  };

  P.findElement = function (id) {
    for (const nw of P.state.program.networks) {
      for (const rung of nw.rungs) {
        const r = P.findInSegments(rung.segments, id);
        if (r) return { ...r, network: nw, rung };
      }
    }
    return null;
  };

  /* --------------------------- 默认数据 --------------------------- */
  P.seedDefaults = function () {
    // 输入 I0.0 - I0.7
    for (let i = 0; i < 8; i++) P.addSymbol({ area: 'I', number: 0, bit: i, name: 'Input_' + i, type: 'BOOL' });
    // 额外输入 I1.0 / I1.1 用于方向分支示例
    P.addSymbol({ area: 'I', number: 1, bit: 0, name: 'Input_8', type: 'BOOL' });
    P.addSymbol({ area: 'I', number: 1, bit: 1, name: 'Input_9', type: 'BOOL' });
    // 输出 Q0.0 - Q0.7
    for (let i = 0; i < 8; i++) P.addSymbol({ area: 'Q', number: 0, bit: i, name: 'Output_' + i, type: 'BOOL' });
    // 位存储 M0.0 - M1.7
    for (let n = 0; n < 2; n++)
      for (let b = 0; b < 8; b++) P.addSymbol({ area: 'M', number: n, bit: b, name: 'Mem_' + n + '_' + b, type: 'BOOL' });
    // 定时器
    for (let i = 1; i <= 4; i++) P.addSymbol({ area: 'T', number: i, name: 'Timer_' + i, type: 'TIMER', preset: 2 });
    // 计数器
    for (let i = 1; i <= 4; i++) P.addSymbol({ area: 'C', number: i, name: 'Counter_' + i, type: 'COUNTER', preset: 3 });

    // 示例程序：可直接仿真看到效果
    const nw1 = P.addNetwork('网络 1：起保停（常开/线圈）');
    nw1.rungs[0].segments = [
      { kind: 'elem', elem: P.makeElement('NO', 'I0.0') },
      { kind: 'elem', elem: P.makeElement('COIL', 'Q0.0') },
    ];

    const nw2 = P.addNetwork('网络 2：接通延时 TON');
    const t1 = P.makeElement('TON', 'T1'); t1.preset = 2;
    nw2.rungs[0].segments = [
      { kind: 'elem', elem: P.makeElement('NC', 'I0.1') },
      { kind: 'elem', elem: t1 },
      { kind: 'elem', elem: P.makeElement('COIL', 'Q0.1') },
    ];

    const nw3 = P.addNetwork('网络 3：加计数 CTU');
    const c1 = P.makeElement('CTU', 'C1'); c1.preset = 3;
    nw3.rungs[0].segments = [
      { kind: 'elem', elem: P.makeElement('NO', 'I0.2') },
      { kind: 'elem', elem: c1 },
      { kind: 'elem', elem: P.makeElement('COIL', 'Q0.2') },
    ];

    // 网络 4：置位/复位锁存（SET/RESET 保持）
    const nw4 = P.addNetwork('网络 4：置位/复位锁存（SET/RESET）');
    nw4.rungs[0].segments = [
      { kind: 'elem', elem: P.makeElement('NO', 'I0.3') },
      { kind: 'elem', elem: P.makeElement('SET', 'M0.0') },
    ];
    nw4.rungs[0].segments.push({ kind: 'elem', elem: P.makeElement('NO', 'I0.4') });
    nw4.rungs[0].segments.push({ kind: 'elem', elem: P.makeElement('RESET', 'M0.0') });
    nw4.rungs[0].segments.push({ kind: 'elem', elem: P.makeElement('COIL', 'Q0.3') });

    // 网络 5：上升沿检测（P 触点单扫描导通 + P 线圈单扫描脉冲）
    const nw5 = P.addNetwork('网络 5：上升沿检测（P触点 / P线圈）');
    nw5.rungs[0].segments = [
      { kind: 'elem', elem: P.makeElement('P_CONTACT', 'I0.5') },
      { kind: 'elem', elem: P.makeElement('COIL', 'Q0.4') },
    ];
    // P 线圈把 M0.1 置为一个扫描周期的脉冲，再由下一梯级把脉冲传到 Q0.5
    nw5.rungs.push({ segments: [
      { kind: 'elem', elem: P.makeElement('NO', 'I0.5') },
      { kind: 'elem', elem: P.makeElement('P_COIL', 'M0.1') },
    ]});
    nw5.rungs.push({ segments: [
      { kind: 'elem', elem: P.makeElement('NO', 'M0.1') },
      { kind: 'elem', elem: P.makeElement('COIL', 'Q0.5') },
    ]});

    // 网络 6：向下分支（能流从主轴向下分流）— I0.6 与 I0.7 任一为 1 即驱动 Q0.6
    const nw6 = P.addNetwork('网络 6：向下分支（能流向下分流）');
    nw6.rungs[0].segments = [{
      kind: 'branch', dir: 'down', mainIndex: 0, inPower: false, outPower: false,
      paths: [
        [{ kind: 'elem', elem: P.makeElement('NO', 'I0.6') }, { kind: 'elem', elem: P.makeElement('COIL', 'Q0.6') }],
        [{ kind: 'elem', elem: P.makeElement('NO', 'I0.7') }, { kind: 'elem', elem: P.makeElement('COIL', 'Q0.6') }],
      ],
    }];

    // 网络 7：向上分支（能流从主轴向上分流）— I1.0 与 I1.1 任一为 1 即驱动 Q0.7
    const nw7 = P.addNetwork('网络 7：向上分支（能流向上分流）');
    nw7.rungs[0].segments = [{
      kind: 'branch', dir: 'up', mainIndex: 0, inPower: false, outPower: false,
      paths: [
        [{ kind: 'elem', elem: P.makeElement('NO', 'I1.0') }, { kind: 'elem', elem: P.makeElement('COIL', 'Q0.7') }],
        [{ kind: 'elem', elem: P.makeElement('NO', 'I1.1') }, { kind: 'elem', elem: P.makeElement('COIL', 'Q0.7') }],
      ],
    }];

    // 选中第一个网络
    P.state.selectedNetworkId = P.state.program.networks[0].id;
  };

})(window.PLC = window.PLC || {});
