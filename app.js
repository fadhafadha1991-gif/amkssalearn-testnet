const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=s=>esc(s).replace(/\$([^$]+)\$/g,'<span class="m" dir="ltr">$1</span>');
const plain=s=>s.replace(/\$/g,"");
const AVATARS=["🦊","🐼","🦁","🐯","🐸","🦉","🐬","🚀"];
/* منافسون افتراضيون للتجربة */
const DEMO=[["سلمى",5,"middle",460],["ياسين",2,"high",390],["أمين",6,"primary",310],["هبة",1,"lang",240],["أنس",3,"middle",170],["ريم",4,"primary",90]].map(d=>({name:d[0],avatar:d[1],level:d[2],points:d[3],demo:true}));
const KEY="amkssalearn_v1";
const fresh=(name,level,avatar)=>({name,level,avatar,points:0,done:{},quiz:{},last:null,public:true,resetAt:0});
let S={accounts:{guest:fresh("زائر","middle",0)},current:"guest",theme:null};
try{const x=JSON.parse(localStorage.getItem(KEY));if(x&&x.accounts&&x.accounts[x.current])S=x}catch(e){}
const me=()=>S.accounts[S.current];
const lesson=id=>LESSONS.find(l=>l.id===id);
const levelOf=id=>LEVELS.find(l=>l.id===id);

/* ---------- التخزين والمزامنة ---------- */
let cloud=null,uid=null,others=[],cloudReady=false,timer=null,chain=Promise.resolve(),sync="local";
function save(){try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}
 if(!cloudReady)return;clearTimeout(timer);timer=setTimeout(push,800)}
function push(){const a=me(),priv={accounts:S.accounts,current:S.current};
 const body=JSON.parse(JSON.stringify(priv));
 chain=chain.then(async()=>{await cloud.doc("data/users/"+uid+"/profile").set(body);
  const pub=cloud.doc("leaderboard/"+uid);
  if(S.current!=="guest"&&a.public)await pub.set({name:a.name,avatar:a.avatar,level:a.level,points:a.points});
  else await pub.delete();
 }).then(()=>{sync="cloud"},()=>{sync="error"})}
function merge(x,y){if(!x)return y;if((x.resetAt||0)!==(y.resetAt||0))return (x.resetAt||0)>(y.resetAt||0)?x:y;
 const m={...x,done:{...y.done,...x.done},quiz:{...y.quiz},points:Math.max(x.points,y.points),last:x.last||y.last};
 for(const k in x.quiz)if(!m.quiz[k]||x.quiz[k].best>=m.quiz[k].best)m.quiz[k]=x.quiz[k];return m}
async function initCloud(){
 if(!window.claude)return;
 try{const [db,user]=await Promise.all([claude.use("db"),claude.use("user")]);
  const id=user&&await user.id();if(!db||!id)return;
  const snap=await db.doc("data/users/"+id+"/profile").get();
  cloud=db;uid=id;
  if(snap.exists){const d=JSON.parse(JSON.stringify(snap.data()));
   for(const k in d.accounts)S.accounts[k]=merge(S.accounts[k],d.accounts[k]);
   if(S.current==="guest"&&S.accounts[d.current])S.current=d.current}
  cloudReady=true;sync="cloud";
  try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}
  if(!snap.exists&&(S.current!=="guest"||me().points))push();
  db.collection("leaderboard").orderBy("points","desc").limit(50).onSnapshot(q=>{
   others=q.docs.filter(d=>d.id!==uid).map(d=>{const v=d.data();return{name:String(v.name||"تلميذ").slice(0,24),avatar:Number(v.avatar)||0,level:String(v.level),points:Number(v.points)||0}});
   if(route[0]==="leaderboard")render()},()=>{});
  if(!quiz&&!modalOpen())render();
 }catch(e){sync="error"}
}

/* ---------- النقاط ---------- */
const rankLevel=p=>Math.floor(p/100)+1;
const TITLES=["مبتدئ","مستكشف","مجتهد","متميز","خبير","عبقري"];
const title=p=>TITLES[Math.min(rankLevel(p)-1,TITLES.length-1)];
function toast(t){const e=document.createElement("div");e.className="toast";e.setAttribute("role","status");e.textContent=t;document.body.appendChild(e);setTimeout(()=>e.remove(),2200)}
function award(n){if(n<=0)return;const a=me(),before=rankLevel(a.points);a.points+=n;
 toast(rankLevel(a.points)>before?"مستوى جديد "+rankLevel(a.points)+"! 🎉":"+"+n+" نقطة ⭐")}
const doneCount=(list=LESSONS)=>list.filter(l=>me().done[l.id]).length;
const pct=list=>list.length?Math.round(100*doneCount(list)/list.length):0;
const prog=v=>`<div class="prog" role="progressbar" aria-valuenow="${v}" aria-valuemin="0" aria-valuemax="100"><i style="width:${v}%"></i></div>`;
function badges(){const a=me(),q=Object.values(a.quiz);return[
 ["🌱","أول درس",doneCount()>=1],["🎯","علامة كاملة",q.some(x=>x.best===x.total)],["📚","5 دروس",doneCount()>=5],["🔥","300 نقطة",a.points>=300]]}

/* ---------- الصفحات ---------- */
let route=["home"],tab="explain",quiz=null;
const crumbs=(...c)=>`<div class="crumbs"><a href="#home">الرئيسية</a>${c.map(x=>"<span>‹</span>"+(x[1]?`<a href="#${x[1]}">${esc(x[0])}</a>`:`<span>${esc(x[0])}</span>`)).join("")}</div>`;
const lessonRow=(l,i)=>`<a class="card lesson tile-l" href="#lesson-${l.id}"><span class="num ${me().done[l.id]?"done":""}">${me().done[l.id]?"✓":i+1}</span><span class="grow"><h3>${esc(l.title)}</h3><span class="small muted">${levelOf(l.level).short} · ${SUBJECTS[l.subj][0]} · ${l.min} دقائق</span></span>${me().quiz[l.id]?`<span class="chip ok"><span class="m">${me().quiz[l.id].best}/${me().quiz[l.id].total}</span></span>`:""}</a>`;
function levelCards(){return `<div class="grid four">${LEVELS.map(v=>{const ls=LESSONS.filter(l=>l.level===v.id);return `<a class="card tile c-${v.c}" href="#level-${v.id}"><span class="ico">${{primary:"1",middle:"2",high:"3",lang:"A"}[v.id]}</span><h3>${v.name}</h3><span class="small muted">${v.hint}</span>${prog(pct(ls))}<span class="small muted">${doneCount(ls)} من ${ls.length} دروس</span></a>`}).join("")}</div>`}
function home(){const a=me(),next=(a.last&&!a.done[a.last]&&lesson(a.last))||LESSONS.find(l=>l.level===a.level&&!a.done[l.id])||LESSONS.find(l=>!a.done[l.id])||LESSONS[0];
 return `<section class="hero"><div class="card welcome"><h1>${S.current==="guest"?"أهلاً بك في AmkssaLearn":"أهلاً "+esc(a.name)+"، لنتعلم اليوم!"}</h1><p>درسك التالي: ${esc(next.title)} (${levelOf(next.level).short})</p><div class="row"><a class="btn sun" href="#lesson-${next.id}">ابدأ الدرس</a>${S.current==="guest"?`<button class="btn soft" data-act="auth">أنشئ حسابك</button>`:""}</div></div>
 <a class="card stack" href="#dashboard"><div class="row"><span class="ava">${AVATARS[a.avatar]||"🦊"}</span><div class="grow"><h3>${esc(a.name)}</h3><span class="small muted">المستوى ${rankLevel(a.points)} · ${title(a.points)}</span></div><span class="chip sun">⭐ ${a.points}</span></div>${prog(pct(LESSONS))}<span class="small muted">التقدم الإجمالي ${pct(LESSONS)}% · أنجزت ${doneCount()} من ${LESSONS.length}</span></a></section>
 <section class="stack"><h2>اختر مستواك</h2>${levelCards()}</section>
 <section class="stack"><h2>دروس مقترحة</h2><div class="grid">${["fractions","equations","derivative","present-toi","fr-present","pythagore"].map(id=>lessonRow(lesson(id),LESSONS.filter(l=>l.level===lesson(id).level&&l.subj===lesson(id).subj).indexOf(lesson(id)))).join("")}</div></section>`}
function levelPage(id){const v=levelOf(id);if(!v)return home();
 const subs=[...new Set(LESSONS.filter(l=>l.level===id).map(l=>l.subj))];
 return `${crumbs([v.name])}<h1>${v.name}</h1><p class="muted">اختر المادة</p><div class="grid c-${v.c}">${subs.map(s=>{const ls=LESSONS.filter(l=>l.level===id&&l.subj===s);return `<a class="card tile" href="#subject-${id}-${s}"><span class="ico">${SUBJECTS[s][1]}</span><h3>${SUBJECTS[s][0]}</h3>${prog(pct(ls))}<span class="small muted">${doneCount(ls)} من ${ls.length} دروس منجزة</span></a>`}).join("")}</div>`}
function subjectPage(lv,s){const v=levelOf(lv),ls=LESSONS.filter(l=>l.level===lv&&l.subj===s);if(!v||!ls.length)return home();
 return `${crumbs([v.short,"level-"+lv],[SUBJECTS[s][0]])}<h1>${SUBJECTS[s][0]} · ${v.short}</h1><div class="stack">${ls.map(lessonRow).join("")}</div>`}
function lessonPage(id){const l=lesson(id);if(!l)return home();
 const tabs=[["explain","الشرح"],["summary","الملخص"],["quiz","الاختبار"]];
 let body="";
 if(tab==="explain"){body=l.b.map((b,i)=>b[0]==="h"?`<h2>${fmt(b[1])}</h2>`:b[0]==="p"?`<div class="para"><p>${fmt(b[1])}</p><button class="mini" data-act="simplify" data-i="${i}">بسّط</button></div>`:b[0]==="ex"?`<div class="ex"><b>مثال: </b>${fmt(b[1])}</div>`:b[0]==="f"?`<div class="formula">${fmt(b[1])}</div>`:`<div class="foreign"><div class="grow"><b lang="${b[1][2]}">${esc(b[1][0])}</b><br><span>${esc(b[1][1])}</span></div>${window.speechSynthesis?`<button class="mini" data-act="say" data-i="${i}">استمع</button>`:""}</div>`).join("")
  +`<div class="row">${me().done[id]?`<span class="chip ok">✓ أنجزت هذا الدرس</span>`:`<button class="btn" data-act="done">أنهيت الدرس (+20)</button>`}<button class="btn soft" data-act="goquiz">انتقل إلى الاختبار</button></div>`}
 else if(tab==="summary"){body=`<h2>الملخص المركز</h2><ul class="sum">${l.s.map(x=>`<li><span>${fmt(x)}</span></li>`).join("")}</ul><div class="row"><button class="btn soft" data-act="goquiz">اختبر فهمك</button></div>`}
 else body=quizView(l);
 return `${crumbs([levelOf(l.level).short,"level-"+l.level],[SUBJECTS[l.subj][0],`subject-${l.level}-${l.subj}`],[l.title])}<h1>${esc(l.title)}</h1>
 <div class="tabs" role="tablist">${tabs.map(t=>`<button role="tab" aria-selected="${tab===t[0]}" data-act="tab" data-t="${t[0]}">${t[1]}</button>`).join("")}</div><article class="card stack reading">${body}</article>`}

/* ---------- الاختبار ---------- */
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
function startQuiz(l,qs,extra){quiz={id:l.id,extra,i:0,score:0,pick:null,end:false,gain:0,qs:qs.map(q=>({q:q[0],o:shuffle(q[1]),a:q[1][0],why:q[2]}))}}
function quizView(l){
 if(!quiz||quiz.id!==l.id){const b=me().quiz[l.id];return `<h2>اختبار تفاعلي</h2><p>${l.q.length} أسئلة مع تصحيح فوري. تربح 10 نقاط عن كل إجابة صحيحة جديدة، و20 نقطة إضافية عند أول علامة كاملة.</p>${b?`<p class="muted">أفضل نتيجة لك: <span class="m">${b.best}/${b.total}</span></p>`:""}<div class="row"><button class="btn" data-act="start">ابدأ الاختبار</button><button class="btn soft" data-act="extra">تمارين إضافية</button></div>`}
 if(quiz.end)return `<div class="score">${quiz.score}/${quiz.qs.length}</div><h2>${quiz.score===quiz.qs.length?"ممتاز! علامة كاملة 🏆":quiz.score*2>=quiz.qs.length?"أحسنت، اقتربت من الكمال":"راجع الملخص وحاول مجدداً"}</h2><p>${quiz.extra?"هذا تدريب إضافي ولا يغير رصيدك.":quiz.gain?"ربحت "+quiz.gain+" نقطة.":"لا نقاط جديدة، فقد سبق أن حققت هذه النتيجة أو أفضل."}</p><div class="row"><button class="btn" data-act="start">أعد الاختبار</button><button class="btn soft" data-act="extra">تمارين إضافية</button><button class="btn line" data-act="tab" data-t="summary">راجع الملخص</button></div>`;
 const q=quiz.qs[quiz.i],p=quiz.pick;
 return `<div class="row"><span class="chip">${quiz.extra?"تدريب إضافي · ":""}سؤال ${quiz.i+1} من ${quiz.qs.length}</span><div class="grow">${prog(Math.round(100*(quiz.i+(p!==null?1:0))/quiz.qs.length))}</div></div><h2>${fmt(q.q)}</h2>
 ${q.o.map((o,i)=>`<button class="opt ${p!==null?(o===q.a?"right":i===p?"wrong":""):""}" data-act="ans" data-i="${i}" ${p!==null?"disabled":""}>${fmt(o)}</button>`).join("")}
 ${p!==null?`<div class="fb ${q.o[p]===q.a?"ok":"no"}" role="status"><b>${q.o[p]===q.a?"إجابة صحيحة!":"ليست صحيحة. الجواب: "+fmt(q.a)}</b><p>${fmt(q.why)}</p></div><button class="btn" data-act="next">${quiz.i+1<quiz.qs.length?"السؤال التالي":"عرض النتيجة"}</button>`:""}`}
function finishQuiz(){quiz.end=true;if(quiz.extra)return;const a=me(),n=quiz.qs.length,old=a.quiz[quiz.id]||{best:0,total:n};
 let gain=Math.max(0,quiz.score-old.best)*10;if(quiz.score===n&&old.best<n)gain+=20;
 a.quiz[quiz.id]={best:Math.max(old.best,quiz.score),total:n};
 if(quiz.score*2>=n&&!a.done[quiz.id]){a.done[quiz.id]=true;gain+=20}
 quiz.gain=gain;award(gain);save()}

/* تمارين تولد محلياً */
const R=(a,b)=>a+(Math.random()*(b-a+1)|0);
const num=(q,v,why,d=[1,-1,2])=>[q,[v,...d.map(x=>v+x)].map(x=>`$${x}$`),why];
const GEN={
 equations:()=>{const x=R(2,9),a=R(2,6),b=R(1,9);return num(`حل: $${a}x + ${b} = ${a*x+b}$`,x,`$${a}x = ${a*x}$ إذن $x = ${x}$`)},
 rect:()=>{const a=R(4,12),b=R(2,9);return num(`مساحة مستطيل طوله $${a}$ وعرضه $${b}$`,a*b,`$${a}×${b}=${a*b}$`,[a,-b,2])},
 fractions:()=>{const d=R(7,12),a=R(1,3),b=R(1,3);return [`احسب $${a}/${d} + ${b}/${d}$`,[`$${a+b}/${d}$`,`$${a+b}/${2*d}$`,`$${a+b+1}/${d}$`,`$${a*b+d}/${d}$`],"نجمع البسطين ونحتفظ بالمقام."]},
 pythagore:()=>{const k=R(1,6);return num(`ضلعا الزاوية القائمة $${3*k}$ و $${4*k}$. ما طول الوتر؟`,5*k,`$${9*k*k}+${16*k*k}=${25*k*k}$ وجذرها $${5*k}$`)},
 derivative:()=>{const a=R(2,6),x=R(1,4);return num(`$f(x) = ${a}x²$. احسب $f'(${x})$`,2*a*x,`$f'(x) = ${2*a}x$`,[a,-a,2*a])},
 suites:()=>{const u=R(1,9),r=R(2,7),n=R(4,10);return num(`$u₀ = ${u}$ و $r = ${r}$. احسب $u_${n}$`,u+n*r,`$${u} + ${n}×${r} = ${u+n*r}$`,[r,-r,1])},
 newton:()=>{const m=R(2,9),a=R(2,6);return num(`كتلة $${m} kg$ وتسارع $${a} m/s²$. ما القوة بالنيوتن؟`,m*a,`$F = m·a = ${m*a}$`,[m,-a,1])}
};
async function extra(l){
 if(ai){toast("المعلم الذكي يحضّر التمارين…");
  try{const v=await ai.json(`أنت معلم. ولّد 3 أسئلة اختيار من متعدد جديدة بالعربية (مع إبقاء العبارات الأجنبية بلغتها) لدرس "${l.title}" لمستوى ${levelOf(l.level).name}. ملخص الدرس: ${l.s.join(" ")}
لا تستعمل LaTeX، وضع التعابير الرياضية بين علامتي $. أعد JSON فقط بالشكل: {"questions":[{"q":"...","correct":"...","wrong":["...","...","..."],"why":"..."}]}`);
   const qs=v.questions.filter(x=>x&&x.q&&x.correct&&Array.isArray(x.wrong)&&x.wrong.length).map(x=>[String(x.q),[String(x.correct),...x.wrong.map(String).filter(w=>w!==String(x.correct))],String(x.why||"")]);
   if(qs.length&&route[1]===l.id){startQuiz(l,qs,true);render();return}
  }catch(e){if(e&&e.code==="not_granted")ai=null}
 }
 if(route[1]!==l.id)return;
 startQuiz(l,GEN[l.id]?[GEN[l.id](),GEN[l.id](),GEN[l.id]()]:shuffle(l.q),true);
 if(!GEN[l.id])toast("مراجعة لأسئلة الدرس بترتيب جديد");render()}

/* ---------- لوحة التحكم والمتصدرون والإعدادات ---------- */
function dashboard(){const a=me(),done=LESSONS.filter(l=>a.done[l.id]);
 return `${crumbs(["لوحتي"])}<div class="card row"><span class="ava big">${AVATARS[a.avatar]||"🦊"}</span><div class="grow"><h1>${esc(a.name)}</h1><span class="muted">${levelOf(a.level).name}</span></div><button class="btn soft" data-act="auth">${S.current==="guest"?"إنشاء حساب / دخول":"تبديل الحساب"}</button></div>
 <div class="grid four"><div class="card stat"><span class="muted">النقاط</span><b>${a.points}</b></div><div class="card stat"><span class="muted">مستواك</span><b>${rankLevel(a.points)}</b><span class="small muted">${title(a.points)}</span></div><div class="card stat"><span class="muted">الدروس المنجزة</span><b>${done.length}</b></div><div class="card stat"><span class="muted">التقدم الإجمالي</span><b>${pct(LESSONS)}%</b></div></div>
 <div class="card stack"><h3>إلى المستوى ${rankLevel(a.points)+1}</h3>${prog(a.points%100)}<span class="small muted">بقي ${100-a.points%100} نقطة</span></div>
 <section class="stack"><h2>الأوسمة</h2><div class="grid four">${badges().map(b=>`<div class="card badge ${b[2]?"got":""}"><span style="font-size:2rem">${b[0]}</span><b>${b[1]}</b><span class="small">${b[2]?"حصلت عليه":"لم يُفتح بعد"}</span></div>`).join("")}</div></section>
 <section class="stack"><h2>الدروس المنجزة</h2>${done.length?done.map(lessonRow).join(""):`<div class="card muted">لم تنجز أي درس بعد. <a class="chip" href="#home">ابدأ أول درس</a></div>`}</section>`}
let lbFilter="all";
function leaderboard(){const a=me();
 const list=[...DEMO,...others,{name:S.current==="guest"?"أنت (زائر)":a.name,avatar:a.avatar,level:a.level,points:a.points,me:true}].filter(x=>lbFilter==="all"||x.level===lbFilter).sort((x,y)=>y.points-x.points);
 return `${crumbs(["المتصدرون"])}<h1>لوحة المتصدرين</h1><div class="chips">${[["all","الكل"],...LEVELS.map(l=>[l.id,l.short])].map(f=>`<button class="btn ${lbFilter===f[0]?"":"line"}" data-act="lbf" data-f="${f[0]}" aria-pressed="${lbFilter===f[0]}">${f[1]}</button>`).join("")}</div>
 <div class="card">${list.map((x,i)=>`<div class="lb ${x.me?"me":""}"><span class="rank">${["🥇","🥈","🥉"][i]||i+1}</span><span class="ava">${AVATARS[x.avatar]||"🦊"}</span><span class="grow"><b>${esc(x.name)}</b>${x.demo?` <span class="chip">تجريبي</span>`:""}${x.me?` <span class="chip sun">أنت</span>`:""}</span><b class="m">${x.points}</b></div>`).join("")}</div>`}
function prefs(){const a=me();
 return `${crumbs(["الإعدادات"])}<h1>الإعدادات</h1><div class="card stack reading">
 <div class="row"><span class="grow"><b>المظهر</b></span><button class="btn line" data-act="theme">${isDark()?"☀️ الوضع النهاري":"🌙 الوضع الليلي"}</button></div>
 <label class="field">مستواك الدراسي<select id="pref-level">${LEVELS.map(l=>`<option value="${l.id}" ${a.level===l.id?"selected":""}>${l.name}</option>`).join("")}</select></label>
 <label class="row"><input type="checkbox" id="pref-public" ${a.public?"checked":""}> <span class="grow">إظهار اسمي ونقاطي للآخرين في لوحة المتصدرين</span></label>
 <p class="small muted">${sync==="cloud"?"يُحفظ تقدمك في حسابك ويظهر على أجهزتك الأخرى.":sync==="error"?"تعذرت المزامنة، تقدمك محفوظ على هذا الجهاز فقط.":"تقدمك محفوظ على هذا الجهاز."}</p>
 <div class="row"><button class="btn line" data-act="reset">تصفير تقدمي</button>${S.current!=="guest"?`<button class="btn line" data-act="logout">تسجيل الخروج</button>`:""}</div></div>`}

function render(){
 const [p,a,b]=route;
 $("#view").innerHTML=p==="level"?levelPage(a):p==="subject"?subjectPage(a,b):p==="lesson"?lessonPage(route.slice(1).join("-")):p==="dashboard"?dashboard():p==="leaderboard"?leaderboard():p==="prefs"?prefs():home();
 $("#me").textContent=AVATARS[me().avatar]||"🦊";
 $("#theme").textContent=isDark()?"☀️":"🌙";
 document.querySelectorAll("nav a").forEach(n=>n.classList.toggle("on",n.getAttribute("href")==="#"+p||(n.getAttribute("href")==="#home"&&["level","subject","lesson"].includes(p))));
}
function nav(){const h=location.hash.slice(1)||"home";route=h.split("-");if(route[0]==="lesson")route=["lesson",h.slice(7)];
 tab="explain";quiz=null;
 if(route[0]==="lesson"&&lesson(route[1])&&me().last!==route[1]){me().last=route[1];save()}
 render();window.scrollTo(0,0)}
function go(h){if(location.hash==="#"+h)nav();else location.hash=h}

/* ---------- المظهر ---------- */
const isDark=()=>{const t=document.documentElement.dataset.theme;return t?t==="dark":matchMedia("(prefers-color-scheme: dark)").matches};
function toggleTheme(){S.theme=isDark()?"light":"dark";document.documentElement.dataset.theme=S.theme;save();render()}

/* ---------- الحسابات ---------- */
let avatarPick=0;
const modalOpen=()=>!!$("#modal").firstChild;
function closeModal(){$("#modal").innerHTML=""}
function auth(mode){const accounts=Object.entries(S.accounts).filter(([k,a])=>k!=="guest"&&!a.piUid);avatarPick=me().avatar;
 $("#modal").innerHTML=`<div class="scrim"><div class="card modal stack" role="dialog" aria-modal="true" aria-label="الحساب">
 <div class="row"><h2 class="grow">${mode==="login"?"تسجيل الدخول":"إنشاء حساب تلميذ"}</h2><button class="ib" data-act="close" aria-label="إغلاق">✕</button></div>
 <div class="chips"><button class="btn ${mode!=="login"?"":"line"}" data-act="auth">حساب جديد</button><button class="btn ${mode==="login"?"":"line"}" data-act="login">دخول</button></div>
 ${mode==="login"?(accounts.length?accounts.map(([k,a])=>`<button class="opt row" data-act="use" data-k="${esc(k)}"><span class="ava">${AVATARS[a.avatar]||"🦊"}</span><span class="grow">${esc(a.name)}<br><span class="small muted">${levelOf(a.level).short} · ${a.points} نقطة</span></span></button>`).join(""):`<p class="muted">لا توجد حسابات محفوظة بعد. أنشئ حساباً جديداً.</p>`)
 :`<form id="signup" class="stack"><label class="field">الاسم<input id="su-name" maxlength="24" autocomplete="off" placeholder="مثلاً: مريم"></label><label class="field">المستوى الدراسي<select id="su-level">${LEVELS.map(l=>`<option value="${l.id}">${l.name}</option>`).join("")}</select></label><div class="field">الصورة الرمزية<div class="pick">${AVATARS.map((v,i)=>`<button type="button" data-act="ava" data-i="${i}" aria-pressed="${i===avatarPick}">${v}</button>`).join("")}</div></div><p class="small muted">استعمل اسمك الأول أو لقباً فقط، فقد يظهر في لوحة المتصدرين (يمكنك إخفاؤه من الإعدادات).</p><p id="su-err" class="small" style="color:var(--bad)" hidden>اكتب اسمك أولاً.</p><button class="btn" type="submit">إنشاء الحساب</button></form>`}
 ${window.PI_ENABLED&&window.Pi?`<button class="btn sun" data-act="pi">الدخول عبر Pi Network</button><p class="small muted">يعمل داخل Pi Browser. يربط الحساب الحالي بهوية Pi.</p><p id="pi-err" class="small" role="alert" style="color:var(--bad)" hidden></p>`:""}
 </div></div>`}

/* ---------- الربط مع Pi Network ---------- */
let piReady=false;
const piTimeout=(p,ms)=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(new Error("timeout")),ms))]);
async function piLogin(btn){btn.disabled=true;$("#pi-err").hidden=true;
 try{if(!piReady){await Pi.init({version:"2.0",sandbox:!!window.PI_SANDBOX});piReady=true}
  /* لا نطلب إلا اسم المستخدم: لا مدفوعات ولا محفظة */
  const auth=await piTimeout(Pi.authenticate(["username"],()=>{}),60000);
  const res=await piTimeout(fetch("/api/pi-auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accessToken:auth.accessToken})}),20000);
  if(!res.ok)throw new Error("verify");
  linkPi(await res.json());closeModal();render();toast("تم الدخول عبر Pi")
 }catch(e){const err=$("#pi-err");if(err){err.textContent=e.message==="verify"?"تعذر على الخادم التحقق من حسابك. حاول مجدداً.":"تعذر الاتصال بـ Pi. افتح التطبيق داخل Pi Browser ثم أعد المحاولة.";err.hidden=false;btn.disabled=false}}}
/* المعرّف المعتمد هو uid الذي أكده الخادم */
function linkPi(u){const found=Object.keys(S.accounts).find(k=>S.accounts[k].piUid===u.uid);
 if(found)S.current=found;
 else if(S.current!=="guest"&&!me().piUid)me().piUid=u.uid;
 else{const id="pi"+Date.now().toString(36),a=fresh(String(u.username).slice(0,24),me().level,me().avatar);a.piUid=u.uid;
  if(S.current==="guest"){const g=S.accounts.guest;Object.assign(a,{points:g.points,done:g.done,quiz:g.quiz,last:g.last});S.accounts.guest={...fresh("زائر","middle",0),resetAt:Date.now()}}
  S.accounts[id]=a;S.current=id}
 chat=[];save()}

/* ---------- المعلم الذكي ---------- */
let ai=null,chat=[],busy=false,aborter=null;
async function initAI(){if(!window.claude)return;try{ai=await claude.use("sample")}catch(e){}if(ai&&!$("#tutor").hidden)drawChat()}
const curLesson=()=>route[0]==="lesson"?lesson(route[1]):null;
function openTutor(){$("#tutor").hidden=false;$("#fab").hidden=true;drawChat();$("#q").focus()}
function drawChat(){const l=curLesson();
 $("#ctx").textContent=(l?"الدرس الحالي: "+l.title:"اسأل عن أي درس")+(ai?"":" · وضع محلي مبسط");
 const log=$("#log");log.innerHTML="";
 const add=(t,c)=>{const d=document.createElement("div");d.className="msg "+c;d.dir="auto";d.textContent=t;log.appendChild(d)};
 add("مرحباً! أنا معلمك الذكي. اسألني عن درس، أو اطلب تبسيط فقرة أو تمارين إضافية.","");
 chat.forEach(m=>add(m.text,m.me?"me":""));log.scrollTop=log.scrollHeight}
function local(q){const norm_=norm(q);let l=curLesson()||LESSONS.find(x=>norm_.includes(norm(x.title)))||LESSONS.find(x=>norm(x.title).split(" ").some(w=>w.length>3&&norm_.includes(w)));
 if(!l)return "في الوضع المحلي أستطيع المساعدة في دروس المنصة فقط. افتح درساً أو اكتب اسمه، مثلاً: الكسور أو فيثاغورس.";
 if(/تمرين|تمارين|سؤال|اسئله/.test(norm_)){const qs=GEN[l.id]?[GEN[l.id](),GEN[l.id](),GEN[l.id]()]:shuffle(l.q);
  return "تمارين في «"+l.title+"»:\n"+qs.map((x,i)=>(i+1)+") "+plain(x[0])).join("\n")+"\n\nالأجوبة:\n"+qs.map((x,i)=>(i+1)+") "+plain(x[1][0])).join("\n")}
 if(/مثال/.test(norm_)){const e=l.b.find(b=>b[0]==="ex"||b[0]==="l");if(e)return "مثال من درس «"+l.title+"»:\n"+(e[0]==="l"?e[1][0]+" = "+e[1][1]:plain(e[1]))}
 return "أهم ما في «"+l.title+"»:\n"+l.s.map(x=>"• "+plain(x)).join("\n")}
async function ask(q){q=q.trim();if(!q||busy)return;const l=curLesson();
 chat.push({me:true,text:q});
 if(!ai){chat.push({text:local(q)});drawChat();return}
 const reply={text:"أفكر…"};const hist=chat.slice(-9);chat.push(reply);busy=true;drawChat();
 const sys=`أنت "المعلم الذكي" في منصة AmkssaLearn لتلاميذ الابتدائي والإعدادي والثانوي. أجب بالعربية الفصحى المبسطة (مع أمثلة بلغة الدرس إن كان درس لغة)، باختصار وتشجيع ومناسبة لعمر التلميذ. ساعد في الدراسة فقط. لا تستعمل LaTeX ولا Markdown. إذا طلب تمارين فاعرضها ثم ضع الأجوبة في الأسفل.
مستوى التلميذ: ${levelOf(l?l.level:me().level).name}.${l?`\nالدرس المفتوح: ${l.title}\nنص الدرس: ${plain(l.b.map(b=>b[0]==="l"?b[1][0]+" = "+b[1][1]:b[1]).join("\n"))}`:""}`;
 const msgs=hist.map(m=>({role:m.me?"user":"assistant",content:m.text}));
 while(msgs[0].role!=="user")msgs.shift();
 msgs[0]={role:"user",content:sys+"\n\n---\nسؤال التلميذ: "+msgs[0].content};
 aborter=new AbortController();
 const show=()=>{const e=$("#log").lastChild;if(e){e.textContent=reply.text;$("#log").scrollTop=1e9}};
 try{const r=await ai(msgs,{signal:aborter.signal,cache:false,onText:({text})=>{reply.text=text;show()}});reply.text=r.text+(r.truncated?"…":"")}
 catch(e){if(e&&e.code==="not_granted"){ai=null;reply.text=local(q)}
  else reply.text=e&&e.code==="rate_limited"?"وصلت إلى حد الأسئلة مؤقتاً. حاول بعد قليل.":"تعذر الاتصال بالمعلم الذكي. أعد إرسال سؤالك."}
 busy=false;drawChat()}

/* ---------- البحث ---------- */
function norm(s){return s.toLowerCase().normalize("NFD").replace(/[̀-ًͯ-ٰٟ]/g,"").replace(/ى/g,"ي").replace(/ة/g,"ه").replace(/\$/g,"")}
function search(v){const box=$("#results"),q=norm(v.trim());if(!q){box.hidden=true;return}
 const subs=[];LEVELS.forEach(lv=>Object.keys(SUBJECTS).forEach(s=>{if(LESSONS.some(l=>l.level===lv.id&&l.subj===s)&&norm(SUBJECTS[s][0]+" "+lv.short).includes(q))subs.push(`<a href="#subject-${lv.id}-${s}">${SUBJECTS[s][0]}<small>مادة · ${lv.short}</small></a>`)}));
 const ls=LESSONS.filter(l=>norm([l.title,SUBJECTS[l.subj][0],levelOf(l.level).short,...l.s].join(" ")).includes(q)).map(l=>`<a href="#lesson-${l.id}">${esc(l.title)}<small>${SUBJECTS[l.subj][0]} · ${levelOf(l.level).short}</small></a>`);
 box.innerHTML=[...subs,...ls].slice(0,8).join("")||`<p class="muted" style="padding:8px 12px">لا توجد نتائج. جرب: الكسور، فيثاغورس، français</p>`;box.hidden=false}

/* ---------- الأحداث ---------- */
document.addEventListener("click",e=>{
 if(!e.target.closest(".search"))$("#results").hidden=true;
 const link=e.target.closest('a[href^="#"]');
 if(link){e.preventDefault();$("#results").hidden=true;$("#search").value="";go(link.getAttribute("href").slice(1));return}
 const el=e.target.closest("[data-act]");if(!el)return;
 const act=el.dataset.act,i=+el.dataset.i,l=curLesson();
 if(act==="tab"){tab=el.dataset.t;if(quiz&&quiz.end)quiz=null;render()}
 else if(act==="goquiz"){tab="quiz";render();window.scrollTo(0,0)}
 else if(act==="done"){if(l&&!me().done[l.id]){me().done[l.id]=true;award(20);save();render()}}
 else if(act==="start"){startQuiz(l,l.q,false);render()}
 else if(act==="extra"){el.disabled=true;extra(l)}
 else if(act==="ans"){if(quiz.pick===null){quiz.pick=i;if(quiz.qs[quiz.i].o[i]===quiz.qs[quiz.i].a)quiz.score++;render()}}
 else if(act==="next"){if(quiz.i+1<quiz.qs.length){quiz.i++;quiz.pick=null}else finishQuiz();render()}
 else if(act==="simplify"){openTutor();ask("بسّط لي هذه الفقرة بكلمات أسهل مع مثال: "+plain(l.b[i][1]))}
 else if(act==="say"){const [text,,lang]=l.b[i][1];speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang=lang;u.rate=.85;speechSynthesis.speak(u)}
 else if(act==="tutor")openTutor();
 else if(act==="shut"){if(aborter)aborter.abort();$("#tutor").hidden=true;$("#fab").hidden=false}
 else if(act==="chip")ask(el.textContent);
 else if(act==="theme")toggleTheme();
 else if(act==="auth")auth("signup");
 else if(act==="login")auth("login");
 else if(act==="close")closeModal();
 else if(act==="pi")piLogin(el);
 else if(act==="ava"){avatarPick=i;document.querySelectorAll(".pick button").forEach((b,j)=>b.setAttribute("aria-pressed",j===i))}
 else if(act==="use"){S.current=el.dataset.k;chat=[];save();closeModal();render()}
 else if(act==="logout"){S.current="guest";chat=[];save();go("home")}
 else if(act==="lbf"){lbFilter=el.dataset.f;render()}
 else if(act==="reset"){if(el.dataset.sure){const a=me();Object.assign(a,{points:0,done:{},quiz:{},last:null,resetAt:Date.now()});save();render();toast("تم تصفير التقدم")}else{el.dataset.sure=1;el.textContent="اضغط مرة أخرى للتأكيد"}}
});
document.addEventListener("submit",e=>{e.preventDefault();
 if(e.target.id==="signup"){const name=$("#su-name").value.trim();if(!name){$("#su-err").hidden=false;return}
  const id="s"+Date.now().toString(36),a=fresh(name,$("#su-level").value,avatarPick);
  /* نقل تقدم الزائر إلى أول حساب */
  if(S.current==="guest"){const g=S.accounts.guest;Object.assign(a,{points:g.points,done:g.done,quiz:g.quiz,last:g.last});S.accounts.guest={...fresh("زائر","middle",0),resetAt:Date.now()}}
  S.accounts[id]=a;S.current=id;chat=[];save();closeModal();render();toast("مرحباً "+name+"!")}
 if(e.target.id==="askf"){const i=$("#q");if(!busy){ask(i.value);i.value=""}}
});
document.addEventListener("change",e=>{
 if(e.target.id==="pref-level"){me().level=e.target.value;save();toast("تم تغيير المستوى")}
 if(e.target.id==="pref-public"){me().public=e.target.checked;save()}});
$("#search").addEventListener("input",e=>search(e.target.value));
$("#search").addEventListener("keydown",e=>{if(e.key==="Enter"){const a=$("#results a");if(a)a.click()}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeModal();$("#results").hidden=true;$("#tutor").hidden=true;$("#fab").hidden=false}});
window.addEventListener("hashchange",nav);
if(S.theme)document.documentElement.dataset.theme=S.theme;
new MutationObserver(()=>{$("#theme").textContent=isDark()?"☀️":"🌙"}).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
nav();initCloud();initAI();
