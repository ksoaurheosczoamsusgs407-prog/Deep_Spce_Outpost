const axes = ['x', 'y', 'z'];
const components = ['d*cos(phi)*cos(theta)', 'd*cos(phi)*sin(theta)', 'd*sin(phi)'];
const $ = id => document.getElementById(id);
const fmt = value => Number(value.toFixed(2));

// The worksheet uses optical receipts, player-entered equations and device ratings only.
export function firstMeasurementGuide({ clock, measure, capture, execute, evaluate, selectReceipt, targetIds, mapAt, observe, report }) {
  let state, lesson, busy = false;
  const panel = $('guide'), button = $('guide-action'), close = $('guide-close');
  const key = 'outpost-capture-lesson-v1';
  function fresh() { return { stage: 'intro', points: [], axis: 0 }; }
  function save() {
    try { sessionStorage.setItem(key, JSON.stringify({ scenario: state.scenarioId, lesson })); } catch {}
  }
  function startName() {
    let n = 1;
    while (targetIds().includes('TRAIN-' + n)) n++;
    return 'TRAIN-' + n;
  }
  function prefix() { return 'g' + lesson.target.slice(6) + '_'; }
  function variable(axis, index) { return prefix() + axis + index; }
  function fn(axis) { return prefix() + axis; }
  function worksheet() {
    const n = lesson.points.length, a = axes[lesson.axis], m = lesson.points.at(-1);
    if (lesson.stage === 'coords') return variable(a,n) + ' = ' + components[lesson.axis];
    if (lesson.stage === 'record') return 'map add ' + lesson.target + ' ' + axes.map(a=>variable(a,n)).join(' ') + ' @' + m.time;
    if (lesson.stage === 'model') {
      const v = fn('v' + a);
      return [v + ' = (' + variable(a,2) + '-' + variable(a,1) + ')/(' + lesson.points[1].time + '-' + lesson.points[0].time + ')',
        fn(a) + '(t) = ' + variable(a,2) + '+' + v + '*(t-' + lesson.points[1].time + ')'].join('\n');
    }
    if (lesson.stage === 'bind') return 'map bind ' + lesson.target + ' ' + axes.map(fn).join(' ');
    return '';
  }
  function estimate() {
    const t = lesson.points[1].time;
    const r = axes.map(a=>evaluate(fn(a)+'('+t+')'));
    const v = axes.map(a=>evaluate(fn('v'+a)));
    const speed = Math.hypot(...v);
    if (!speed) throw new Error('两次记录给出的相对速度为零，请检查记录并重做引导。');
    const near = t - r.reduce((sum,x,i)=>sum+x*v[i],0)/(speed*speed);
    const distance = Math.hypot(...r.map((x,i)=>x+v[i]*(near-t)));
    return {near,distance,speed};
  }
  function prompt() {
    const n = lesson.points.length;
    switch (lesson.stage) {
      case 'intro': return ['首次捕获','你的任务是等一颗冰质天体飞近，亲手用前哨的捕获器留住它。先暂停时间，从舷窗寻找灰白色的小石块。','暂停并开始引导'];
      case 'compact': return ['','','打开捕获引导'];
      case 'aim': return [n===0?'1 / 6　发现并测量':n===1?'3 / 6　再测一次位置':'5 / 6　检验预测',
        state.view.aligned?'准星已对准。发出激光，记录此刻的距离和方向。':state.view.visible?'把灰白色石块拖到中央准星，方向键微调。':'拖动舷窗手动寻找目标。如果它已经远离，可用「重新开始」进入新的接近过程。',
        state.view.aligned?'测量中心距离':''];
      case 'coords': {
        const m = lesson.points.at(-1), a = lesson.axis;
        const explanations = ['距离乘以仰角余弦得到水平距离，再乘以方位角余弦得到前方分量。','用方位角的正弦求水平距离向右的分量。','距离乘以仰角的正弦，就是向上的高度。'];
        return ['第 '+n+' 次观测 · 换算 '+axes[a].toUpperCase(),'测得 '+fmt(m.distance)+' m，方位 '+fmt(m.azimuth)+'°，仰角 '+fmt(m.elevation)+'°。'+explanations[a], '计算 '+axes[a].toUpperCase()];
      }
      case 'record': return ['保存第 '+n+' 个位置','站心坐标为 ('+axes.map(a=>fmt(evaluate(variable(a,n)))).join(', ')+') m。把这个时刻的位置写入同一目标 '+lesson.target+'。','记录到星图'];
      case 'next': return ['准备第 '+(n+1)+' 次观测','让模拟时间走几秒，再暂停并重新瞄准。两个不同时刻的位置才能显示目标的运动。','恢复，观察运动'];
      case 'wait': return ['等待新的观测时刻','对照顶部模拟时钟。至少经过 2 个模拟秒后暂停，再次手动瞄准。',state.time>=lesson.points.at(-1).time+2?'暂停并瞄准':''];
      case 'model': return ['4 / 6　建立 '+axes[lesson.axis].toUpperCase()+' 方向的预测','先用位置差除以观测间隔得到相对速度，再从第二个位置按这个速度向前推算。确认下面的公式后，终端会保存它。','采用这组公式'];
      case 'bind': return ['预演最近接近时刻','将刚建立的三个时间函数绑定到星图，看目标何时离前哨最近。','绑定并查看预测'];
      case 'preview': return ['核对捕获计划',planText()+' 先返回舷窗做第三次测量，检验这条预测。','返回舷窗并恢复'];
      case 'verify': return ['第三次观测与预测相差 '+fmt(lesson.error)+' m',planText()+' 准备好后加速接近。','以 20× 接近'];
      case 'fire': return ['6 / 6　手动启动捕获器',planText()+' 对照顶部真实模拟时钟，可随时暂停或减速。到你选定的时刻，点击启动。','启动站载捕获器'];
      case 'done': return ['首次捕获完成','捕获器在模拟时间 '+fmt(state.capture.capturedAt)+' s 固定了目标。它现在与前哨保持相同速度。先前的历史观测仍可在星图查看。','收起引导'];
    }
  }
  function planText() {
    const p = lesson.plan, c = state.capture;
    return '按你的匀速模型，T '+fmt(p.near)+' s 最近，距离 '+fmt(p.distance)+' m，相对速度 '+fmt(p.speed)+' m/s。设备范围 '+c.range+' m，速度上限 '+c.maxSpeed+' m/s。';
  }
  function render() {
    const [title,hint,action] = prompt(), compact = lesson.stage==='compact';
    for (const [id,value] of [['guide-title',title],['guide-text',hint],['guide-action',action],['guide-work',worksheet()]]) {
      if ($(id).textContent!==value) $(id).textContent=value;
    }
    $('guide-work').hidden=!worksheet();
    $('guide-title').parentElement.hidden=compact;
    panel.classList.toggle('compact-guide',compact);
    button.hidden=!action; button.disabled=busy;
    close.hidden=compact||lesson.stage==='done';
    close.textContent=lesson.stage==='intro'?'跳过':'退出引导';
    $('measure').classList.toggle('guide-focus',lesson.stage==='aim' && state.view.aligned);
  }
  async function act() {
    const n = lesson.points.length;
    switch (lesson.stage) {
      case 'intro': case 'compact':
        if (state.capture.capturedAt!=null) { lesson.stage='done'; break; }
        await clock({paused:true}); lesson=fresh(); lesson.target=startName(); lesson.stage='aim'; observe(); break;
      case 'aim': await measure(); break;
      case 'coords':
        selectReceipt(lesson.points.at(-1)); execute('use measurement'); execute(worksheet());
        if (++lesson.axis===3) { lesson.axis=0; lesson.stage='record'; } break;
      case 'record':
        selectReceipt(lesson.points.at(-1)); execute(worksheet());
        if(n===3) {
          const time=lesson.points[2].time;
          lesson.error=Math.hypot(...axes.map(a=>evaluate(fn(a)+'('+time+')')-evaluate(variable(a,3))));
          lesson.stage='verify';
        } else lesson.stage=n===1?'next':'model';
        break;
      case 'next': case 'preview': await clock({paused:false,rate:1}); observe(); lesson.stage='wait'; break;
      case 'wait': await clock({paused:true}); lesson.stage='aim'; break;
      case 'model':
        worksheet().split('\n').forEach(execute);
        if (++lesson.axis===3) { lesson.axis=0; lesson.stage='bind'; } break;
      case 'bind':
        lesson.plan=estimate(); execute(worksheet()); mapAt(lesson.target,Math.max(0,lesson.plan.near)); lesson.stage='preview'; break;
      case 'verify': await clock({paused:false,rate:20}); lesson.stage='fire'; break;
      case 'fire': await capture(); break;
      case 'done': lesson.stage='compact'; break;
    }
  }
  button.onclick=async()=>{
    if(busy)return;
    busy=true; render();
    try { await act(); } catch(error) { report(error.message,true); }
    finally { busy=false; save(); render(); }
  };
  close.onclick=()=>{if(!busy){lesson.stage='compact';save();render();}};
  return {
    update(next) {
      if(state?.scenarioId!==next.scenarioId) {
        lesson=fresh();
        try { const saved=JSON.parse(sessionStorage.getItem(key)); if(saved?.scenario===next.scenarioId) lesson=saved.lesson; } catch {}
      }
      state=next;
      if(next.capture.capturedAt!=null && lesson.stage!=='compact') lesson.stage='done';
      render();
    },
    measured(m) {
      if(lesson.stage!=='aim' || (lesson.points.length && m.time<=lesson.points.at(-1).time)) return;
      lesson.points.push(m);lesson.axis=0;lesson.stage='coords';save();render();
      panel.scrollIntoView({block:'nearest'});
    }
  };
}
