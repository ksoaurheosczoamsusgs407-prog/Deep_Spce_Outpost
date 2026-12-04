const radians = d => d * Math.PI / 180;
// Background directions are decorative fixed stars, never a source of target state.
const stars = Array.from({ length: 700 }, (_, i) => {
  const z = 1 - 2 * (i + .5) / 700, a = i * 2.399963229728653;
  return { v: [Math.sqrt(1-z*z)*Math.cos(a), Math.sqrt(1-z*z)*Math.sin(a), z], brightness: .18 + (i % 7) * .075 };
});
const dot = (a,b) => a.reduce((v,x,i)=>v+x*b[i],0);
export class ObservationView {
  constructor(canvas, onAim, onMeasure) {
    this.canvas=canvas; this.ctx=canvas.getContext('2d'); this.state=null;
    this.onAim=onAim; this.drag=null;
    this.resize=new ResizeObserver(()=>this.draw());this.resize.observe(canvas);
    canvas.addEventListener('pointerdown',e=>{if(!this.state)return;canvas.focus();canvas.setPointerCapture(e.pointerId);this.drag={x:e.clientX,y:e.clientY,az:this.state.aim.azimuth,el:this.state.aim.elevation};});
    canvas.addEventListener('pointermove',e=>{if(!this.drag)return;const scale=60/Math.min(canvas.clientWidth,canvas.clientHeight);onAim(this.drag.az-(e.clientX-this.drag.x)*scale,Math.max(-89,Math.min(89,this.drag.el+(e.clientY-this.drag.y)*scale)));});
    const end=()=>{this.drag=null;};canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);
    canvas.addEventListener('keydown',e=>{if(!this.state)return;const step=e.shiftKey?.05:.25;const a=this.pendingAim||this.state.aim;if(e.code==='Space'){e.preventDefault();onMeasure();return;}const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[e.key];if(delta){e.preventDefault();onAim(a.azimuth+delta[0],Math.max(-89,Math.min(89,a.elevation+delta[1])));}});
  }
  setState(state){this.state=state;this.draw();}
  draw(){
    const {canvas,ctx,state}=this;const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
    const dpr=Math.min(devicePixelRatio||1,2);if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#060d15';ctx.fillRect(0,0,w,h);
    const half=Math.min(w,h)/2,cx=w/2,cy=h/2;ctx.strokeStyle='#192632';ctx.lineWidth=1;ctx.strokeRect(cx-half+.5,cy-half+.5,half*2-1,half*2-1);
    if(state){
      const az=radians(state.aim.azimuth),el=radians(state.aim.elevation),f=[Math.cos(el)*Math.cos(az),Math.cos(el)*Math.sin(az),Math.sin(el)],right=[-Math.sin(az),Math.cos(az),0],up=[-Math.sin(el)*Math.cos(az),-Math.sin(el)*Math.sin(az),Math.cos(el)];
      ctx.save();ctx.beginPath();ctx.rect(cx-half,cy-half,half*2,half*2);ctx.clip();
      for(const s of stars){const z=dot(s.v,f);if(z<=0)continue;const x=dot(s.v,right)/(z*Math.tan(Math.PI/6)),y=-dot(s.v,up)/(z*Math.tan(Math.PI/6));if(Math.abs(x)>1||Math.abs(y)>1)continue;ctx.fillStyle=`rgba(191,211,227,${s.brightness})`;ctx.beginPath();ctx.arc(cx+x*half,cy+y*half,s.brightness>.5?1.1:.65,0,Math.PI*2);ctx.fill();}
      const target=state.view.target;if(state.view.visible&&target){const x=cx+target.x*half,y=cy+target.y*half,r=Math.max(3,target.radius*half);const glow=ctx.createRadialGradient(x,y,0,x,y,r*2.5);glow.addColorStop(0,'#b6c2ce60');glow.addColorStop(1,'#b6c2ce00');ctx.fillStyle=glow;ctx.beginPath();ctx.arc(x,y,r*2.5,0,Math.PI*2);ctx.fill();ctx.fillStyle='#abb8c5';ctx.beginPath();for(let i=0;i<7;i++){const angle=i*Math.PI*2/7,rr=r*(i%2?.83:1);const px=x+Math.cos(angle)*rr,py=y+Math.sin(angle)*rr;i?ctx.lineTo(px,py):ctx.moveTo(px,py);}ctx.closePath();ctx.fill();ctx.strokeStyle='#d1dbe3';ctx.beginPath();ctx.moveTo(x-r*.4,y-r*.5);ctx.lineTo(x+r*.45,y-r*.2);ctx.lineTo(x+r*.6,y+r*.35);ctx.stroke();}
      ctx.restore();
    }
    ctx.strokeStyle=state?.view.aligned?'#79d5dc':'#647d8c';ctx.lineWidth=1;const gap=9,len=21;ctx.beginPath();ctx.moveTo(cx-len,cy);ctx.lineTo(cx-gap,cy);ctx.moveTo(cx+gap,cy);ctx.lineTo(cx+len,cy);ctx.moveTo(cx,cy-len);ctx.lineTo(cx,cy-gap);ctx.moveTo(cx,cy+gap);ctx.lineTo(cx,cy+len);ctx.stroke();ctx.beginPath();ctx.arc(cx,cy,3,0,Math.PI*2);ctx.stroke();
    ctx.strokeStyle='#263e4e';for(let i=-3;i<=3;i++){if(i===0)continue;let p=i*half/4;ctx.beginPath();ctx.moveTo(cx+p,cy-3);ctx.lineTo(cx+p,cy+3);ctx.moveTo(cx-3,cy+p);ctx.lineTo(cx+3,cy+p);ctx.stroke();}
  }
}
