import { ObservationClient } from './api.js';
import { Calculator } from './core/expression.js';
import { PlayerRecords } from './core/records.js';
import { Terminal } from './core/terminal.js';
import { ObservationView } from './ui/observation.js';
import { StarMap } from './ui/starmap.js';
import { firstMeasurementGuide } from './ui/first-measurement.js';

const $ = id => document.getElementById(id);
const number = (v, digits = 4) => Number.isFinite(v) ? String(Number(v.toFixed(digits))) : '—';
const client = new ObservationClient();
let calculator = new Calculator(), records = new PlayerRecords(), state = null;
let measurements = [], selectedMeasurement = '', selectedTarget = '', editId = null;
let predictionTime = 0, scenarioId = null, initialized = false, activeTab = 'observe';
let noticeTimer, queue = Promise.resolve(), pollPending = false, aimPending = null, aimBusy = false;
let commandHistory = [], historyIndex = 0;
let aimFormDirty = false;
const storageKey = 'deep-space-outpost-v031';
const currentMeasurement = () => measurements.find(m => m.id === selectedMeasurement) || null;
let terminal = makeTerminal();
function makeTerminal() { return new Terminal({ calculator, records, getMeasurement: currentMeasurement, getTime: () => state?.time || 0 }); }
const observation = new ObservationView($('observation'), scheduleAim, measure);
const starMap = new StarMap($('starmap'));
const guide = firstMeasurementGuide({
  clock: options => ordered(async () => acceptState(await client.time(options))),
  measure, capture: fireCapture, report: notify,
  execute(command) {
    log('› '+command,'terminal-command');
    log(terminal.run(command));
    renderRecords(); persist();
  },
  evaluate: expression => calculator.evaluate(expression),
  targetIds: () => records.getTargets().map(target => target.id),
  selectReceipt(m) {
    if (!measurements.some(item=>item.id===m.id)) measurements.push(m);
    selectedMeasurement=m.id; renderMeasurements();
  },
  mapAt(id,time) { selectedTarget=id; predictionTime=time; renderRecords(); showTab('map'); persist(); },
  observe() { showTab('observe'); $('observation').focus({preventScroll:true}); }
});
function ordered(action) {
  const result = queue.then(action);
  queue = result.catch(()=>{});
  return result;
}
function fireCapture() {
  return ordered(async()=>acceptState(await client.request('capture',{})));
}
$('capture-fire').onclick=()=>fireCapture().catch(error=>notify(error.message,true));

function notify(message, error = false) {
  $('notice').textContent = message; $('notice').dataset.error = String(error); $('notice').hidden = false;
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, error ? 6500 : 3500);
}
function enqueue(action) {
  const next = queue.then(action);
  queue = next.catch(error => { notify(error.message, true); });
  return queue;
}
function clearPlayerData() {
  calculator = new Calculator(); records = new PlayerRecords(); terminal = makeTerminal();
  measurements = []; selectedMeasurement = ''; selectedTarget = ''; editId = null; predictionTime = 0;
  commandHistory = []; historyIndex = 0;
  aimFormDirty = false;
  $('terminal-output').replaceChildren(); log('新场景已就绪。输入 help 查看终端命令。');
  $('record-form').reset(); $('prediction-time').value = '0'; $('prediction-slider').value = '0';
  cancelEdit();
}
function persist() {
  if (!scenarioId) return;
  try { localStorage.setItem(storageKey, JSON.stringify({ scenarioId, calculator: calculator.serialize(), records: records.serialize(), measurements, selectedMeasurement, selectedTarget, predictionTime })); }
  catch { notify('浏览器未能保存记录；本次页面内仍可继续操作。', true); }
}
function restore() {
  try {
    const text = localStorage.getItem(storageKey); if (!text) return;
    const saved = JSON.parse(text); if (saved.scenarioId !== scenarioId) return;
    calculator.restore(saved.calculator); records.restore(saved.records);
    measurements = Array.isArray(saved.measurements) ? saved.measurements.filter(m => m && typeof m.id === 'string' && ['time','azimuth','elevation','zeroAzimuth','zeroElevation','displayAzimuth','displayElevation','distance'].every(k => Number.isFinite(m[k]))).slice(-200) : [];
    selectedMeasurement = measurements.some(m => m.id === saved.selectedMeasurement) ? saved.selectedMeasurement : measurements.at(-1)?.id || '';
    selectedTarget = typeof saved.selectedTarget === 'string' ? saved.selectedTarget : '';
    predictionTime = Number.isFinite(saved.predictionTime) && saved.predictionTime >= 0 ? Math.min(saved.predictionTime,1e7) : 0;
    log('已恢复当前场景的观测记录与公式。');
  } catch { clearPlayerData(); notify('本地记录无法读取，已建立空白星图。', true); }
}
function acceptState(next) {
  if (!initialized) { scenarioId = next.scenarioId; initialized = true; restore(); renderMeasurements(); renderRecords(); }
  else if (next.scenarioId !== scenarioId) { scenarioId = next.scenarioId; clearPlayerData(); renderMeasurements(); renderRecords(); notify('已进入新场景；星图和公式已清空。'); persist(); }
  state = next;
  $('clock').textContent = `T + ${next.time.toFixed(2)} s`;
  $('pause').textContent = next.paused ? '恢复' : '暂停'; $('pause').disabled = false; $('measure').disabled = false;
  $('rate').value = String(next.rate);
  $('connection').textContent = next.paused ? '模拟已暂停 · 所有物理时间停止' : '观测站运行中 · 时间持续推进';
  $('station-velocity').textContent = `(${next.stationVelocity.join(', ')})`;
  const a = next.aim;
  $('azimuth-reading').textContent = number(a.displayAzimuth, 3); $('elevation-reading').textContent = number(a.displayElevation, 3);
  $('azimuth-reference').textContent = number(a.azimuth, 3); $('elevation-reference').textContent = number(a.elevation, 3);
  $('azimuth-zero').textContent = number(a.zeroAzimuth, 3); $('elevation-zero').textContent = number(a.zeroElevation, 3);
  if (!aimFormDirty) {
    $('aim-azimuth').value = number(a.azimuth, 5);
    $('aim-elevation').value = number(a.elevation, 5);
  }
  $('aim-status').textContent = next.view.aligned ? '准星已对准 · 可触发测距' : '手动转动视线，将可见目标移入准星';
  observation.setState(next);
  const device=next.capture;
  $('capture-fire').disabled=device.capturedAt!=null;
  $('capture-status').textContent=device.capturedAt!=null ? '已固定目标 · T '+number(device.capturedAt)+' s' : '作用半径 '+device.range+' m · 相对速度上限 '+device.maxSpeed+' m/s';
  guide.update(next);
}
async function poll() {
  if (pollPending) return;
  pollPending = true;
  await enqueue(async () => {
    try { acceptState(await client.state()); }
    catch (e) { $('connection').textContent = '连接中断 · 等待服务恢复'; $('pause').disabled = true; $('measure').disabled = true; throw e; }
    finally { pollPending = false; }
  });
}
function scheduleAim(azimuth, elevation) {
  aimFormDirty = false;
  aimPending = { azimuth: ((azimuth % 360) + 360) % 360, elevation: Math.min(89, Math.max(-89, elevation)) };
  observation.pendingAim = aimPending;
  if (aimBusy) return;
  aimBusy = true;
  enqueue(async () => {
    try { while (aimPending) { const aim = aimPending; aimPending = null; acceptState(await client.aim(aim.azimuth, aim.elevation)); } }
    finally { aimBusy = false; observation.pendingAim = null; }
  });
}
function measure() {
  if (!state) return;
  return enqueue(async () => {
    const m = await client.measure(); measurements.push(m); if (measurements.length > 200) measurements.shift();
    selectedMeasurement = m.id; cancelEdit(); renderMeasurements(); persist();
    guide.measured(m);
    notify(`测距成功 · ${number(m.distance, 4)} m · T ${number(m.time, 4)} s`);
    acceptState(await client.state());
  });
}
$('pause').addEventListener('click', () => enqueue(async () => acceptState(await client.time({ paused: !state.paused }))));
$('rate').addEventListener('change', e => { const rate = Number(e.target.value); enqueue(async () => acceptState(await client.time({ rate }))); });
$('measure').addEventListener('click', measure);
for (const axis of ['azimuth', 'elevation']) $('zero-' + axis).addEventListener('click', () => enqueue(async () => acceptState(await client.zero(axis))));
$('reset-zero').addEventListener('click', () => enqueue(async () => acceptState(await client.zero('reset'))));
$('aim-form').addEventListener('submit', e => { e.preventDefault(); scheduleAim(Number($('aim-azimuth').value), Number($('aim-elevation').value)); });
$('aim-form').addEventListener('input', () => { aimFormDirty = true; });

function showTab(name) {
  activeTab = name;
  for (const tab of ['observe', 'map']) { $(tab+'-panel').hidden = tab !== name; $(tab+'-tab').classList.toggle('active', tab === name); $(tab+'-tab').setAttribute('aria-selected', String(tab === name)); }
  $('view-caption').textContent = name === 'map' ? '站心坐标 · X 前 / Y 右 / Z 上' : '手动视线 · 固定坐标轴';
  if (name === 'map') renderMap(); else observation.draw();
}
$('observe-tab').addEventListener('click', () => showTab('observe'));
$('map-tab').addEventListener('click', () => showTab('map'));
for (const id of ['observe-tab','map-tab']) $(id).addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();showTab(activeTab==='observe'?'map':'observe');$(activeTab+'-tab').focus();}});

function renderMeasurements() {
  const selected = currentMeasurement(); $('measurement-empty').hidden = !!selected; $('measurement-detail').hidden = !selected;
  $('measurement-select').replaceChildren(...measurements.map((m,i) => new Option(`#${i+1} · T ${number(m.time,4)} s`, m.id, false, m.id === selectedMeasurement)));
  $('measurement-values').replaceChildren();
  if (selected) {
    const rows = [['中心距离 / m',number(selected.distance,8)],['统一方位 / °',number(selected.azimuth,8)],['统一仰角 / °',number(selected.elevation,8)],['显示角 / °',`${number(selected.displayAzimuth,5)} / ${number(selected.displayElevation,5)}`],['零点 / °',`${number(selected.zeroAzimuth,5)} / ${number(selected.zeroElevation,5)}`]];
    for (const [label,value] of rows) { const d=document.createElement('div'),s=document.createElement('small'),v=document.createElement('strong');s.textContent=label;v.textContent=value;d.append(s,v);$('measurement-values').append(d); }
    if (!editId) $('record-time').value = String(selected.time);
  }
  renderRecordSource();
}
function renderRecordSource() {
  const m=currentMeasurement();const attached=m&&Number($('record-time').value)===m.time;
  $('record-source').textContent = editId ? '编辑已保存观测点；修改时间会解除原始快照关联。' : attached ? `关联测量快照 · T ${number(m.time,4)} s` : '无同一时刻的测量快照 · 手工记录';
}
$('measurement-select').addEventListener('change',e=>{selectedMeasurement=e.target.value;cancelEdit();renderMeasurements();persist();});
$('record-time').addEventListener('input',renderRecordSource);
$('load-measurement').addEventListener('click',()=>{runCommand('use measurement');$('terminal-input').focus();});

function log(text, className='terminal-result') { const line=document.createElement('div');line.className=className;line.textContent=text;$('terminal-output').append(line);while($('terminal-output').children.length>160)$('terminal-output').firstChild.remove();$('terminal-output').scrollTop=$('terminal-output').scrollHeight; }
function runCommand(command) {
  if (!command.trim()) return;
  log('› '+command,'terminal-command');
  try { log(terminal.run(command)); renderRecords(); persist(); }
  catch(e) { log(e.message,'terminal-error'); }
}
$('terminal-form').addEventListener('submit',e=>{e.preventDefault();const command=$('terminal-input').value.trim();if(!command)return;commandHistory.push(command);if(commandHistory.length>100)commandHistory.shift();historyIndex=commandHistory.length;runCommand(command);$('terminal-input').value='';});
$('terminal-input').addEventListener('keydown',e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();historyIndex=Math.max(0,Math.min(commandHistory.length,historyIndex+(e.key==='ArrowUp'?-1:1)));$('terminal-input').value=commandHistory[historyIndex]||'';}});

function cancelEdit() { editId=null;$('edit-mode').textContent='手工坐标';$('save-record').textContent='保存观测点';$('cancel-edit').hidden=true;$('record-target').disabled=false;renderRecordSource(); }
function renderRecords() {
  const targets=records.getTargets();if(!targets.some(t=>t.id===selectedTarget))selectedTarget=targets[0]?.id||'';
  $('record-count').textContent=String(targets.reduce((s,t)=>s+t.records.length,0));
  $('map-target').replaceChildren(...(targets.length?targets.map(t=>new Option(t.id,t.id,false,t.id===selectedTarget)):[new Option('尚无标记','')]));
  $('records-list').replaceChildren();
  if(!targets.length){const p=document.createElement('p');p.className='empty-note';p.textContent='星图尚未记录任何目标。';$('records-list').append(p);}
  for(const target of targets)for(const record of target.records){
    const row=document.createElement('div');row.className='record-row';const head=document.createElement('div');head.className='record-row-head';const title=document.createElement('span');title.textContent=`${target.id} · T ${number(record.time,4)} s`;const actions=document.createElement('div');
    const edit=document.createElement('button');edit.textContent='编辑';edit.setAttribute('aria-label',`编辑 ${target.id} T ${number(record.time,4)}`);edit.onclick=()=>{editId=record.id;$('record-target').value=target.id;$('record-target').disabled=true;$('record-time').value=record.time;['x','y','z'].forEach((a,i)=>{$('record-'+a).value=record.position[i];});$('edit-mode').textContent='编辑历史点';$('save-record').textContent='保存修改';$('cancel-edit').hidden=false;renderRecordSource();$('record-x').focus();};
    const remove=document.createElement('button');remove.textContent='删除';remove.setAttribute('aria-label',`删除 ${target.id} T ${number(record.time,4)}`);remove.onclick=()=>{records.remove(record.id);if(editId===record.id)cancelEdit();renderRecords();persist();};
    actions.append(edit,remove);head.append(title,actions);const values=document.createElement('p');values.textContent=`(${record.position.map(v=>number(v,4)).join(', ')}) m`;const raw=document.createElement('p');raw.textContent=record.measurement?`快照：d ${number(record.measurement.distance,4)} m · θ ${number(record.measurement.azimuth,5)}° · φ ${number(record.measurement.elevation,5)}°`:'手工记录 · 未关联测量快照';row.append(head,values,raw);
    if(record.measurement){const details=document.createElement('details'),summary=document.createElement('summary'),data=document.createElement('p');summary.textContent='原始读数与零点';const m=record.measurement;data.textContent=`T ${m.time} s；距离 ${m.distance} m；统一角 (${m.azimuth}, ${m.elevation})°；显示角 (${m.displayAzimuth}, ${m.displayElevation})°；零点 (${m.zeroAzimuth}, ${m.zeroElevation})°`;details.append(summary,data);row.append(details);}
    $('records-list').append(row);
  }
  renderMap();
}
$('record-form').addEventListener('submit',e=>{
  e.preventDefault();try{const time=Number($('record-time').value),position=['x','y','z'].map(a=>Number($('record-'+a).value)),targetId=$('record-target').value.trim();
    if(editId)records.update(editId,{time,position});else{const m=currentMeasurement();records.add({targetId,time,position,measurement:m&&m.time===time?m:null});}
    selectedTarget=targetId;cancelEdit();renderRecords();persist();notify('观测点已保存到星图。');
  }catch(e){notify(e.message,true);}
});
$('cancel-edit').addEventListener('click',()=>{cancelEdit();renderMeasurements();});
$('map-target').addEventListener('change',e=>{selectedTarget=e.target.value;renderMap();persist();});
$('connect-points').addEventListener('change',e=>{if(selectedTarget){records.setConnected(selectedTarget,e.target.checked);renderMap();persist();}});
$('delete-target').addEventListener('click',()=>{if(!selectedTarget)return;records.deleteTarget(selectedTarget);cancelEdit();renderRecords();persist();});
$('map-fit').addEventListener('click',()=>starMap.resetView());
function renderMap() {
  const targets=records.getTargets(),target=targets.find(t=>t.id===selectedTarget);
  $('connect-points').disabled=!target;$('connect-points').checked=!!target?.connected;$('delete-target').disabled=!target;
  const bound=!!target?.binding;$('prediction-slider').disabled=!bound;$('prediction-time').disabled=!bound;
  $('prediction-state').textContent=bound?`${target.id} · 玩家公式已绑定`:'未绑定公式 · 无未来轨迹';
  $('prediction-slider').max=String(Math.max(600,predictionTime*1.2));$('prediction-slider').value=String(predictionTime);$('prediction-time').value=String(predictionTime);
  starMap.setData(targets,calculator,predictionTime,selectedTarget);
  if(bound){try{const p=['x','y','z'].map(a=>calculator.evaluateFunction(target.binding[a],predictionTime));$('prediction-result').textContent=`预测 T ${number(predictionTime)} s → (${p.map(v=>number(v,5)).join(', ')}) m`;}catch(e){$('prediction-result').textContent=`公式无法计算：${e.message}`;}}
  else $('prediction-result').textContent='在终端定义 x(t)、y(t)、z(t)，再执行 map bind 目标名 x y z。';
}
for(const id of ['prediction-slider','prediction-time'])$(id).addEventListener('input',e=>{if(e.target.value==='')return;const value=Number(e.target.value);if(!Number.isFinite(value)||value<0||value>1e7)return;predictionTime=value;renderMap();persist();});
$('help').addEventListener('click',()=>$('help-dialog').showModal());$('close-help').addEventListener('click',()=>$('help-dialog').close());
$('reset').addEventListener('click',()=>$('reset-dialog').showModal());$('cancel-reset').addEventListener('click',()=>$('reset-dialog').close());
$('confirm-reset').addEventListener('click',()=>{$('reset-dialog').close();enqueue(async()=>{acceptState(await client.reset());showTab('observe');});});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});
await poll();setInterval(poll,150);
