import {initializeApp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut as firebaseSignOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,getDoc,onSnapshot} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const PAGES={games:"Games",news:"News",updates:"Updates",admin:"Admin Panel"};
const KINDS={games:"Game",news:"News post",updates:"Update"};
const data={games:[],news:[],updates:[]}, loaded={};
let db=null,auth=null,user=null,isAdmin=false;
let page="games",filter="All",sort="category",query="",openCats=new Set();
let tab="games",editing=null,draft={},draftFile=null,confirmId=null,notice="";

const $=id=>document.getElementById(id);
function el(tag,props={},...kids){
  const n=document.createElement(tag);
  for(const [k,v] of Object.entries(props)){
    if(k.startsWith("on")) n.addEventListener(k.slice(2),v);
    else if(k in n && k!=="list") n[k]=v; else n.setAttribute(k,v);
  }
  n.append(...kids.filter(x=>x!==null&&x!==undefined&&x!==false));
  return n;
}
const str=v=>typeof v==="string"?v:"";
const safeLink=u=>{try{const x=new URL(u);return x.protocol==="https:"?x.href:""}catch{return""}};
const newest=(a,b)=>(b.created_at||0)-(a.created_at||0);
const catOf=x=>str(x.category).trim()||"Other";
const categories=list=>[...new Set(list.map(catOf))].sort((a,b)=>a.localeCompare(b));
const date=t=>t?new Date(t).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}):"";

function banner(item){
  const title=str(item.title);
  let h=0;for(const c of title)h=(h*31+c.charCodeAt(0))%360;
  const fallback=()=>el("div",{className:"banner",style:`background:linear-gradient(135deg,hsl(${h} 70% 42%),hsl(${(h+70)%360} 70% 30%))`},title);
  if(!str(item.banner).startsWith("data:image/")) return fallback();
  const img=el("img",{className:"banner",src:item.banner,alt:title+" banner",loading:"lazy"});
  img.onerror=()=>img.replaceWith(fallback());
  return img;
}
const empty=text=>el("div",{className:"empty"},text);
function post(item,tag){
  return el("article",{className:"card"},banner(item),el("div",{className:"body"},
    el("span",{className:"tag"},[tag,date(item.created_at)].filter(Boolean).join(" · ")),
    el("h3",{},str(item.title)),el("p",{},str(item.body))));
}

/* ---------- Pages ---------- */
function gameCard(g){
  const url=safeLink(str(g.link));
  return el("article",{className:"card"},banner(g),el("div",{className:"body"},
    el("span",{className:"tag"},catOf(g)),el("h3",{},str(g.title)),el("p",{},str(g.description)),
    url?el("a",{className:"btn primary",href:url,target:"_blank",rel:"noopener noreferrer"},"▶ Play"):el("p",{},"Link unavailable")));
}
function gameResults(){
  const box=$("results");if(!box)return;
  const q=query.toLowerCase();
  const list=data.games.filter(g=>(filter==="All"||catOf(g)===filter)&&(str(g.title)+" "+str(g.description)).toLowerCase().includes(q));
  const az=(a,b)=>str(a.title).localeCompare(str(b.title));
  if(!list.length){box.replaceChildren(empty(!loaded.games?"Loading games…":data.games.length?"No games match your search.":"No games yet. Add the first one in the Admin Panel."));return}
  if(sort==="category") box.replaceChildren(...categories(list).map(c=>el("section",{},el("h2",{},c),
    el("div",{className:"grid"},...list.filter(g=>catOf(g)===c).sort(az).map(gameCard)))));
  else box.replaceChildren(el("section",{},el("div",{className:"grid"},...list.sort(sort==="az"?az:newest).map(gameCard))));
}
function chips(){
  const box=$("chips");if(!box)return;
  const cats=["All",...categories(data.games)];
  if(!cats.includes(filter))filter="All";
  box.replaceChildren(...cats.map(c=>el("button",{ariaPressed:String(c===filter),onclick:()=>{filter=c;chips();gameResults()}},c)));
}
function gamesPage(v){
  const s=el("select",{ariaLabel:"Sort games",onchange:e=>{sort=e.target.value;gameResults()}},
    el("option",{value:"category"},"By category"),el("option",{value:"az"},"A to Z"),el("option",{value:"new"},"Newest first"));
  s.value=sort;
  v.append(el("div",{className:"toolbar"},el("div",{className:"row"},
    el("input",{type:"search",placeholder:"Search games",ariaLabel:"Search games",value:query,oninput:e=>{query=e.target.value;gameResults()}}),s),
    el("div",{className:"row",id:"chips"})),el("div",{id:"results"}));
  chips();gameResults();
}
function newsPage(v){
  v.append(el("h2",{},"News"));
  if(!data.news.length){v.append(empty(loaded.news?"No news yet.":"Loading news…"));return}
  v.append(el("div",{className:"feed"},...[...data.news].sort(newest).map(n=>post(n,""))));
}
function updatesPage(v){
  v.append(el("h2",{},"Game updates"));
  const cats=categories([...data.games,...data.updates]);
  if(!cats.length){v.append(empty(loaded.updates&&loaded.games?"No updates yet.":"Loading updates…"));return}
  for(const c of cats){
    const list=data.updates.filter(u=>catOf(u)===c).sort(newest), open=openCats.has(c);
    v.append(el("section",{className:"cat"},el("div",{className:"row"},
      el("div",{},el("h2",{},c),el("span",{className:"tag"},list.length+(list.length===1?" update":" updates"))),
      el("button",{ariaExpanded:String(open),ariaPressed:String(open),onclick:()=>{open?openCats.delete(c):openCats.add(c);render()}},open?"Hide updates":"Show updates")),
      open?el("div",{className:"feed"},...(list.length?list.map(u=>post(u,str(u.game))):[empty("No updates in this category yet.")])):null));
  }
}

/* ---------- Admin ---------- */
/* Pictures are shrunk and saved inside the database, so no paid Storage plan is needed. */
async function toPicture(file){
  const bmp=await createImageBitmap(file);
  for(const width of [960,720,480]){
    const k=Math.min(1,width/bmp.width);
    const c=el("canvas",{width:Math.round(bmp.width*k),height:Math.round(bmp.height*k)});
    c.getContext("2d").drawImage(bmp,0,0,c.width,c.height);
    let url=c.toDataURL("image/webp",.8);
    if(!url.startsWith("data:image/webp"))url=c.toDataURL("image/jpeg",.8);
    if(url.length<700000)return url;
  }
  throw new Error("too big");
}
function resetForm(){editing=null;draft={};draftFile=null;confirmId=null}

function editor(){
  const kind=tab, old=editing&&data[kind].find(x=>x.id===editing);
  const field=(name,label,props={},tag="input")=>{
    const i=el(tag,{...props,oninput:e=>draft[name]=e.target.value});
    i.value=draft[name]??str(old?.[name]);
    return el("label",{},label,i);
  };
  const file=el("input",{type:"file",accept:"image/png,image/jpeg,image/webp,image/gif",onchange:e=>{draftFile=e.target.files[0]||null}});
  const msg=el("p",{className:"msg",role:"alert"});
  const save=el("button",{className:"primary",type:"submit"},editing?"Save changes":"Publish");
  const fields=[field("title",kind==="games"?"Game name":"Title",{required:true,maxLength:100})];
  if(kind!=="news")fields.push(field("category","Category",{required:true,maxLength:40,list:"cats",placeholder:"Racing, Puzzle, Action…"}),
    el("datalist",{id:"cats"},...categories([...data.games,...data.updates]).map(c=>el("option",{value:c}))));
  if(kind==="games")fields.push(field("description","Description",{required:true,maxLength:600,rows:3},"textarea"),
    field("link","Game link (starts with https://)",{type:"url",required:true}));
  else{
    if(kind==="updates")fields.push(field("game","Game name (optional)",{maxLength:100}));
    fields.push(field("body",kind==="news"?"News text":"What changed",{required:true,maxLength:5000,rows:6},"textarea"));
  }
  return el("form",{className:"panel",onsubmit:async e=>{
    e.preventDefault();
    const rec={};
    const names=kind==="games"?["title","category","description","link"]:kind==="news"?["title","body"]:["title","category","game","body"];
    for(const n of names)rec[n]=(draft[n]??str(old?.[n])).trim();
    const missing=names.some(n=>n!=="game"&&!rec[n]);
    if(missing){msg.textContent="Fill in every field first.";return}
    if(kind==="games"&&!safeLink(rec.link)){msg.textContent="The game link must start with https://";return}
    if(rec.category){const same=categories([...data.games,...data.updates]).find(c=>c.toLowerCase()===rec.category.toLowerCase());if(same)rec.category=same}
    save.disabled=true;msg.textContent="Saving…";
    try{
      rec.banner=str(old?.banner);
      if(draftFile)rec.banner=await toPicture(draftFile);
      if(editing)await updateDoc(doc(db,kind,editing),rec);
      else await addDoc(collection(db,kind),{...rec,created_at:Date.now()});
      notice=KINDS[kind]+(editing?" saved.":" published.");resetForm();render();
    }catch(err){
      msg.textContent="Couldn't save. Check your connection, your admin sign-in, or try another picture.";
      save.disabled=false;
    }
  }},el("h2",{},(editing?"Edit ":"New ")+KINDS[kind].toLowerCase()),...fields,
    el("label",{},old?.banner?"Replace banner picture":"Banner picture",file),
    draftFile?el("p",{className:"tag"},"Selected: "+draftFile.name):null,
    el("div",{className:"row"},save,editing?el("button",{type:"button",onclick:()=>{resetForm();render()}},"Cancel edit"):null),msg);
}
function adminList(){
  const box=$("list");if(!box)return;
  const kind=tab, list=[...data[kind]].sort(newest);
  box.replaceChildren(el("h2",{},"Published"),...(list.length?list.map(x=>el("div",{className:"item"},
    el("span",{},str(x.title)),
    el("button",{onclick:()=>{resetForm();editing=x.id;notice="";render();scrollTo(0,0)}},"Edit"),
    el("button",{className:"danger",onclick:async()=>{
      if(confirmId!==x.id){confirmId=x.id;adminList();return}
      try{await deleteDoc(doc(db,kind,x.id));if(editing===x.id)resetForm();render()}
      catch{notice="Couldn't delete it. Try again.";render()}
    }},confirmId===x.id?"Confirm delete":"Delete"))):[empty("Nothing published here yet.")]));
}
function loginForm(){
  const msg=el("p",{className:"msg",role:"status"});
  return el("div",{className:"panel"},el("h2",{},"Admin Panel"),el("p",{},"Sign in with the admin email."),
    el("button",{className:"primary",onclick:async()=>{
      try{await signInWithPopup(auth,new GoogleAuthProvider())}
      catch(err){msg.textContent="Sign-in didn't finish ("+err.code+")."}
    }},"Sign in with Google"),msg);
}
const signOut=()=>el("button",{onclick:async()=>{resetForm();notice="";await firebaseSignOut(auth)}},"Sign out");
function adminPage(v){
  if(!db){v.append(empty("Connect the database first (see README)."));return}
  if(!user){v.append(loginForm());return}
  if(!isAdmin){v.append(el("div",{className:"empty"},el("p",{},user.email+" doesn't have admin access."),signOut()));return}
  const tabs=el("div",{className:"row"},...Object.entries({games:"Games",news:"News",updates:"Updates"}).map(([k,t])=>
    el("button",{ariaPressed:String(k===tab),onclick:()=>{tab=k;resetForm();notice="";render()}},t)),signOut());
  v.append(el("section",{},tabs,el("p",{role:"status"},notice)),editor(),el("section",{className:"panel",id:"list"}));
  adminList();
}

/* ---------- Routing and data ---------- */
function render(){
  $("nav").replaceChildren(...Object.entries(PAGES).map(([k,t])=>el("button",{ariaPressed:String(k===page),onclick:()=>go(k)},t)));
  const v=$("view");v.replaceChildren();
  ({games:gamesPage,news:newsPage,updates:updatesPage,admin:adminPage})[page](v);
}
function go(p){page=p;confirmId=null;if(location.hash!=="#"+p)try{location.hash=p}catch{}render()}
function fromHash(){const h=location.hash.slice(1);if(PAGES[h]&&h!==page){page=h;render()}}
addEventListener("hashchange",fromHash);
function changed(kind){
  if(page==="games"&&kind==="games"){chips();gameResults()}
  else if(page==="news"&&kind==="news"||page==="updates"&&kind!=="news")render();
  else if(page==="admin"&&isAdmin&&kind===tab)adminList(); // never rebuild a form being typed in
}
function start(){
  if(PAGES[location.hash.slice(1)])page=location.hash.slice(1);
  const config=window.CONFIG;
  if(!config||config.projectId.includes("YOUR-")){
    $("status").textContent="Database not connected yet. Fill in config.js (see README).";
    Object.assign(loaded,{games:true,news:true,updates:true});render();return;
  }
  const app=initializeApp(config);
  auth=getAuth(app);db=getFirestore(app);
  render();
  onAuthStateChanged(auth,async next=>{
    user=next;isAdmin=false;
    if(user){
      // Only the admin is allowed to read this document (see firestore.rules).
      try{await getDoc(doc(db,"private","adminCheck"));isAdmin=true}catch{}
    }
    if(page==="admin")render();
  });
  for(const kind of Object.keys(data)){
    onSnapshot(collection(db,kind),snap=>{
      data[kind]=snap.docs.map(d=>({...d.data(),id:d.id}));loaded[kind]=true;
      if(Object.keys(loaded).length===3)$("status").textContent="";
      changed(kind);
    },()=>{$("status").textContent="Couldn't load "+kind+". Check your setup and rules."});
  }
}
start();