// Canvas cylinder model: textured front, faint print on the reverse and a soft crease.
export function paintCurl(ctx,image,width,height,progress,direction,dark,tilt=.18){
  ctx.clearRect(0,0,width,height);if(progress>=1)return;
  if(progress<=0){ctx.drawImage(image,0,0,width,height);return;}
  const angle=Math.max(-.4,Math.min(.4,tilt)),c=Math.cos(angle),s=Math.sin(angle);
  const corners=[0,width*c,height*s,width*c+height*s],lo=Math.min(...corners),hi=Math.max(...corners);
  const radius=width*.075,fold=hi-progress*(hi-lo+Math.PI*radius);
  const vmin=-width-height,vheight=2*(width+height);
  ctx.save();if(direction<0){ctx.translate(width,0);ctx.scale(-1,1);}ctx.rotate(angle);
  function source(){ctx.save();ctx.rotate(-angle);if(direction<0){ctx.translate(width,0);ctx.scale(-1,1);}ctx.drawImage(image,0,0,width,height);ctx.restore();}
  ctx.save();ctx.beginPath();ctx.rect(lo-1,vmin,Math.max(0,fold-lo+1),vheight);ctx.clip();source();ctx.restore();
  const shadow=ctx.createLinearGradient(fold-radius*.6,0,fold+radius,0);
  shadow.addColorStop(0,'#0000');shadow.addColorStop(.45,dark?'#0008':'#0005');shadow.addColorStop(1,'#0000');
  ctx.fillStyle=shadow;ctx.fillRect(fold-radius*.6,vmin,radius*1.6,vheight);
  const step=Math.max(2,width/400);
  for(let u=Math.max(lo,fold);u<hi;u+=step){
    const a=Math.min(Math.PI,(u-fold)/radius),derivative=Math.cos(a);
    const x=fold+radius*Math.sin(a)-Math.max(0,u-fold-Math.PI*radius);
    const span=Math.max(.85,Math.abs(derivative)*step+.65),left=derivative<0?x-span:x;
    let top=-s*u/c,bottom=(height-s*u)/c;
    if(Math.abs(s)>.001){const v1=(c*u-width)/s,v2=c*u/s;top=Math.max(top,Math.min(v1,v2));bottom=Math.min(bottom,Math.max(v1,v2));}
    if(bottom<=top)continue;
    ctx.save();ctx.beginPath();ctx.rect(left,top,span,bottom-top);ctx.clip();
    if(a>Math.PI/2){ctx.fillStyle=dark?'#151515':'#f4f1e9';ctx.fillRect(left,top,span,bottom-top);ctx.globalAlpha=dark?.12:.09;}
    ctx.translate(x,0);ctx.scale(Math.abs(derivative)<.03?.03:derivative,1);ctx.translate(-u,0);source();ctx.restore();
    ctx.fillStyle=`rgba(0,0,0,${.22*Math.sin(a)})`;ctx.fillRect(left,top,span,bottom-top);
  }
  ctx.restore();
}

export function createCurl(viewer,image,direction,dark,{duration=1100,anchor=.8,hold=false}={}){
  const canvas=document.createElement('canvas'),box=image.captureBounds||viewer.getBoundingClientRect();
  canvas.className='page-curl';canvas.setAttribute('aria-hidden','true');
  canvas.style.imageRendering='pixelated';
  Object.assign(canvas.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
  canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;
  const ctx=canvas.getContext('2d');let progress=0,tilt=(anchor-.5)*.6,disposed=false,frameId=0,finish,held=hold;
  function update(value,lean=tilt){if(disposed)return;progress=Math.max(0,Math.min(1,value));tilt=lean;paintCurl(ctx,image,canvas.width,canvas.height,held?0:progress,direction,dark,tilt);canvas.dataset.progress=String(progress);canvas.dataset.held=String(held);}
  function reveal(){held=false;update(progress);}
  function dispose(){disposed=true;cancelAnimationFrame(frameId);canvas.remove();finish?.();}
  async function settle(commit){
    reveal();
    const from=progress,to=commit?1:0,start=performance.now(),ms=Math.max(250,duration*Math.abs(to-from));
    await new Promise(resolve=>{finish=resolve;function frame(now){if(disposed||viewer.closest('[hidden]')){dispose();return;}const t=Math.min(1,(now-start)/ms);update(from+(to-from)*(t*t*(3-2*t)));if(t<1)frameId=requestAnimationFrame(frame);else resolve();}frameId=requestAnimationFrame(frame);});finish=null;
  }
  update(0);document.body.append(canvas);return {update,reveal,settle,dispose,canvas};
}

export async function animateCurl(viewer,image,direction,dark,options){
  const curl=createCurl(viewer,image,direction,dark,options);
  try{await curl.settle(true);}finally{curl.dispose();}
}
