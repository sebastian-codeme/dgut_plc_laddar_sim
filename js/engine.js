/* =========================================================================
 * engine.js — PLC 仿真引擎
 * 扫描周期模型：读取输入 -> 自左向右执行各网络 -> 写出输出
 * 支持触点/线圈、定时器(TON/TOF/TP)、计数器(CTU/CTD)、串并联能流
 * ========================================================================= */
(function (P) {
  'use strict';

  const E = {
    scanInterval: 100,   // ms
    dt: 0.1,             // 每次扫描的时间步长（秒）
    cycle: 0,
    timer: null,
  };
  P.engine = E;

  // 计算单条串联支路的能流，返回 outPower；同时写回每个节点的 inPower/outPower 供可视化
  // sideEffect=true 时推进定时器/计数器内部状态（扫描周期调用）
  function computePower(segments, power, sideEffect) {
    let p = power;
    for (const seg of segments) {
      if (seg.kind === 'elem') {
        seg.elem.inPower = p;
        seg.elem.outPower = evalElem(seg.elem, p, !!sideEffect);
      } else {
        seg.inPower = p;
        let any = false;
        for (const path of seg.paths) {
          if (computePower(path, p, sideEffect)) any = true;
        }
        seg.outPower = any;
      }
      p = (seg.kind === 'elem') ? seg.elem.outPower : seg.outPower;
    }
    return p;
  }
  P.computePower = computePower;

  // 计算单个图元的输出能流
  // sideEffect=true 时推进定时器/计数器内部状态（扫描用）
  function evalElem(e, inPower, sideEffect) {
    const meta = P.ELEM_TYPES[e.type];
    if (!meta) return false;
    let out = false;

    if (e.type === 'NO') {
      out = inPower && P.readBool(e.ref);
      e.energized = out;
    } else if (e.type === 'NC') {
      out = inPower && !P.readBool(e.ref);
      e.energized = out;
    } else if (e.type === 'COIL') {
      e.energized = inPower;
      if (sideEffect) P.writeBool(e.ref, inPower);
      out = inPower;
    } else if (e.type === 'NOT') {
      // 反向输出线圈：线圈输出 = 输入条件的反相，并锁存到操作数
      e.energized = !inPower;
      if (sideEffect) P.writeBool(e.ref, !inPower);
      out = inPower;
    } else if (e.type === 'SET') {
      // 置位线圈：输入条件满足时将操作数置位并保持（锁存），否则保持原值
      if (inPower && sideEffect) P.writeBool(e.ref, true);
      e.energized = inPower;
      out = inPower;
    } else if (e.type === 'RESET') {
      // 复位线圈：输入条件满足时将操作数复位并保持（锁存），否则保持原值
      if (inPower && sideEffect) P.writeBool(e.ref, false);
      e.energized = inPower;
      out = inPower;
    } else if (e.type === 'P_CONTACT' || e.type === 'N_CONTACT') {
      // 沿检测触点：监视操作数自身的上升/下降沿，仅在沿到来的一个扫描周期导通
      const cur = P.readBool(e.ref);
      const rising = !e._prevOperand && cur;
      const falling = e._prevOperand && !cur;
      const edge = e.type === 'P_CONTACT' ? rising : falling;
      out = inPower && edge;
      e.energized = out;
      if (sideEffect) e._prevOperand = cur;
    } else if (e.type === 'P_COIL' || e.type === 'N_COIL') {
      // 沿检测线圈：监视输入条件(能流)的上升/下降沿，沿到来时输出一个扫描周期的脉冲
      const rising = !e._prevIn && inPower;
      const falling = e._prevIn && !inPower;
      const edge = e.type === 'P_COIL' ? rising : falling;
      if (sideEffect) P.writeBool(e.ref, edge);
      e.energized = edge;
      out = inPower;
      if (sideEffect) e._prevIn = inPower;
    } else if (meta.kind === 'timer') {
      out = evalTimer(e, inPower, sideEffect);
    } else if (meta.kind === 'counter') {
      out = evalCounter(e, inPower, sideEffect);
    }
    return out;
  }

  function evalTimer(e, inPower, sideEffect) {
    const pt = Math.max(0.01, e.preset);
    const rising = inPower && !e.prevIn;
    const falling = !inPower && e.prevIn;

    if (e.type === 'TON') {
      // 接通延时：IN 持续 PT 后 Q 置位
      if (inPower) {
        if (sideEffect) e.et += E.dt;
        e.q = e.et >= pt;
      } else {
        if (sideEffect) e.et = 0;
        e.q = false;
      }
    } else if (e.type === 'TOF') {
      // 断开延时：IN 断开后 Q 保持 PT 再复位
      if (inPower) {
        if (sideEffect) e.et = 0;
        e.q = true;
      } else {
        if (sideEffect) e.et += E.dt;
        e.q = e.et < pt;
      }
    } else if (e.type === 'TP') {
      // 脉冲：IN 上升沿触发，Q 持续 PT
      if (rising) { e.active = true; if (sideEffect) e.et = 0; }
      if (e.active) {
        if (sideEffect) e.et += E.dt;
        if (e.et >= pt) e.active = false;
      }
      e.q = e.active;
    }

    // 分频：当启用分频时，按 divide 对脉冲节拍做二分频输出
    let out = e.q;
    if (sideEffect && e.divide > 1 && e.q) {
      // 仅在 Q 为真时按扫描节拍计数，达到 divide 个周期翻转一次
      e._divCnt = (e._divCnt || 0) + 1;
      if (e._divCnt >= e.divide) { e._divCnt = 0; e._divState = !e._divState; }
      out = e.divide > 1 ? (e._divState || false) : e.q;
    }
    if (sideEffect) e.prevIn = inPower;
    e.energized = e.q;
    return out;
  }

  function evalCounter(e, inPower, sideEffect) {
    const pv = Math.max(1, Math.round(e.preset));
    const rising = inPower && !e.prevIn;
    const falling = !inPower && e.prevIn;

    if (e.type === 'CTU') {
      if (rising && sideEffect) e.cv += 1;
      e.q = e.cv >= pv;
    } else if (e.type === 'CTD') {
      if (falling && sideEffect) e.cv -= 1;
      e.q = e.cv <= 0;
    }
    if (sideEffect) e.prevIn = inPower;
    e.energized = e.q;
    return e.q;
  }

  // 一次完整扫描
  function scan() {
    E.cycle++;
    for (const nw of P.state.program.networks) {
      for (const rung of nw.rungs) {
        computePower(rung.segments, true, true);
      }
    }
    // 将 T/C 运行时状态同步到符号表，供变量表/监控查看
    syncTCStates();
  }
  P.scan = scan;

  function syncTCStates() {
    for (const nw of P.state.program.networks) {
      for (const rung of nw.rungs) {
        walk(rung.segments);
      }
    }
    function walk(segs) {
      for (const seg of segs) {
        if (seg.kind === 'elem') {
          const e = seg.elem;
          const meta = P.ELEM_TYPES[e.type];
          if (meta && (meta.kind === 'timer' || meta.kind === 'counter')) {
            const s = P.state.symbols[e.ref];
            if (s) {
              s.et = e.et;
              s.cv = e.cv;
              s.q = e.q;
              s.value = e.q;
            }
          }
        } else if (seg.kind === 'branch') {
          for (const path of seg.paths) walk(path);
        }
      }
    }
  }

  // 启动/停止
  P.startSim = function () {
    if (P.state.running) return;
    P.state.running = true;
    E.cycle = 0;
    E.timer = setInterval(scan, E.scanInterval);
    if (P.onSimState) P.onSimState(true);
  };

  P.stopSim = function () {
    P.state.running = false;
    if (E.timer) { clearInterval(E.timer); E.timer = null; }
    if (P.onSimState) P.onSimState(false);
  };

  P.resetSim = function () {
    P.stopSim();
    // 复位所有图元状态
    for (const nw of P.state.program.networks) {
      for (const rung of nw.rungs) {
        walkReset(rung.segments);
      }
    }
    function walkReset(segs) {
      for (const seg of segs) {
        if (seg.kind === 'elem') {
          const e = seg.elem;
          e.et = 0; e.cv = 0; e.q = false; e.prevIn = false;
          e._prevOperand = false;
          e.energized = false; e.inPower = false; e.outPower = false;
          e.active = false; e._divCnt = 0; e._divState = false;
        } else if (seg.kind === 'branch') {
          for (const path of seg.paths) walkReset(path);
        }
      }
    }
    // 复位输出/内部量（保留输入值）
    P.listSymbols().forEach(s => {
      if (s.area === 'Q' || s.area === 'M') { s.value = false; s.et = 0; s.cv = 0; s.q = false; }
    });
    if (P.onSimState) P.onSimState(false);
  };

})(window.PLC = window.PLC || {});
