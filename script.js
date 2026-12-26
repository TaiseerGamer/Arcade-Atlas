import {initializeApp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut as firebaseSignOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {getFirestore,collection,doc,addDoc,updateDoc,deleteDoc,getDoc,setDoc,increment,onSnapshot} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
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
/* ---------- Saved on this device ---------- */
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem("atlas-"+k))??d}catch{return d}};
const write=(k,v)=>{try{localStorage.setItem("atlas-"+k,JSON.stringify(v))}catch{}};
let favs=read("favs",[]),recent=read("recent",[]),votes=read("votes",{});
let stats={},gameId="",gameTab="about",voting=false;

/* ---------- Plays and ratings ---------- */
const num=(id,k)=>Math.max(0,Number(stats[id]?.[k])||0);
const rating=id=>{const up=num(id,"likes"),all=up+num(id,"dislikes");return all?Math.round(up/all*100):null};
const statText={
  plays:id=>"▶ "+num(id,"plays").toLocaleString(),
  rating:id=>rating(id)===null?"👍 New":"👍 "+rating(id)+"%",
  likes:id=>"👍 "+num(id,"likes"),
  dislikes:id=>"👎 "+num(id,"dislikes")
};
const stat=(kind,id,tag="span")=>el(tag,{"data-stat":kind,"data-id":id},statText[kind](id));
function patchStats(){
  document.querySelectorAll("[data-stat]").forEach(n=>n.textContent=statText[n.getAttribute("data-stat")](n.getAttribute("data-id")));
}
async function bump(id,changes){
  if(!db)return false;
  const update={};for(const [k,v] of Object.entries(changes))update[k]=increment(v);
  try{await setDoc(doc(db,"stats",id),update,{merge:true});return true}catch{return false}
}

/* ---------- Games list ---------- */
function gameCard(g,i=0){
  return el("a",{className:"card game",href:"#game-"+g.id,style:`--i:${Math.min(i,12)}`},
    el("div",{className:"shot"},banner(g),Date.now()-g.created_at<6048e5?el("span",{className:"badge"},"NEW"):null),
    el("div",{className:"body"},el("h3",{},str(g.title)),el("span",{className:"tag"},catOf(g)),
      el("div",{className:"meta"},stat("rating",g.id),stat("plays",g.id))));
}
const shelf=(title,list)=>el("section",{},el("h2",{},title),el("div",{className:"grid"},...list.map(gameCard)));
function hero(){
  const g=[...data.games].sort((a,b)=>num(b.id,"plays")-num(a.id,"plays")||newest(a,b))[0];
  return el("a",{className:"hero",href:"#game-"+g.id},banner(g),
    el("div",{className:"hero-text"},el("span",{className:"badge"},"FEATURED"),el("h2",{},str(g.title)),el("span",{className:"btn primary"},"View game")));
}
function gameResults(){
  const box=$("results");if(!box)return;
  const q=query.toLowerCase();
  const list=data.games.filter(g=>(filter==="All"||(filter==="★ Favorites"?favs.includes(g.id):catOf(g)===filter))&&(str(g.title)+" "+str(g.description)).toLowerCase().includes(q));
  const az=(a,b)=>str(a.title).localeCompare(str(b.title));
  if(!list.length){box.replaceChildren(empty(!loaded.games?"Loading games…":!data.games.length?"No games yet. Add the first one in the Admin Panel.":filter==="★ Favorites"&&!q?"No favorites yet. Open a game and press the star.":"No games match your search."));return}
  const parts=[];
  if(filter==="All"&&!q){
    parts.push(hero());
    const last=recent.map(id=>data.games.find(g=>g.id===id)).filter(Boolean).slice(0,4);
    if(last.length)parts.push(shelf("Continue playing",last));
  }
  const by={az,new:newest,plays:(a,b)=>num(b.id,"plays")-num(a.id,"plays"),rating:(a,b)=>(rating(b.id)??-1)-(rating(a.id)??-1)};
  if(sort==="category")parts.push(...categories(list).map(c=>shelf(c,list.filter(g=>catOf(g)===c).sort(az))));
  else parts.push(shelf("Games",[...list].sort(by[sort])));
  box.replaceChildren(...parts);
}
function chips(){
  const box=$("chips");if(!box)return;
  const cats=["All","★ Favorites",...categories(data.games)];
  if(!cats.includes(filter))filter="All";
  box.replaceChildren(...cats.map(c=>el("button",{ariaPressed:String(c===filter),onclick:()=>{filter=c;chips();gameResults()}},c)));
}
function gamesPage(v){
  const s=el("select",{ariaLabel:"Sort games",onchange:e=>{sort=e.target.value;gameResults()}},
    ...Object.entries({category:"By category",plays:"Most played",rating:"Top rated",new:"Newest first",az:"A to Z"}).map(([value,t])=>el("option",{value},t)));
  s.value=sort;
  v.append(el("div",{className:"toolbar"},el("div",{className:"row"},
    el("input",{type:"search",placeholder:"Search games",ariaLabel:"Search games",value:query,oninput:e=>{query=e.target.value;gameResults()}}),s,
    el("button",{onclick:()=>{if(data.games.length)location.hash="game-"+data.games[Math.floor(Math.random()*data.games.length)].id}},"🎲 Surprise me")),
    el("div",{className:"row",id:"chips"})),el("div",{id:"results"}));
  chips();gameResults();
}

/* ---------- Game page ---------- */
async function vote(id,choice){
  if(voting)return;voting=true;
  const before=votes[id],after=before===choice?undefined:choice;
  const changes={};
  if(before)changes[before]=-1;
  if(after)changes[after]=1;
  if(await bump(id,changes)){votes[id]=after;write("votes",votes);if(page==="game"&&gameId===id)render()}
  voting=false;
}
function played(id){
  recent=[id,...recent.filter(x=>x!==id)].slice(0,8);write("recent",recent);
  bump(id,{plays:1});
}
function gamePage(v){
  const back=el("a",{className:"btn",href:"#games"},"← All games");
  const g=data.games.find(x=>x.id===gameId);
  if(!g){v.append(back,empty(loaded.games?"This game isn't here anymore.":"Loading game…"));return}
  const url=safeLink(str(g.link)),fav=favs.includes(g.id);
  const news=data.updates.filter(u=>str(u.game).trim().toLowerCase()===str(g.title).trim().toLowerCase()).sort(newest);
  const voteButton=(choice,kind,label)=>el("button",{ariaPressed:String(votes[g.id]===choice),ariaLabel:label,onclick:()=>vote(g.id,choice)},stat(kind,g.id));
  const share=el("button",{onclick:async()=>{try{await navigator.clipboard.writeText(location.href);share.textContent="✓ Link copied"}catch{share.textContent="Copy the address bar"}}},"🔗 Share");
  const tabButton=(k,t)=>el("button",{ariaPressed:String(gameTab===k),onclick:()=>{gameTab=k;render()}},t);
  const info=(k,val)=>el("div",{},el("span",{},k),el("strong",{},val));
  const similar=data.games.filter(x=>x.id!==g.id&&catOf(x)===catOf(g)).slice(0,4);
  v.append(back,
    el("div",{className:"gamehead"},el("div",{className:"shot"},banner(g)),
      el("div",{className:"gameside"},el("h2",{},str(g.title)),el("span",{className:"tag"},catOf(g)),
        url?el("a",{className:"btn primary play",href:url,target:"_blank",rel:"noopener noreferrer",onclick:()=>played(g.id)},"▶ Play"):el("p",{},"Link unavailable"),
        el("div",{className:"row"},voteButton("likes","likes","Like"),voteButton("dislikes","dislikes","Dislike"),
          el("button",{ariaPressed:String(fav),onclick:()=>{favs=fav?favs.filter(x=>x!==g.id):[...favs,g.id];write("favs",favs);render()}},fav?"★ Favorited":"☆ Favorite"),share))),
    el("div",{className:"row tabs"},tabButton("about","About"),tabButton("updates","Updates ("+news.length+")")),
    gameTab==="about"?el("section",{className:"about"},el("p",{},str(g.description)),
      el("div",{className:"facts"},info("Plays",stat("plays",g.id)),info("Rating",stat("rating",g.id)),info("Added",date(g.created_at)),info("Category",catOf(g))))
    :el("section",{className:"feed"},...(news.length?news.map(u=>post(u,"")):[empty("No updates for this game yet.")])),
    ...(similar.length?[shelf("More like this",similar)]:[]));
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
    if(kind==="updates")fields.push(field("game","Game name (pick one to show it on the game page)",{maxLength:100,list:"names"}),el("datalist",{id:"names"},...data.games.map(g=>el("option",{value:g.title}))));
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
      try{await deleteDoc(doc(db,kind,x.id));if(kind==="games")deleteDoc(doc(db,"stats",x.id)).catch(()=>{});if(editing===x.id)resetForm();render()}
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
  $("nav").replaceChildren(...Object.entries(PAGES).map(([k,t])=>el("button",{ariaPressed:String(k===page||(k==="games"&&page==="game")),onclick:()=>go(k)},t)));
  const v=$("view");v.replaceChildren();
  ({games:gamesPage,game:gamePage,news:newsPage,updates:updatesPage,admin:adminPage})[page](v);
}
/* Animate only when the visitor moves to another page, not on live refreshes. */
let enterTimer;
function enter(){
  const v=$("view");v.classList.remove("enter");void v.offsetWidth;v.classList.add("enter");
  clearTimeout(enterTimer);enterTimer=setTimeout(()=>v.classList.remove("enter"),1200);
}
function route(){
  const h=location.hash.slice(1);
  if(h.startsWith("game-")){
    if(gameId!==h.slice(5))gameTab="about";
    page="game";gameId=h.slice(5);
  }else page=PAGES[h]?h:"games";
  confirmId=null;render();enter();scrollTo(0,0);
}
function go(p){if(location.hash==="#"+p)route();else location.hash=p}
addEventListener("hashchange",route);
function changed(kind){
  if(page==="games"&&kind==="games"){chips();gameResults()}
  else if(page==="game"&&(kind==="games"||kind==="updates"))render();
  else if(page==="news"&&kind==="news"||page==="updates"&&kind!=="news")render();
  else if(page==="admin"&&isAdmin&&kind===tab)adminList(); // never rebuild a form being typed in
}
function start(){
  const config=window.CONFIG;
  if(!config||config.projectId.includes("YOUR-")){
    $("status").textContent="Database not connected yet. Fill in config.js (see README).";
    Object.assign(loaded,{games:true,news:true,updates:true});route();return;
  }
  const app=initializeApp(config);
  auth=getAuth(app);db=getFirestore(app);
  route();
  onSnapshot(collection(db,"stats"),snap=>{stats=Object.fromEntries(snap.docs.map(d=>[d.id,d.data()]));patchStats()},()=>{});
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