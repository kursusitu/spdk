// Regresi v1.0.18: escaping, cache bacaan, sesi dan loader. Data rekaan sahaja; tiada sambungan luar.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const EVIL='"><img src=x onerror=alert(1)>\'';
function harness({hash='#login',store={},reply=()=>({success:true})}={}){
  const els={},calls=[],listeners={},values=new Map(Object.entries(store));
  const node=()=>({innerHTML:'',style:{},value:'',appendChild(){},addEventListener(){},remove(){}});
  ['app','tc','lo','lo-t','dc'].forEach(k=>els[k]=node());
  const storage={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
  const window={location:{pathname:'/spdk/',search:'',hash},history:{replaceState(){}},addEventListener:(t,f)=>{listeners[t]=f}};
  const context={console,window,localStorage:storage,sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},navigator:{},URL,URLSearchParams,setTimeout:()=>0,setInterval(){},clearTimeout(){},confirm:()=>true,
    document:{body:node(),getElementById:id=>els[id]||null,createElement:node,querySelectorAll:()=>[]},
    fetch:async(url,o={})=>{if(!o.body)return{ok:false};const b=JSON.parse(o.body);calls.push(b.action);const d=await reply(b,els);return{ok:true,status:200,headers:{get:()=>'application/json'},json:async()=>d}}};
  vm.createContext(context);vm.runInContext(script,context);
  return{context,els,calls,listeners,values};
}
const auth=(extra={})=>({spdk_token:'t',spdk_role:'peserta',spdk_nama:'Ujian',...extra});
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r))};

test('reset token and certId from the URL never reach markup unescaped',()=>{
  for(const hash of ['#reset-password?token=','#verify-cert?certId=']){
    const h=harness({hash:hash+encodeURIComponent(EVIL)});h.listeners.load();
    assert.match(h.els.app.innerHTML,/auth-card/);assert.doesNotMatch(h.els.app.innerHTML,/<img src=x/);
  }
  assert.doesNotMatch(html,/onclick="doReset/);
});
test('user names are escaped in the shell and in onclick arguments',()=>{
  const h=harness({store:auth({spdk_nama:EVIL})});
  assert.doesNotMatch(h.context.shell('x','x',''),/<img src=x/);
  const arg=h.context.jsArg(EVIL);
  assert.doesNotMatch(arg,/["<>']/);
  assert.equal(JSON.parse(arg.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')),EVIL);
});
test('no QR content is sent to a third-party image service',()=>{
  assert.doesNotMatch(html,/create-qr-code/);
  assert.match(harness().context.qrDataUrl('https://example.test'),/^data:image\/svg\+xml,/);
});
test('cached reads are reused, isolated from callers, bypassed by fresh and cleared by any write',async()=>{
  const h=harness({store:auth(),reply:()=>({success:true,sijil:[]})}),api=h.context.api;
  (await api('getSijilSaya')).sijil.push('ubah');
  assert.equal((await api('getSijilSaya')).sijil.length,0);assert.equal(h.calls.length,1);
  await api('getSijilSaya',{},{fresh:true});assert.equal(h.calls.length,2);
  await api('submitMaklumBalas');await api('getSijilSaya');assert.equal(h.calls.length,4);
  h.context.clearAuth();h.context.saveAuth('t2','peserta','B');await api('getSijilSaya');assert.equal(h.calls.length,5);
});
test('a read that overlaps a write is not cached',async()=>{
  let release;const h=harness({store:auth(),reply:b=>b.action==='getSijilSaya'&&!release?new Promise(r=>{release=()=>r({success:true})}):{success:true}});
  const slow=h.context.api('getSijilSaya');await settle();await h.context.api('submitMaklumBalas');release();await slow;
  await h.context.api('getSijilSaya');assert.equal(h.calls.filter(a=>a==='getSijilSaya').length,2);
});
test('attendance, registration and user lists are never cached',async()=>{
  const h=harness({store:auth()});
  for(const a of ['getSenaraiKehadiran','getSenaraiPendaftaran','getSenaraiPengguna','previewCpdSync']){await h.context.api(a);await h.context.api(a);}
  assert.equal(h.calls.length,8);
});
test('reload skips renewal only while the last renewal is recent',async()=>{
  const recent=harness({hash:'#dashboard',store:auth({spdk_renewed_at:String(Date.now()-60000)})});recent.listeners.load();await settle();
  assert.deepEqual(recent.calls,['getDashboardPeserta']);
  for(const at of [Date.now()-360000,Date.now()+360000]){
    const h=harness({hash:'#dashboard',store:auth({spdk_renewed_at:String(at)})});h.listeners.load();await settle();
    assert.deepEqual(h.calls,['renewSession','getDashboardPeserta']);
  }
});
test('a revoked session still logs out when renewal was skipped',async()=>{
  const h=harness({hash:'#dashboard',store:auth({spdk_renewed_at:String(Date.now())}),reply:()=>({success:false,auth:false,message:'Sesi telah tamat.'})});
  h.listeners.load();await settle();
  assert.equal(h.values.get('spdk_token'),undefined);assert.equal(h.context.window.location.hash,'#login');
});
test('loader shows during a read, blocks only for manual loading, and hides on success or failure',async()=>{
  let seen;const h=harness({store:auth(),reply:(b,els)=>{seen=[els.lo.style.display,els.lo.className];if(b.action==='getProfil')throw new Error('putus');return{success:true}}});
  await h.context.api('getSijilSaya');assert.deepEqual(seen,['flex','']);assert.equal(h.els.lo.style.display,'none');
  await assert.rejects(h.context.api('scanQR',{},{isCurrent:()=>false}));assert.equal(h.els.lo.style.display,'none');
  h.context.loading(true);assert.equal(h.els.lo.className,'blocking');h.context.loading(false);assert.equal(h.els.lo.style.display,'none');
});
test('native browser popups are only used as the fallback inside ask()',()=>{
  assert.equal((script.match(/\bconfirm\(/g)||[]).filter(Boolean).length,2);
  assert.equal((script.match(/[^.\w]prompt\(/g)||[]).length,2);
  assert.doesNotMatch(script,/if\(!ask\(|&&!ask\(/);
});
test('idle admin sessions are closed on startup while participants and active admins stay signed in',async()=>{
  const old=String(Date.now()-31*60000);
  for(const [role,last,kept] of [['admin',old,false],['superadmin',old,false],['peserta',old,true],['admin',String(Date.now()-60000),true]]){
    const h=harness({hash:'#dashboard',store:auth({spdk_role:role,spdk_last_active:last,spdk_renewed_at:String(Date.now())})});
    h.listeners.load();await settle();
    assert.equal(h.values.has('spdk_token'),kept,role+last);
    assert.equal(h.calls.includes('logKeluar'),!kept);
  }
});
test('password rule matches the policy shown to users',()=>{
  const f=harness().context.passwordError;
  for(const p of ['Abc1234','abcdefg1','Abcdefgh'])assert.ok(f(p));
  assert.equal(f('Abcdefg1'),'');
});
