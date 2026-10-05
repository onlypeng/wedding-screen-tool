/* =========================================================
   WeddingShow 高保真原型 · 共享引擎（依据真实项目 localhost:3000 校订）
   - toast        全局轻提示
   - InviteState  邀请函共享配置（真实：魏鹏 & 陈林）
   - ScreenLib    大屏多实例引擎（真实：右上「已连接」角标 / 公告置顶）
   - Admin        后台逻辑（真实：顶部横向导航 7 Tab + 大屏控制台 6 卡）
   - MiniApp      小程序逻辑（真实：mini.activity 抽奖 + mini.bullet 弹幕）
   ========================================================= */

/* ---------- Toast ---------- */
function toast(msg){
  const t=document.getElementById('toast');
  if(!t)return;
  t.textContent=msg;t.classList.add('show');clearTimeout(t._t);
  t._t=setTimeout(()=>t.classList.remove('show'),1800);
}

/* ---------- 操作日志：控制台左侧「刚才做了什么」 ---------- */
const OpLog=(function(){
  let items=[],seq=0,fq='';
  function esc(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));}
  function stamp(){const d=new Date();const p=n=>String(n).padStart(2,'0');return p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds());}
  function render(){
    const box=document.getElementById('opLogBody');if(!box)return;
    const list=fq?items.filter(x=>x.m.toLowerCase().indexOf(fq)>=0):items;
    const cnt=document.getElementById('opLogCount');
    if(cnt)cnt.textContent=(fq?('筛出 '+list.length+' / 共 '+items.length+' 条'):('共 '+items.length+' 条'));
    if(!list.length){box.innerHTML='<div class="logempty">'+(items.length?'没有匹配的记录，换个关键词试试':'还没有操作记录，切到「大屏控制」点任意按钮试试')+'</div>';return;}
    box.innerHTML=list.map(x=>'<li><span class="ix">#'+x.n+'</span><span class="tm">'+x.t+'</span><span class="tx">'+esc(x.m)+'</span></li>').join('');
  }
  function add(msg){items.unshift({t:stamp(),m:msg,n:++seq});if(items.length>50)items.length=50;render();}
  function filter(q){fq=(q||'').trim().toLowerCase();render();}
  function clear(){items=[];seq=0;fq='';const s=document.getElementById('logSearch');if(s)s.value='';render();}
  return {add,render,clear,filter};
})();
/* 每一次轻提示都同步记一笔，让操作有据可查（控制台无日志容器时自动跳过） */
const __toastRaw__=toast;
toast=function(msg){__toastRaw__(msg);if(document.getElementById('opLogBody'))OpLog.add(msg);};

/* ---------- 邀请函共享配置（取自真实后端配置：魏鹏 & 陈林） ---------- */
const InviteState={groom:'魏鹏',bride:'陈林',dateShort:'2026年10月1日',lunar:'丙午马年 · 戊申月',place:'上海·外滩华尔道夫酒店',address:'上海黄浦区中山东一路2号',contact:'新郎 & 新娘'};
function syncInviteDOM(){
  const set=(id,t)=>{const el=document.getElementById(id);if(el)el.textContent=t;};
  set('i-date',InviteState.dateShort);set('i-lunar',InviteState.lunar);
  set('i-groom2','新郎: '+InviteState.groom);set('i-bride2','新娘: '+InviteState.bride);
  set('i-bride3',InviteState.bride);set('i-groom4',InviteState.groom);
  set('i-date5',InviteState.dateShort);set('i-place5',InviteState.place);
  set('i-address6',InviteState.address);set('i-contact6',InviteState.contact);
  set('i-couple-card',InviteState.groom+' ❤ '+InviteState.bride);
  set('i-date-card',InviteState.dateShort+'　'+InviteState.place);
}

/* ---------- 大屏引擎（多实例） ---------- */
const ScreenLib=(function(){
  const handles=[];
  let curBg='snow';
  let curPhaseIdx=1;
  const BG={
    snow:{c:'#0e1622',n:120,col:['#fff','#eaf4ff','#dceaff'],sz:[1.2,6],sp:[0.6,2.8],glyph:null},
    stars:{c:'#0b0e14',n:170,col:['#fff','#ffe9c0','#cfe0ff'],sz:[0.6,1.9],sp:[0.2,0.7],glyph:null},
    hearts:{c:'#1f090f',n:48,col:['#ff6b8f','#ff8fa3','#ffd3de','#e6395c'],sz:[10,26],sp:[2,5],glyph:'❤'},
    petals:{c:'#171019',n:48,col:['#ffc2d4','#ffe3ec','#f8a5c2','#fff0f5'],sz:[8,20],sp:[0.8,2.2],glyph:'🌸'},
    bokeh:{c:'#14151f',n:34,col:['#ffd9a0','#fff3d6','#f7b267','#c9b6ff'],sz:[24,150],sp:[0.15,0.55],glyph:null},
    none:{c:'#000000',n:0}
  };
  const BG_NAME={snow:'白色飘雪',stars:'星空',hearts:'爱心',petals:'花瓣',bokeh:'光斑',none:'纯色'};
  const PHOTOS=[
    {g:'linear-gradient(135deg,#d98b86,#c8a45c)',c:'海边日落 · 2023'},
    {g:'linear-gradient(135deg,#7fa6c9,#e8d6ad)',c:'雪山旅途 · 2024'},
    {g:'linear-gradient(135deg,#c97b75,#f4e6e2)',c:'求婚之夜 · 2025'},
    {g:'linear-gradient(135deg,#9b7ec9,#e8d6ad)',c:'城市漫步 · 2022'}
  ];
  const BULLETS=['新婚快乐！','百年好合❤','早生贵子~','羡慕了😍','祝永结同心','加油新郎！','最美新娘🌹','甜甜蜜蜜','执子之手💕','幸福久久'];
  const PHASES=['迎宾','仪式','晚宴','派对'];
  let rafOn=false;

  function build(root){
    root.innerHTML=
      '<canvas></canvas>'+
      '<div class="carousel"></div>'+
      '<div class="sc-center"><div class="sc-title">我 们 结 婚 啦</div><div class="sc-names">'+InviteState.groom+' <i>&amp;</i> '+InviteState.bride+'</div><div class="sc-date">2 0 2 6 · 1 0 · 0 1　外滩华尔道夫</div></div>'+
      '<div class="bullets"></div>'+
      '<div class="announce top"></div>'+
      '<div class="phases" style="display:none"></div>'+
      '<div class="winners"><h3>🎉 恭喜中奖</h3><div class="sub"></div><div class="list"></div><div class="close" onclick="ScreenLib.hideWinners()">关闭</div></div>'+
      '<div class="pw"><div style="font-family:var(--serif);font-size:20px">🔒 大屏已加密</div><input id="pwInput" placeholder="输入密码"/><button onclick="ScreenLib.tryPw()">进入</button></div>'+
      '<div class="ws-real"><span class="d"></span> 已连接</div>';
    const h={root,canvas:root.querySelector('canvas'),ctx:root.querySelector('canvas').getContext('2d'),
      carousel:root.querySelector('.carousel'),bullets:root.querySelector('.bullets'),announce:root.querySelector('.announce'),
      phases:root.querySelector('.phases'),winners:root.querySelector('.winners'),bg:curBg,particles:[],photoIdx:0,template:'full',effect:'fade',
      pw:root.querySelector('.pw')};
    PHASES.forEach((p,i)=>{const d=document.createElement('div');d.className='p'+(i===curPhaseIdx?' on':'');d.textContent=p;h.phases.appendChild(d);});
    PHOTOS.forEach((p,i)=>{const s=document.createElement('div');s.className='slide'+(i===0?' on':'');s.style.backgroundImage=p.g;s.innerHTML='<div class="cap">'+p.c+'</div>';h.carousel.appendChild(s);});
    resize(h);window.addEventListener('resize',()=>resize(h));
    handles.push(h);
    if(!rafOn){rafOn=true;requestAnimationFrame(loop);}
    return h;
  }
  function resize(h){const r=h.canvas.getBoundingClientRect();h.canvas.width=Math.max(2,r.width||800);h.canvas.height=Math.max(2,r.height||450);genParticles(h);}
  function genParticles(h){const cfg=BG[h.bg];h.particles=[];if(!cfg.n)return;const W=h.canvas.width,H=h.canvas.height;
    for(let i=0;i<cfg.n;i++)h.particles.push({x:Math.random()*W,y:Math.random()*H,r:cfg.sz[0]+Math.random()*(cfg.sz[1]-cfg.sz[0]),c:cfg.col[i%cfg.col.length],sp:cfg.sp[0]+Math.random()*(cfg.sp[1]-cfg.sp[0]),ph:Math.random()*Math.PI*2});}
  function loop(){handles.forEach(h=>draw(h));requestAnimationFrame(loop);}
  function draw(h){const ctx=h.ctx,W=h.canvas.width,H=h.canvas.height;ctx.clearRect(0,0,W,H);
    if(h.bg==='none'){ctx.fillStyle='#000';ctx.fillRect(0,0,W,H);return;}
    const cfg=BG[h.bg];if(cfg.c){ctx.fillStyle=cfg.c;ctx.fillRect(0,0,W,H);}
    h.particles.forEach(p=>{p.y+=p.sp*(h.bg==='bokeh'?0.4:1)*1.4;p.x+=Math.sin(p.ph+Date.now()/900)*0.3;
      if(h.bg==='snow'||h.bg==='hearts'||h.bg==='petals'){if(p.y>H+10){p.y=-10;p.x=Math.random()*W;}}
      else{if(p.y>H+10)p.y=-10;if(p.x>W+10)p.x=-10;if(p.x<-10)p.x=W+10;}
      if(cfg.glyph){ctx.font=p.r+'px serif';ctx.fillText(cfg.glyph,p.x,p.y);}
      else{ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,7);ctx.fillStyle=p.c;ctx.globalAlpha=0.85;ctx.fill();ctx.globalAlpha=1;}
    });}
  function each(fn){handles.forEach(fn);}
  function resizeAll(){handles.forEach(h=>resize(h));}
  function ensure(){['scrMain','miniScreen'].forEach(id=>{const el=document.getElementById(id);if(el&&!el.dataset.built){el.dataset.built='1';build(el);}});if(handles.length)resizeAll();}
  function pushPhoto(){each(h=>{const sl=[...h.carousel.children];sl.forEach(x=>x.classList.remove('on'));h.photoIdx=(h.photoIdx+1)%sl.length;sl[h.photoIdx].classList.add('on');});toast('已推送照片');}
  function nextPhoto(){return pushPhoto();}
  function prevPhoto(){each(h=>{const sl=[...h.carousel.children];sl.forEach(x=>x.classList.remove('on'));h.photoIdx=(h.photoIdx-1+sl.length)%sl.length;sl[h.photoIdx].classList.add('on');});toast('上一张照片');}
  function setTemplate(t){each(h=>{h.template=t;h.carousel.className='carousel tpl-'+t;});}
  function setEffect(t){each(h=>{h.effect=t;});toast('切换动画：'+t);}
  function spawnBullet(t){each(h=>{const b=document.createElement('div');b.className='bullet';b.textContent=t;b.style.top=(10+Math.random()*60)+'%';b.style.color=['#fff','#e8d6ad','#f4b8b0','#bfe0ff'][Math.floor(Math.random()*4)];h.bullets.appendChild(b);const x=h.bullets.clientWidth+20;b.animate([{transform:'translateX('+x+'px)'},{transform:'translateX(-'+(b.offsetWidth+40)+'px)'}],{duration:7000+Math.random()*3000,easing:'linear'}).onfinish=()=>b.remove();});}
  function announce(t){each(h=>{h.announce.textContent=t;h.announce.classList.add('show');setTimeout(()=>h.announce.classList.remove('show'),4500);});}
  function setPhase(name){each(h=>{[...h.phases.children].forEach(p=>p.classList.toggle('on',p.textContent===name));});}
  function nextPhase(){curPhaseIdx=(curPhaseIdx+1)%PHASES.length;const n=PHASES[curPhaseIdx];setPhase(n);return n;}
  function setBigPhase(n){const i=PHASES.indexOf(n);if(i>=0)curPhaseIdx=i;setPhase(n);}
  function showWinners(list){each(h=>{h.winners.querySelector('.sub').textContent=list.prize||'三等奖';const el=h.winners.querySelector('.list');el.innerHTML='';list.names.forEach(w=>{const r=document.createElement('div');r.className='row';r.innerHTML='<div class="ava">'+w[0]+'</div><div><b>'+w+'</b><span>'+(list.prize||'')+'</span></div>';el.appendChild(r);});h.winners.classList.add('show');});}
  function hideWinners(){each(h=>h.winners.classList.remove('show'));}
  function cycleBg(){const ks=['snow','stars','hearts','petals','bokeh','none'];const cur=ks.indexOf(curBg);const nx=ks[(cur+1)%ks.length];setBg(nx);return nx;}
  function setBg(b){curBg=b;each(h=>{h.bg=b;genParticles(h);});}
  function getBg(){return curBg;}
  function setMusic(){}
  function setVideo(){}
  function togglePw(){const m=document.getElementById('miniScreen')||document.getElementById('scrMain');if(!m)return;const pw=m.querySelector('.pw');if(pw)pw.classList.toggle('show');}
  function tryPw(){hideWinners();each(h=>{const pw=h.root.querySelector('.pw');if(pw)pw.classList.remove('show');});toast('大屏已解锁');}
  function autoDemo(){let i=0;return setInterval(()=>{if(!handles.length)return;if(i%3===0)pushPhoto();if(i%5===0)spawnBullet(BULLETS[Math.floor(Math.random()*BULLETS.length)]);if(i%9===0)announce('温馨提醒：仪式即将开始，请入座 💒');i++;},2200);}
  return {ensure,resizeAll,pushPhoto,nextPhoto,prevPhoto,setTemplate,setEffect,spawnBullet,announce,setPhase,setBigPhase,nextPhase,showWinners,hideWinners,cycleBg,setBg,getBg,setMusic,setVideo,togglePw,tryPw,autoDemo,PHASES,BG_NAME};
})();

/* ---------- 后台 Admin（真实结构：顶部导航 + 大屏控制台） ---------- */
const Admin=(function(){
  let phaseIdx=1, muted=false, mediaTab='music';
  let dmOpen=true, curTpl='full', curFx='fade';
  const TPL_LABEL={full:'全屏',frame:'边框',polaroid:'拍立得',kenburns:'运动'};
  const FX_LABEL={fade:'淡入',slide:'滑动',cube:'立方体',flip:'翻转',coverflow:'封面',random:'随机'};
  const winnerData=[
    {prize:'一等奖',n:'王思远',phone:'138****6021',status:'已领奖',time:'20:12'},
    {prize:'二等奖',n:'陈悦',phone:'139****3388',status:'待领奖',time:'20:08'},
    {prize:'三等奖',n:'刘洋',phone:'137****1190',status:'已领奖',time:'20:05'}];
  const seedBullets=[
    {n:'张伟',t:'今天的新娘真漂亮！',tm:'2026-09-28 09:35:00'},
    {n:'王强',t:'早生贵子！',tm:'2026-09-28 09:30:00'},
    {n:'李娜',t:'祝你们永远幸福~',tm:'2026-09-28 09:25:00'},
    {n:'张伟',t:'新婚快乐，百年好合！',tm:'2026-09-28 09:20:00'}];
  const users=[{n:'张先生',ok:'是',c:2,m:'白头偕老！',s:'已确认'},{n:'李女士',ok:'是',c:1,m:'永结同心',s:'已确认'},{n:'王先生',ok:'否',c:0,m:'出差遗憾',s:'未出席'},{n:'赵同学',ok:'是',c:3,m:'happy~',s:'已确认'},{n:'陈阿姨',ok:'待定',c:1,m:'',s:'待确认'}];
  const videos=['4dc9c662a88258557747f8cacca2106b.mp4','2k_2倍_音乐爱.mp4','2k_片尾之婚礼-与潘.mp4'];
  const tplList=[
    {c:'linear-gradient(160deg,#d98b86,#c94a5a)',i:'❤',n:'经典',s:'远端大图 · 默认',on:true},
    {c:'linear-gradient(160deg,#9bc0e0,#6f93b8)',i:'▢',n:'现代',s:'滚动卡片'},
    {c:'linear-gradient(160deg,#e0a08f,#c0392b)',i:'囍',n:'中式',s:'滚动卷轴'},
    {c:'linear-gradient(160deg,#d9c7a8,#b09b76)',i:'✦',n:'INS',s:'横向卡片'},
    {c:'linear-gradient(160deg,#a8cf9b,#5f9e5f)',i:'🌿',n:'森系',s:'滚动引景'},
    {c:'linear-gradient(160deg,#6a63a8,#3a3560)',i:'☾',n:'星空',s:'滚动引景'},
    {c:'linear-gradient(160deg,#f3e0b8,#e0c48a)',i:'✿',n:'奶油',s:'滚动引景'},
    {c:'linear-gradient(160deg,#b0a99a,#8a8578)',i:'▤',n:'胶片',s:'滚动引景'},
    {c:'linear-gradient(160deg,#8fc98f,#4a8a4a)',i:'❀',n:'花园',s:'滚动引景'}];

  function login(){const p=document.getElementById('admPass').value;
    if(!p){toast('请输入管理密码');return;}
    document.getElementById('login').style.display='none';document.getElementById('ash').style.display='flex';
    ScreenLib.ensure();renderAll();toast('欢迎回来，管理员');}
  function switchTab(p){
    document.querySelectorAll('.anav button').forEach(b=>b.classList.toggle('on',b.dataset.p===p));
    document.querySelectorAll('.panel').forEach(x=>x.classList.toggle('on',x.id==='p-'+p));
    if(p==='screen'){ScreenLib.ensure();setTimeout(ScreenLib.resizeAll,60);}
  }
  function renderAll(){slotSeed();renderStats();renderOverview();renderActivity();renderBullets();renderMedia();renderUsers();renderTemplates();renderSlots();renderScreenCtrls();OpLog.render();}

  function renderOverview(){const l=document.getElementById('ovDanmu');if(l)l.innerHTML=seedBullets.slice(0,4).map(b=>'<div class="abullet-row" style="padding:11px 0"><div class="ava">'+b.n[0]+'</div><div class="ct"><div class="nm">'+b.n+'</div><div class="tx">'+b.t+'</div><div class="tm">'+b.tm+'</div></div></div>').join('');}
  function renderActivity(){const el=document.getElementById('winnerRows');if(el)el.innerHTML=winnerData.map(w=>'<tr><td><span class="apill red">'+w.prize+'</span></td><td>'+w.n+'</td><td>'+w.phone+'</td><td><span class="apill '+(w.status==='已领奖'?'green':'yellow')+'">'+w.status+'</span></td><td>'+w.time+'</td></tr>').join('');}
  function renderBullets(){const el=document.getElementById('abulletList');if(!el)return;el.innerHTML=seedBullets.map(b=>'<div class="abullet-row"><div class="ava">'+b.n[0]+'</div><div class="ct"><div class="nm">'+b.n+'：'+b.t+'</div><div class="tm">'+b.tm+'</div></div><div class="acts"><button>封禁</button><button>删除</button></div></div>').join('');}
  function renderMedia(){
    const mb=document.getElementById('mediaBody');if(!mb)return;
    if(mediaTab==='music'){
      mb.innerHTML='<div class="aempty">音乐库为空，点击「上传」添加音频（可一次多选）</div>';
    }else if(mediaTab==='video'){
      mb.innerHTML='<div class="agrid3" style="gap:12px">'+videos.map((v,i)=>'<div class="aitem"><div class="aph">🎬</div><div class="anm">'+v+'</div><div class="abtns"><button class="abtn sm ghost" onclick="Admin.videoPlay()">播放</button><button class="abtn sm" onclick="Admin.pushVideo(\''+v+'\')">推送大屏</button></div></div>').join('')+'</div>';
    }else{
      const caps=['海边日落','雪山旅途','求婚之夜','城市漫步','春日野餐','蜜月'];
      const g=['#d98b86,#c8a45c','#7fa6c9,#e8d6ad','#c97b75,#f4e6e2','#9b7ec9,#e8d6ad','#7ec9a0,#e8d6ad','#c97b9b,#d6e8ad'];
      mb.innerHTML='<div class="agrid3" style="gap:12px">'+caps.map((c,i)=>'<div class="aitem"><div class="aph" style="background:linear-gradient(135deg,'+g[i]+')"></div><div class="anm">'+c+'</div><div class="abtns"><button class="abtn sm ghost">预览</button><button class="abtn sm" onclick="Admin.pushPhoto()">推送大屏</button></div></div>').join('')+'</div>';
    }
  }
  function setMedia(tab){mediaTab=tab;document.querySelectorAll('#msub button').forEach(b=>b.classList.toggle('on',b.dataset.m===tab));renderMedia();}
  function renderUsers(){const el=document.getElementById('userRows');if(el)el.innerHTML=users.map(u=>'<tr><td>'+u.n+'</td><td>'+(u.ok==='是'?'<span class="apill green">出席</span>':u.ok==='否'?'<span class="apill red">缺席</span>':'<span class="apill yellow">待定</span>')+'</td><td>'+u.c+'</td><td>'+u.m+'</td><td><span class="apill '+(u.s==='已确认'?'green':u.s==='未出席'?'red':'yellow')+'">'+u.s+'</span></td></tr>').join('');}
  function renderTemplates(){const el=document.getElementById('tplGrid');if(!el)return;
    el.innerHTML=tplList.map((t,i)=>'<div class="tpl'+(t.on?' on':'')+'" onclick="Admin.pickTpl('+i+')"><div class="ph" style="background:'+t.c+'"><span class="ic">'+t.i+'</span><span class="nm">'+t.n+'</span></div><div class="mt"><div class="n">'+t.n+'</div><div class="s">'+t.s+'</div></div></div>').join('');}
  function pickTpl(i){tplList.forEach(t=>t.on=false);tplList[i].on=true;renderTemplates();toast('模板：'+tplList[i].n);}
  /* 邀请函槽位：真实 classic 布局共 17 个，这里可逐个填充并回写计数 */
  const SLOT_TOTAL=17;
  const slots=Array.from({length:SLOT_TOTAL},()=>null);
  const SLOT_PHOTO=['海边日落','雪山旅途','求婚之夜','城市漫步','春日野餐','蜜月旅行','婚纱花絮','双方父母','伴郎伴娘','婚礼彩排'];
  function slotSeed(){[[0,'海边日落'],[1,'求婚之夜'],[2,'婚纱花絮']].forEach(([i,n])=>slots[i]=n);}
  function fillSlot(i){
    if(i===-3){slots.forEach((_,k)=>slots[k]=null);renderSlots();toast('已清空全部 '+SLOT_TOTAL+' 个槽位');return;}
    if(i===-2){const left=SLOT_PHOTO.slice(0,SLOT_TOTAL);slots.forEach((_,k)=>slots[k]=left[k]||SLOT_PHOTO[k%SLOT_PHOTO.length]);renderSlots();toast('已按图片库顺序填充 '+SLOT_TOTAL+' 个槽位');return;}
    if(i<0||i>=SLOT_TOTAL)return;
    slots[i]=SLOT_PHOTO[Math.floor(Math.random()*SLOT_PHOTO.length)];
    renderSlots();toast('槽位 '+(i+1)+' 已设为「'+slots[i]+'」');
  }
  function renderSlots(){
    const box=document.getElementById('slotList');if(!box)return;
    const done=slots.filter(Boolean).length;
    box.innerHTML=slots.map((v,i)=>
      '<div class="slot'+(v?' filled':'')+'">'+
      (v?'<span class="ph-thumb"></span>':'<span class="lbl">待选</span>')+
      '<span class="st"><b>槽位 '+(i+1)+'</b><small>'+(v?v:'未设置')+'</small></span>'+
      '<button class="abtn sm '+(v?'ghost':'')+'" onclick="Admin.fillSlot('+i+')">'+(v?'更换':'设置')+'</button>'+
      '</div>').join('');
    const cnt=document.getElementById('slotCount');
    if(cnt)cnt.innerHTML='classic 布局 · 已填 <b>'+done+'</b> / '+SLOT_TOTAL+' 个槽位';
  }
  /* 概览统计：与实际数据联动，抽奖/发弹幕后自动更新 */
  function renderStats(){
    const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
    const joined=winnerData.filter(w=>w.status==='已领奖').length;
    set('statAct',1);
    set('statJoin',Math.max(3,seedBullets.length));
    set('statWin',winnerData.length);
    set('statCheck',joined);
    set('statBullet',seedBullets.length);
    set('statImg',25);
    set('statUser',users.length);
    set('statBan',0);
    const meta=document.getElementById('curActMeta');
    if(meta)meta.textContent='code: timePrize · 开奖时间: 2026-09-28 12:00 · 奖品 3 项 · 参与 '+Math.max(3,seedBullets.length)+' 人 · 中奖 '+winnerData.length+' 人';
    set('uTotal',users.length);
    set('uYes',users.filter(u=>u.s==='已确认').length);
    set('uWait',users.filter(u=>u.s==='待确认').length);
  }
  function renderScreenCtrls(){
    const ps=document.getElementById('phaseSeg');if(ps)ps.innerHTML=ScreenLib.PHASES.map((p,i)=>'<button class="'+(i===phaseIdx?'sel':'')+'" onclick="Admin.setPhase('+i+')">'+p+'</button>').join('');
    bindSeg('tplSeg',['full','frame','polaroid','kenburns'],['全屏','边框','拍立得','运动'],t=>{curTpl=t;ScreenLib.setTemplate(t);updateStatus();});
    bindSeg('fxSeg',['fade','slide','cube','flip','coverflow','random'],['淡入','滑动','立方体','翻转','封面','随机'],t=>{curFx=t;ScreenLib.setEffect(t);updateStatus();});
    bindSeg('bgSeg',['snow','stars','hearts','petals','bokeh','none'],['飘雪','星空','爱心','花瓣','光斑','纯色'],t=>{ScreenLib.setBg(t);updateStatus();});
    bindSeg('annPosSeg',['top','bottom'],['顶部横幅','底部横幅'],t=>toast('公告位置：'+(t==='top'?'顶部横幅':'底部横幅')));
    bindSeg('vidModeSeg',['full','window'],['整屏','窗口'],m=>setVideoMode(m));
    /* 图片 / 音乐 / 视频三张控制台卡（对齐真实工程布局） */
    renderImgStrip();renderMusic();renderVideo();startMusicTick();
    renderWinnerMini();updateStatus();fnSearch('');
  }
  function renderWinnerMini(){
    const el=document.getElementById('winnerMini');if(!el)return;
    el.innerHTML=winnerData.slice(0,3).map(w=>'<div class="wi"><span class="rk">'+w.prize[0]+'</span><b>'+w.n+'</b><span class="ph">'+w.phone+'</span><span class="st">'+w.status+' · '+w.time+'</span></div>').join('');
  }

  /* ---------- 控制台：状态回显 ---------- */
  function updateStatus(){
    const set=(id,t)=>{const el=document.getElementById(id);if(el)el.textContent=t;};
    set('stBg',ScreenLib.BG_NAME[ScreenLib.getBg()]||ScreenLib.getBg());
    set('stPhase',ScreenLib.PHASES[phaseIdx]||'—');
    set('stTpl',(TPL_LABEL[curTpl]||curTpl)+' · '+(FX_LABEL[curFx]||curFx));
    set('stDm',dmOpen?'开放中':'已关闭');set('stDm2',dmOpen?'开放中':'已关闭');
  }

  /* ---------- 控制台：新增动作 ---------- */
  function toggleDanmu(){
    dmOpen=!dmOpen;
    const sw=document.getElementById('dmSw');if(sw)sw.classList.toggle('on',dmOpen);
    const tx=document.getElementById('dmSwTx');if(tx)tx.textContent=dmOpen?'开放中':'已关闭';
    updateStatus();toast(dmOpen?'弹幕已开放':'弹幕已关闭，宾客消息不再上屏');
  }
  function hideAnnounce(){
    document.querySelectorAll('#miniScreen .announce,#scrMain .announce').forEach(a=>a.classList.remove('show'));
    toast('公告已关闭');
  }
  function showWinners(){
    const w=winnerData[0]||{n:'王思远',prize:'三等奖'};
    ScreenLib.showWinners({names:[w.n],prize:w.prize});toast('中奖名单已上屏');
  }
  function hideWinners(){ScreenLib.hideWinners();toast('中奖名单已隐藏');}
  function prevPhase(){setPhase((phaseIdx-1+ScreenLib.PHASES.length)%ScreenLib.PHASES.length);}

  /* ---------- 控制台：功能搜索（找不到功能时用） ----------
     命中规则：只用「行自身」的关键词（data-k + 行标签 + 行内按钮/输入框文案），
     不再拿整个分区文本兜底 —— 否则搜「弹幕」会把分区里所有行都算命中。      */
  /* 分区清单：对齐真实控制台（现场互动 / 环节 / 图片 / 音乐 / 视频 / 抽奖 / 维护） */
  const MOD_IDS=['m-live','m-phase','m-img','m-mus','m-vid','m-lot','m-sys'];
  function rowKeywords(r){
    if(!r._kw){
      const parts=[r.dataset.k||''];
      const l=r.querySelector('.l');if(l)parts.push(l.textContent);
      r.querySelectorAll('button').forEach(b=>parts.push(b.textContent,b.title||''));
      r.querySelectorAll('input').forEach(i=>parts.push(i.placeholder||''));
      r.querySelectorAll('select option').forEach(o=>parts.push(o.textContent));
      r._kw=parts.join(' ').replace(/\s+/g,' ').toLowerCase();
    }
    return r._kw;
  }
  function fnSearch(q){
    q=(q||'').trim().toLowerCase();
    const box=document.getElementById('p-screen');if(!box)return;
    const nr=document.getElementById('fnNoResult');
    let total=0,hitRows=0,hitMods=0;
    MOD_IDS.forEach(id=>{
      const m=document.getElementById(id);if(!m)return;
      const rows=[...m.querySelectorAll('[data-k]')];
      let vis=0;
      rows.forEach(r=>{
        const ok=!q||rowKeywords(r).indexOf(q)>=0;
        r.classList.toggle('hit',!!q&&ok);
        r.classList.toggle('hide',!ok);
        if(ok&&q)vis++;
      });
      if(q)m.classList.remove('collapsed');                        // 搜索时自动展开所有分区
      total+=rows.length;hitRows+=vis;if(vis)hitMods++;
      m.classList.toggle('hide',!!q&&vis===0);
      let b=m.querySelector('.hitbadge');
      if(q&&vis){if(!b){b=document.createElement('span');b.className='hitbadge';const h=m.querySelector('.mod-head .tx h4');if(h)h.appendChild(b);}b.textContent='命中 '+vis;}
      else if(b)b.remove();
    });
    const c=document.getElementById('fnCount');
    if(c)c.textContent=q?(hitRows?('🔍 命中 '+hitRows+' 个功能 · '+hitMods+' 个分区'):'没有匹配的功能'):('共 '+total+' 项功能 · 7 个分区');
    const none=!!q&&hitRows===0;
    if(nr){nr.classList.toggle('hide',!none);if(none){const k=nr.querySelector('.key');if(k)k.textContent=q;}}
  }
  function toggleAll(collapsed){
    MOD_IDS.forEach(id=>{const m=document.getElementById(id);if(m)m.classList.toggle('collapsed',collapsed);});
    toast(collapsed?'已收起全部分区（点分区标题可单独展开）':'已展开全部分区');
  }
  function quickFind(k){
    const s=document.getElementById('fnSearch');if(!s)return;
    s.value=k;fnSearch(k);s.focus();
  }
  function gotoMod(id){
    const el=document.getElementById(id);const box=document.querySelector('.abody');if(!el||!box)return;
    const bar=document.querySelector('.findbar');
    const off=(bar?bar.getBoundingClientRect().height:52)+10;   // 让开吸顶速查条，避免分区标题被盖住
    box.scrollTop+=el.getBoundingClientRect().top-box.getBoundingClientRect().top-off;
  }
  function bindScrollSpy(){
    const box=document.querySelector('.abody');if(!box)return;
    const ids=MOD_IDS;
    box.addEventListener('scroll',function(){
      const bar=document.querySelector('.findbar');
      const off=(bar?bar.getBoundingClientRect().height:52)+12;
      let cur=ids[0];
      ids.forEach(function(id){const el=document.getElementById(id);if(!el||el.classList.contains('hide'))return;
        if(el.getBoundingClientRect().top-box.getBoundingClientRect().top<=off)cur=id;});
      document.querySelectorAll('#secNav button').forEach(b=>b.classList.toggle('on',b.dataset.m===cur));
    });
  }
  function bindSeg(id,vals,labels,fn){const el=document.getElementById(id);if(!el)return;el.innerHTML=vals.map((v,i)=>'<button data-v="'+v+'" class="'+(i===0?'sel':'')+'">'+labels[i]+'</button>').join('');el.querySelectorAll('button').forEach(b=>b.onclick=()=>{el.querySelectorAll('button').forEach(x=>x.classList.remove('sel'));b.classList.add('sel');fn(b.dataset.v);});}

  function setPhase(i){phaseIdx=i;ScreenLib.setPhase(ScreenLib.PHASES[i]);const seg=document.getElementById('phaseSeg');if(seg)seg.querySelectorAll('button').forEach((b,j)=>b.classList.toggle('sel',j===i));updateStatus();toast('环节 → '+ScreenLib.PHASES[i]);}
  function pushPhoto(){ScreenLib.pushPhoto();}
  function sendAnnounce(){
    const inp=document.getElementById('annInput')||document.getElementById('dmInput');
    const v=inp&&inp.value.trim()?inp.value.trim():'温馨提醒：婚礼仪式即将开始，请各位嘉宾入座 💒';
    ScreenLib.announce(v);toast('公告已推送');
  }
  function sendDanmu(){
    const inp=document.getElementById('dmInput');const v=inp?inp.value.trim():'';
    const t=v||['新婚快乐！','百年好合❤','早生贵子~','最美新娘🌹'][Math.floor(Math.random()*4)];
    const tg=document.getElementById('dmSw');const open=!tg||tg.classList.contains('on');
    if(!open){toast('弹幕已关闭，发送被拦截（先在上行打开「弹幕开关」）');return;}
    ScreenLib.spawnBullet(t);
    seedBullets.unshift({n:'管理员',t:t,tm:'刚刚'});
    renderBullets();renderOverview();renderStats();
    if(inp)inp.value='';
    toast('弹幕已发送');
  }
  function clearDanmu(){document.querySelectorAll('#scrMain .bullets,#miniScreen .bullets').forEach(b=>b.innerHTML='');toast('弹幕已清空');}
  function lottery(){const names=['赵敏','孙磊','周婷','吴昊','郑爽','冯雪'];const n=names[Math.floor(Math.random()*names.length)];ScreenLib.showWinners({names:[n],prize:'三等奖'});toast('🏆 抽中：'+n);winnerData.unshift({prize:'三等奖',n,phone:'138****'+Math.floor(1000+Math.random()*8999),status:'待领奖',time:now()});renderActivity();renderWinnerMini();renderOverview();renderStats();}
  function draw(){const names=['王思远','陈悦','刘洋','赵敏','孙磊'];const n=names[Math.floor(Math.random()*names.length)];ScreenLib.showWinners({names:[n],prize:'🎉 恭喜中奖'});toast('🎉 开奖：'+n);winnerData.unshift({prize:'一等奖',n,phone:'138****'+Math.floor(1000+Math.random()*8999),status:'待领奖',time:now()});renderActivity();renderWinnerMini();renderOverview();renderStats();}
  function nextPhase(){const n=ScreenLib.nextPhase();phaseIdx=ScreenLib.PHASES.indexOf(n);const seg=document.getElementById('phaseSeg');if(seg)seg.querySelectorAll('button').forEach((b,j)=>b.classList.toggle('sel',j===phaseIdx));updateStatus();toast('环节 → '+n);}
  function startCeremony(){ScreenLib.setBigPhase('仪式');phaseIdx=1;const seg=document.getElementById('phaseSeg');if(seg)seg.querySelectorAll('button').forEach((b,j)=>b.classList.toggle('sel',j===1));updateStatus();toast('🎬 仪式开始（已切换环节）');}
  function cycleBg(){const nx=ScreenLib.cycleBg();toast('背景：'+ScreenLib.BG_NAME[nx]);}
  function applyBg(){const sel=document.querySelector('#bgSeg button.sel');if(sel)ScreenLib.setBg(sel.dataset.v);toast('已应用背景：'+ScreenLib.BG_NAME[ScreenLib.getBg()]);}
  function refresh(){toast('已刷新大屏状态');}
  function cacheClear(){toast('已通知大屏清理缓存');}
  function togglePw(){ScreenLib.togglePw();}
  /* 预览静音：只属于「大屏实时预览」卡，不再出现在系统维护里 */
  function toggleMute(){muted=!muted;const b=document.getElementById('mMute');if(b)b.textContent=muted?'🔈 静音中':'🔇 预览静音';toast(muted?'预览已静音':'预览已恢复');}
  function musicCtrl(a){toast('音乐：'+({prev:'上一首',next:'下一首',pause:'暂停',resume:'继续',stop:'停止'}[a]||a));}
  /* 图片控制台：点缩略图直接跳到那一张 */
  const PHOTO_NAMES=['海边日落','雪山旅途','求婚之夜','城市漫步','春日野餐','蜜月旅行'];
  function photoPick(i){
    const box=document.querySelector('#miniScreen .carousel');
    if(box){const sl=[...box.children];if(sl.length){sl.forEach(x=>x.classList.remove('on'));sl[i%sl.length].classList.add('on');}}
    const g=document.getElementById('photoGrid');
    if(g)g.querySelectorAll('.ph').forEach((p,j)=>p.classList.toggle('on',j===i%PHOTO_NAMES.length));
    toast('已推送照片：'+PHOTO_NAMES[i%PHOTO_NAMES.length]);
  }
  /* 音乐控制台：选曲 */
  const MUSIC_NAMES=['Beautiful in White','婚礼进行曲（钢琴版）','A Thousand Years'];
  function musicPick(i){
    const box=document.getElementById('musicList');if(!box)return;
    box.querySelectorAll('.mi').forEach((m,j)=>{
      m.classList.toggle('on',j===i);
      let pl=m.querySelector('.pl');
      if(j===i){if(!pl){pl=document.createElement('span');pl.className='pl';m.appendChild(pl);}pl.textContent='播放中';}
      else if(pl)pl.remove();
    });
    toast('播放：'+MUSIC_NAMES[i]);
  }
  /* 视频控制台：选片（单击选中，双击播放） */
  function videoPick(i){
    const box=document.getElementById('videoList');if(!box)return;
    box.querySelectorAll('.mi').forEach((m,j)=>{
      m.classList.toggle('on',j===i);
      const du=m.querySelector('.du');if(du)du.textContent=j===i?'待播放':'—';
    });
    toast('已选中：'+(box.querySelectorAll('.mi')[i].querySelector('.nm').textContent));
  }
  function videoPlay(){
    const sel=document.querySelector('#videoList .mi.on .nm');
    toast(sel?('▶ 播放：'+sel.textContent+'（照片墙让位）'):'视频播放中（照片墙让位）');
  }
  function videoCtrl(a){toast('视频：'+({prev:'上一个',next:'下一个',stop:'停止',pause:'暂停'}[a]||a));}
  function pushVideo(v){toast('已推送视频：'+v);}

  /* =========================================================
     图片 / 音乐 / 视频控制台 —— 对齐真实工程的三个卡片
     ========================================================= */
  /* ---------- 图片：三联缩略走带（上 / 当前 / 下，点哪跳哪） ---------- */
  const PHOTO_GRAD=['linear-gradient(135deg,#d98b86,#c8a45c)','linear-gradient(135deg,#7fa6c9,#e8d6ad)','linear-gradient(135deg,#c97b75,#f4e6e2)','linear-gradient(135deg,#9b7ec9,#e8d6ad)','linear-gradient(135deg,#7ec9a0,#e8d6ad)','linear-gradient(135deg,#c97b9b,#d6e8ad)'];
  let pIdx=0, photoPaused=false, imgInterval=5;
  function getPhotoIdx(){return pIdx;}
  function photoJump(i){
    const n=PHOTO_NAMES.length;
    pIdx=((i%n)+n)%n;
    const box=document.querySelector('#miniScreen .carousel');
    if(box){const sl=[...box.children];if(sl.length){sl.forEach(x=>x.classList.remove('on'));sl[pIdx%sl.length].classList.add('on');}}
    renderImgStrip();toast('已跳转：'+PHOTO_NAMES[pIdx]+'（'+(pIdx+1)+' / '+n+'）');
  }
  function togglePhotoPause(){
    photoPaused=!photoPaused;
    const b=document.getElementById('photoPause');
    if(b){b.textContent=photoPaused?'▶':'⏸';b.title=photoPaused?'恢复自动轮播':'暂停自动轮播';}
    toast(photoPaused?'已暂停自动轮播':'已恢复自动轮播');
  }
  function setImgInterval(v){imgInterval=Number(v)||5;renderImgMeta();toast('切换节奏：'+imgInterval+' 秒');}
  function toggleImgCfg(){const b=document.getElementById('imgCfgBlk');if(b)b.classList.toggle('hidepanel');}
  function refreshPhotos(){renderImgStrip();toast('已刷新照片列表（'+PHOTO_NAMES.length+' 张）');}
  function renderImgStrip(){
    const el=document.getElementById('imgStrip');if(!el)return;
    const n=PHOTO_NAMES.length;
    const roles=[[(pIdx-1+n)%n,'上一张'],[pIdx,'当前'],[(pIdx+1)%n,'下一张']];
    el.innerHTML=roles.map(function(o,k){
      const cur=k===1;
      return '<button class="th'+(cur?' cur':'')+'" onclick="Admin.photoJump('+o[0]+')" title="'+PHOTO_NAMES[o[0]]+' · 点击跳转">'+
        '<div class="im" style="background:'+PHOTO_GRAD[o[0]]+'"></div>'+
        '<div class="cap">'+o[1]+' · '+PHOTO_NAMES[o[0]]+'</div>'+
        (cur?'<span class="badge">当前</span>':'')+'</button>';
    }).join('');
    const c=document.getElementById('photoCounter');if(c)c.textContent=(pIdx+1)+' / '+n;
    renderImgMeta();
  }
  function renderImgMeta(){
    const m=document.getElementById('imgMeta');
    if(m)m.textContent='模板 '+(TPL_LABEL[curTpl]||curTpl)+' · 动画 '+(FX_LABEL[curFx]||curFx)+' · 节奏 '+imgInterval+'s';
  }

  /* ---------- 音乐：正在播放 / 走带 + 四态 + 静音 / 音量 / 歌单 ---------- */
  const MUSIC=[{n:'Beautiful in White',d:232},{n:'婚礼进行曲（钢琴版）',d:160},{n:'A Thousand Years',d:298}];
  const MUS_MODE=[['single','🔂 单曲循环'],['sequence','🔁 顺序播放'],['random','🔀 随机播放'],['once','➡️ 单次播放']];
  let musIdx=0, musMode='sequence', musMuted=false, musVol=60, musPlaying=true, musSec=0, musPushed=null, musTimer=null;
  function fmtSec(s){s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
  function musLabel(){const f=MUS_MODE.filter(m=>m[0]===musMode)[0];return f?f[1]:'🔁 顺序播放';}
  function renderMusic(){
    const t=MUSIC[musIdx]||MUSIC[0];
    const nm=document.getElementById('musNowName');
    if(nm)nm.textContent=(musPushed!==null?'推送中 · ':'')+t.n;
    const sk=document.getElementById('musSeek');if(sk){sk.max=t.d;sk.value=Math.min(musSec,t.d);}
    const cu=document.getElementById('musCur'),du=document.getElementById('musDur');
    if(cu)cu.textContent=fmtSec(musSec);if(du)du.textContent=fmtSec(t.d);
    const mb=document.getElementById('musMode');if(mb)mb.textContent=musLabel();
    const pb=document.getElementById('musPlay');if(pb)pb.textContent=musPlaying?'⏸':'▶';
    const mu=document.getElementById('musMute');
    if(mu){mu.textContent=musMuted?'🔇 已静默':'🔊 出声';mu.classList.toggle('off',musMuted);}
    const box=document.getElementById('musicList');
    if(box)box.innerHTML=MUSIC.map(function(m,i){
      const on=(musPushed===null?i===musIdx:musPushed===i);
      const tag=musPushed===i?'推送中':(i===musIdx?(musPlaying?'播放中':'已暂停'):'');
      return '<div class="row'+(on?' on':'')+'"><span class="ix">'+String(i+1).padStart(2,'0')+'</span>'+
        '<span class="nm">'+m.n+'</span>'+(tag?'<span class="tag">'+tag+'</span>':'')+
        '<button class="push" onclick="Admin.pushTrack('+i+')">推送</button></div>';
    }).join('');
    const cnt=document.getElementById('musCount');if(cnt)cnt.textContent=MUSIC.length;
    const sp=document.getElementById('musStopPush');if(sp)sp.classList.toggle('hide',musPushed===null);
    const vv=document.getElementById('musVolV');if(vv)vv.textContent=musVol;
  }
  function musicToggle(){musPlaying=!musPlaying;renderMusic();startMusicTick();toast(musPlaying?'音乐已继续':'音乐已暂停');}
  function cycleMusMode(){
    const i=MUS_MODE.map(m=>m[0]).indexOf(musMode);
    musMode=MUS_MODE[(i+1)%MUS_MODE.length][0];renderMusic();toast('播放模式：'+musLabel());
  }
  function toggleMasterMute(){musMuted=!musMuted;renderMusic();toast(musMuted?'大屏音乐已静默':'大屏音乐已恢复出声');}
  function setMusVol(v){musVol=Number(v)||0;const s=document.getElementById('musVolV');if(s)s.textContent=musVol;}
  function musicSeek(v){musSec=Number(v)||0;renderMusic();}
  function pushTrack(i){musPushed=i;musIdx=i;musSec=0;musPlaying=true;renderMusic();startMusicTick();toast('已推送「'+MUSIC[i].n+'」到大屏');}
  function stopPush(){musPushed=null;renderMusic();toast('已停止推送，歌单继续');}
  function importMusic(){toast('已从曲库导入 1 首到歌单');}
  function musicCtrl(a){
    const n=MUSIC.length;
    if(a==='next'||a==='prev'){
      musIdx=a==='next'?(musIdx+1)%n:(musIdx-1+n)%n;musSec=0;musPlaying=true;musPushed=null;
      renderMusic();toast('音乐：'+(a==='next'?'下一首':'上一首')+' · '+MUSIC[musIdx].n);
    }else if(a==='pause'){musPlaying=false;renderMusic();toast('音乐已暂停');}
    else if(a==='resume'){musPlaying=true;renderMusic();toast('音乐已继续');}
    else if(a==='stop'){musPlaying=false;musSec=0;renderMusic();toast('音乐已停止');}
    startMusicTick();
  }
  /* 进度条走动（1s 一跳）：模拟大屏上报的播放进度 */
  function startMusicTick(){
    if(!document.getElementById('musicList'))return;
    if(musTimer)return;
    musTimer=setInterval(function(){
      if(!document.getElementById('musicList')){clearInterval(musTimer);musTimer=null;return;}
      if(!musPlaying)return;
      const t=MUSIC[musIdx];musSec++;
      if(musSec>=t.d){
        if(musMode==='single')musSec=0;
        else if(musMode==='once'){musPlaying=false;musSec=0;}
        else{musIdx=musMode==='random'?Math.floor(Math.random()*MUSIC.length):(musIdx+1)%MUSIC.length;musSec=0;}
      }
      renderMusic();
    },1000);
  }

  /* ---------- 视频：正在播放 / 走带 + 循环 + 静音推送 / 音量 / 选片网格 ---------- */
  const VIDEOS=[{n:'4dc9…2106b.mp4',lib:true},{n:'2k_2倍_音乐爱.mp4',lib:true},{n:'2k_片尾之婚礼-与潘.mp4',lib:true}];
  let vidSel=0, vidPlayIdx=null, vidPaused=false, vidLoop=false, vidMutePush=false, vidVol=80, vidMode='full';
  function vidModeLabel(){return vidMode==='window'?'窗口':'整屏';}
  function renderVideo(){
    const g=document.getElementById('videoGrid');
    if(g)g.innerHTML=VIDEOS.map(function(v,i){
      const on=i===vidSel, playing=vidPlayIdx===i&&!vidPaused;
      return '<button class="vc'+(on?' on':'')+'" onclick="Admin.videoSelect('+i+')" ondblclick="Admin.playVideo('+i+')" title="'+v.n+' · 双击按「'+vidModeLabel()+'」播放">'+
        '<span class="ic">🎬</span><span class="nm">'+v.n+'</span>'+
        (playing?'<span class="badge">播放中</span>':(v.lib?'<span class="badge lib">大屏库</span>':''))+'</button>';
    }).join('');
    const nm=document.getElementById('vidNowName');
    if(nm)nm.textContent=vidPlayIdx!==null?('播放中 · '+VIDEOS[vidPlayIdx].n):('待播放 · '+VIDEOS[vidSel].n);
    const tp=document.getElementById('vidNowTip');
    if(tp)tp.textContent=vidPlayIdx!==null?('按「'+vidModeLabel()+'」播放 · 循环：'+(vidLoop?'开':'关')):('切到「'+vidModeLabel()+'」· 双击选片即可播放');
    const pb=document.getElementById('vidPlay');if(pb)pb.textContent=(vidPlayIdx!==null&&!vidPaused)?'⏸':'▶';
    const lb=document.getElementById('vidLoop');if(lb){lb.textContent=vidLoop?'🔁 循环':'➡️ 不循环';lb.classList.toggle('off',!vidLoop);}
    const mu=document.getElementById('vidMutePush');
    if(mu){mu.textContent=vidMutePush?'🔇 静音推送':'🔊 带声推送';mu.classList.toggle('off',vidMutePush);}
    const a=document.getElementById('vidModeTx');if(a)a.textContent=vidModeLabel();
    const b=document.getElementById('vidModeTx2');if(b)b.textContent=vidModeLabel();
    const c=document.getElementById('vidCount');if(c)c.textContent=VIDEOS.length;
    const vv=document.getElementById('vidVolV');if(vv)vv.textContent=vidVol;
  }
  function videoSelect(i){vidSel=i;renderVideo();}
  function playVideo(i){
    vidPlayIdx=(typeof i==='number')?i:vidSel;vidPaused=false;renderVideo();
    toast('▶ 按「'+vidModeLabel()+'」播放：'+VIDEOS[vidPlayIdx].n+(vidMutePush?'（静音推送）':'（带声推送）'));
  }
  function stopVideo(){vidPlayIdx=null;vidPaused=false;renderVideo();toast('已收起视频，照片墙恢复');}
  function videoToggle(){
    if(vidPlayIdx===null){playVideo(vidSel);return;}
    vidPaused=!vidPaused;renderVideo();toast(vidPaused?'视频已暂停':'视频已继续');
  }
  function toggleVidLoop(){vidLoop=!vidLoop;renderVideo();toast(vidLoop?'视频循环已开启':'视频循环已关闭');}
  function toggleVidMutePush(){vidMutePush=!vidMutePush;renderVideo();toast(vidMutePush?'下次推送：静音推送':'下次推送：带声推送');}
  function setVidVol(v){vidVol=Number(v)||0;const s=document.getElementById('vidVolV');if(s)s.textContent=vidVol;}
  function setVideoMode(m){vidMode=m;renderVideo();toast('播放方式：'+vidModeLabel());}
  function toggleVidCfg(){const b=document.getElementById('vidCfgBlk');if(b)b.classList.toggle('hidepanel');}
  function importVideo(){toast('已将 1 段视频加入大屏视频库');}
  function videoCtrl(a){
    const n=VIDEOS.length;
    if(a==='next'||a==='prev'){vidSel=a==='next'?(vidSel+1)%n:(vidSel-1+n)%n;renderVideo();toast('视频：'+(a==='next'?'下一片':'上一片')+' · '+VIDEOS[vidSel].n);}
    else if(a==='stop'){stopVideo();}
    else if(a==='pause'){if(vidPlayIdx!==null){vidPaused=true;renderVideo();toast('视频已暂停');}}
    else if(a==='resume'){if(vidPlayIdx!==null){vidPaused=false;renderVideo();toast('视频已继续');}}
  }
  function applyInvite(){InviteState.groom=document.getElementById('edGroom').value||'新郎';InviteState.bride=document.getElementById('edBride').value||'新娘';InviteState.dateShort=document.getElementById('edDate').value;InviteState.lunar=document.getElementById('edLunar').value;InviteState.place=document.getElementById('edPlace').value;syncInviteDOM();toast('已保存并刷新预览');}
  function logout(){const l=document.getElementById('login');if(l)l.style.display='flex';const a=document.getElementById('ash');if(a)a.style.display='none';toast('已退出登录');}
  function now(){const d=new Date();return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}

  return {login,switchTab,pushPhoto,nextPhoto:()=>ScreenLib.nextPhoto(),prevPhoto:()=>ScreenLib.prevPhoto(),sendAnnounce,hideAnnounce,sendDanmu,clearDanmu,toggleDanmu,lottery,draw,showWinners,hideWinners,nextPhase,prevPhase,startCeremony,cycleBg,applyBg,refresh,cacheClear,togglePw,toggleMute,setPhase,setMedia,applyInvite,pickTpl,logout,fnSearch,quickFind,toggleAll,gotoMod,bindScrollSpy,updateStatus,fillSlot,renderStats,
    /* 图片 / 音乐 / 视频控制台（对齐真实卡片布局） */
    photoPick,musicPick,videoPick,getPhotoIdx,photoJump,togglePhotoPause,setImgInterval,toggleImgCfg,refreshPhotos,renderImgStrip,
    musicCtrl,musicToggle,cycleMusMode,toggleMasterMute,setMusVol,musicSeek,pushTrack,stopPush,importMusic,renderMusic,
    videoPlay:playVideo,videoSelect,playVideo,stopVideo,videoToggle,videoCtrl,toggleVidLoop,toggleVidMutePush,setVidVol,setVideoMode,toggleVidCfg,importVideo,renderVideo,pushVideo};
})();
document.addEventListener('DOMContentLoaded',function(){
  const al=document.getElementById('admLogin');if(al)al.onclick=Admin.login;
  const ap=document.getElementById('admPass');if(ap)ap.addEventListener('keydown',e=>{if(e.key==='Enter')Admin.login();});
  document.querySelectorAll('.anav button').forEach(b=>b.onclick=()=>Admin.switchTab(b.dataset.p));
  document.querySelectorAll('#msub button').forEach(b=>b.onclick=()=>Admin.setMedia(b.dataset.m));
  const lo=document.getElementById('admLogout');if(lo)lo.onclick=()=>Admin.logout();
  document.querySelectorAll('#secNav button').forEach(b=>b.onclick=()=>Admin.gotoMod(b.dataset.m));
  if(document.getElementById('p-screen'))Admin.bindScrollSpy();
  /* 分区折叠：给每个分区标题注入折叠指示，点击即可收起/展开 */
  document.querySelectorAll('#p-screen .mod-head').forEach(h=>{
    if(!h.querySelector('.chev')){const c=document.createElement('span');c.className='chev';c.textContent='▾';h.appendChild(c);}
    /* 卡头右侧动作按钮（样式 / 导入照片 / 播放选项…）不应触发折叠 */
    h.onclick=function(e){if(e.target.closest&&e.target.closest('.mh-acts'))return;const m=h.closest('.mod');if(m)m.classList.toggle('collapsed');};
  });
  /* 键盘快捷键：Ctrl/⌘+K 定位搜索框，Esc 清空 */
  document.addEventListener('keydown',function(e){
    const s=document.getElementById('fnSearch');if(!s)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();s.focus();s.select();return;}
    if(e.key==='Escape'&&document.activeElement===s){Admin.fnSearch('');s.value='';s.blur();}
  });
  /* 直达链接：admin.html?demo=1&tab=screen&mod=m-av&q=弹幕
     免登录直达指定 Tab / 分区 / 搜索词（便于演示与分享） */
  const q=new URLSearchParams(location.search);
  if(q.get('demo')==='1'&&document.getElementById('login')){
    Admin.login();
    const t=q.get('tab');if(t)setTimeout(()=>Admin.switchTab(t),80);
    const md=q.get('mod');
    const kw=q.get('q');
    setTimeout(()=>{
      if(md)Admin.gotoMod(md);
      if(kw){const s=document.getElementById('fnSearch');if(s){s.value=kw;Admin.fnSearch(kw);}}
    },240);
  }
});

/* ---------- 小程序 MiniApp（真实：mini.activity 抽奖 + mini.bullet 弹幕） ---------- */
const MiniApp=(function(){
  let rsvpDone=false, joined=false, revealed=false, timer=null;
  const ACTIVITY={title:'开奖倒计时',joinText:'点击送祝福 参与抽奖',joinedText:'已参与，等待开奖',winText:'恭喜你，已中奖！',loseText:'未中奖，谢谢参与~',accent:'#f2786d'};
  const BLESS=['祝百年好合！','新婚快乐❤','永结同心~','早生贵子🍼','最美新娘🌹','甜甜蜜蜜','羡慕了😍','幸福久久'];

  function switchTab(name){
    document.querySelectorAll('.mp-page').forEach(p=>p.classList.toggle('on',p.dataset.mp===name));
    document.querySelectorAll('.mp-tabbar .tb').forEach(t=>t.classList.toggle('on',t.dataset.mp===name));
    const map={home:'婚礼秀',info:'婚礼邀请函',album:'婚纱相册',bless:'祝福墙',lottery:'开奖倒计时',mine:'我的'};
    const t=document.getElementById('mpNavTitle');if(t&&map[name])t.textContent=map[name];
  }
  function openScreen(){const ov=document.getElementById('mpScreenOverlay');if(!ov)return;ov.classList.add('show');ScreenLib.ensure();setTimeout(ScreenLib.resizeAll,60);toast('已进入现场大屏（演示）');}
  function closeScreen(){const ov=document.getElementById('mpScreenOverlay');if(ov)ov.classList.remove('show');}
  function sendBless(toScreen){
    const inp=document.getElementById('mpBlessInput');if(!inp)return;const v=inp.value.trim();if(!v){toast(BLESS[Math.floor(Math.random()*BLESS.length)]?'写点祝福吧~':'');return;}
    addBless(v,toScreen);inp.value='';
    if(toScreen){ScreenLib.ensure();setTimeout(ScreenLib.resizeAll,60);ScreenLib.spawnBullet(v);toast('祝福已送上报幕大屏 🎉');}
    else toast('祝福已送达新人');
    join(); // 送祝福即参与抽奖（对齐 mini.activity.joinText）
  }
  function addBless(text,toScreen){
    const list=document.getElementById('mpBlessList');if(!list)return;
    const nm=['小美','阿杰','Lucy','老王','婷婷','大壮'][Math.floor(Math.random()*6)];
    const div=document.createElement('div');div.className='bless-item'+(toScreen?' to-screen':'');
    div.innerHTML='<div class="ava">'+nm[0]+'</div><div class="ct"><div class="nm">'+nm+'</div><div class="tx">'+text+'</div>'+(toScreen?'<span class="tag">已上大屏</span>':'')+'<div class="tm">刚刚 · 来自小程序</div></div>';
    list.insertBefore(div,list.firstChild);
  }
  function join(){
    if(joined)return;joined=true;
    const st=document.getElementById('mpJoinStatus');if(st)st.innerHTML='<span class="lot-joined">✓ '+ACTIVITY.joinedText+'</span>';
    const btn=document.getElementById('mpJoinBtn');if(btn){btn.textContent='已参与 · 等待开奖';btn.classList.add('joined');}
    const stepper=document.getElementById('mpLotStepper');if(stepper)stepper.querySelectorAll('.st').forEach((s,i)=>s.classList.toggle('on',i<=1));
    let cd=5;const cdEl=document.getElementById('mpCountdown');
    clearInterval(timer);timer=setInterval(()=>{cd--;if(cdEl)cdEl.textContent=cd>0?('00:0'+cd):'开奖中…';if(cd<=0){clearInterval(timer);reveal();}},1000);
  }
  function reveal(){
    revealed=true;
    const won=Math.random()<0.5;
    const box=document.getElementById('mpLotResult');if(box){box.style.display='block';box.className='lot-result '+(won?'win':'lose');box.innerHTML=(won?'🏆 ':'💫 ')+(won?ACTIVITY.winText:ACTIVITY.loseText);}
    const stepper=document.getElementById('mpLotStepper');if(stepper)stepper.querySelectorAll('.st').forEach((s,i)=>s.classList.toggle('on',i<=2));
    toast(won?'恭喜你，已中奖！🏆':'未中奖，谢谢参与~');
  }
  function joinFromBtn(){join();toast('已参与抽奖，等待开奖');}
  function rsvp(){
    const name=document.getElementById('mpRsvpName');const cnt=document.getElementById('mpRsvpCnt');const att=document.getElementById('mpRsvpAtt');
    const ok=att?att.value:'';const n=name?name.value.trim():'';
    if(!n){toast('请填写称呼');return;}
    rsvpDone=true;
    const flag=document.getElementById('mpRsvpFlag');if(flag)flag.outerHTML='<span class="mp-rsvp-flag" id="mpRsvpFlag">已确认'+(ok==='是'?'出席':ok==='否'?'缺席':'待定')+'</span>';
    const note=document.getElementById('mpRsvpNote');if(note)note.textContent='感谢 '+n+' 的回执，已记录'+(ok==='是'?'出席 ':'')+(cnt?cnt.value:'1')+' 人';
    toast('回执提交成功（已同步后台）');
  }
  function init(){
    document.querySelectorAll('.mp-tabbar .tb').forEach(t=>t.onclick=()=>switchTab(t.dataset.mp));
    const coverEnter=document.getElementById('mpEnterInvite');if(coverEnter)coverEnter.onclick=()=>switchTab('info');
    const coverBless=document.getElementById('mpCoverBless');if(coverBless)coverBless.onclick=()=>switchTab('bless');
    const coverLot=document.getElementById('mpCoverLottery');if(coverLot)coverLot.onclick=()=>switchTab('lottery');
    const openBtn=document.getElementById('mpOpenScreen');if(openBtn)openBtn.onclick=openScreen;
    const closeBtn=document.getElementById('mpScreenClose');if(closeBtn)closeBtn.onclick=closeScreen;
    const sendBtn=document.getElementById('mpBlessSend');if(sendBtn)sendBtn.onclick=()=>sendBless(false);
    const toScreenBtn=document.getElementById('mpBlessToScreen');if(toScreenBtn)toScreenBtn.onclick=()=>sendBless(true);
    const rsvpBtn=document.getElementById('mpRsvpBtn');if(rsvpBtn)rsvpBtn.onclick=rsvp;
    const joinBtn=document.getElementById('mpJoinBtn');if(joinBtn)joinBtn.onclick=joinFromBtn;
    const mineScreen=document.getElementById('mpMineScreen');if(mineScreen)mineScreen.onclick=openScreen;
    const seedList=document.getElementById('mpBlessList');
    if(seedList&&!seedList.dataset.seeded){seedList.dataset.seeded='1';['祝百年好合！','新婚快乐❤','永结同心~'].forEach(t=>addBless(t,false));}
  }
  return {init,switchTab,openScreen,closeScreen,sendBless,rsvp,join,reveal,ACTIVITY};
})();
document.addEventListener('DOMContentLoaded',function(){ if(document.querySelector('.mp'))MiniApp.init(); });
