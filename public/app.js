let me=null,register=false,posts=[];

function $(id){return document.getElementById(id);}

async function api(url,options){
  const response=await fetch(url,options);
  const data=await response.json().catch(function(){return {};});
  if(!response.ok) throw new Error(data.error||"エラー");
  return data;
}

function show(id){
  if(!me && id!=="auth") id="auth";
  ["home","authPage","create","admin"].forEach(function(x){$(x).classList.add("hidden");});
  $(id==="auth"?"authPage":id).classList.remove("hidden");
  if(id==="home") load();
  if(id==="admin") adminLoad();
}

function update(){
  var b=$("auth");
  b.textContent=me?"@"+me.username+" / ログアウト":"ログイン";
  $("adminNav").style.display=me&&me.role==="superadmin"?"inline-flex":"none";
}

async function loadMe(){
  try{var d=await api("/api/me");me=d.user;}catch(e){me=null;}
  update();
}

async function doAuth(){
  try{
    var d=await api(register?"/api/register":"/api/login",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:$("user").value,password:$("pass").value})
    });
    me=d.user;update();show("home");
  }catch(e){$("msg").textContent=e.message;}
}

function toggleAuth(){
  register=!register;
  $("authTitle").textContent=register?"新規登録":"ログイン";
  $("authSubmit").textContent=register?"登録してログイン":"ログイン";
  $("authToggle").textContent=register?"ログインに戻る":"新規登録はこちら";
  $("msg").textContent="";
}

async function load(){
  if(!me)return;
  try{var d=await api("/api/posts");posts=d.posts||[];render();}catch(e){console.error(e);}
}

function render(){
  var q=($("q").value||"").toLowerCase();
  var f=$("f").value;
  var icons={manga:"📖",game:"🎮",video:"🎬",image:"🖼️"};
  var filtered=posts.filter(function(p){
    return (!f||p.type===f)&&((p.title+" "+p.description+" "+p.author).toLowerCase().indexOf(q)>=0);
  });
  $("posts").innerHTML=filtered.length?filtered.map(function(p){
    var preview=p.fileUrl&&p.type==="image"?'<img class="postPreview" src="'+p.fileUrl+'" alt="">':'<div class="thumb">'+(icons[p.type]||"📁")+"</div>";
    var open=p.fileUrl?'<button type="button" class="openWork" data-open-id="'+esc(p.id)+'" data-open-type="'+esc(p.type)+'">作品を開く</button>':"";
    return '<article class="card postCard">'+preview+'<div class="tag">'+esc(p.type)+'</div><h3>'+esc(p.title)+'</h3><p>'+esc(p.description||"")+'</p><div class="meta">@'+esc(p.author)+'</div>'+open+"</article>";
  }).join(""):"<div class='card'>まだ作品がありません。</div>";
}

function esc(s){
  return String(s).replace(/[&<>"']/g,function(m){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m];
  });
}

function openWork(id,type){
  var modal=$("viewerModal"),title=$("viewerTitle"),body=$("viewerBody");
  var p=posts.find(function(x){return String(x.id)===String(id);});
  if(!p)return;
  title.textContent=p.title;
  var url="/api/posts/"+encodeURIComponent(id)+"/file";
  if(type==="image") body.innerHTML='<img class="viewerImage" src="'+url+'" alt="">';
  else if(type==="video") body.innerHTML='<video class="viewerVideo" controls playsinline preload="metadata"><source src="'+url+'"><p>この動画をブラウザで再生できません。MP4（H.264/AAC）で再アップロードしてください。</p></video>';
  else body.innerHTML='<iframe class="viewerFrame" src="'+url+'" allowfullscreen></iframe>';
  if(type==="video"){
    body.querySelector("video").addEventListener("error",function(){
      body.innerHTML='<div class="viewerError">動画を再生できません。<br><small>MP4（H.264/AAC）で再アップロードしてください。</small></div>';
    });
  }
  modal.classList.remove("hidden");
  document.body.classList.add("viewerOpen");
}
function closeWork(){
  $("viewerModal").classList.add("hidden");
  $("viewerBody").innerHTML="";
  document.body.classList.remove("viewerOpen");
}
function updateFileName(){
  var input=$("file"),name=$("fileName");
  name.textContent=input.files&&input.files[0]?"✓ "+input.files[0].name:"＋ ファイルを選択";
}

async function post(){
  var msg=$("postmsg"),btn=$("postSubmit");
  if(!me){show("auth");return;}

  var title=$("title").value.trim();
  var type=$("type").value;
  var file=$("file").files[0];

  if(!title){msg.textContent="作品タイトルを入力してください";$("title").focus();return;}
  if(!file){msg.textContent="公開する作品ファイルを選択してください";return;}

  var fd=new FormData();
  fd.append("title",title);
  fd.append("type",type);
  fd.append("description",$("desc").value);
  fd.append("file",file);

  btn.disabled=true;
  msg.textContent="公開中…";

  try{
    await api("/api/posts",{method:"POST",body:fd});
    msg.textContent="公開しました！";
    $("title").value="";
    $("desc").value="";
    $("file").value="";
    updateFileName();
    await load();
    setTimeout(function(){show("home");},300);
  }catch(e){
    msg.textContent="公開できませんでした: "+e.message;
  }finally{
    btn.disabled=false;
  }
}

async function adminLoad(){
  if(!me||me.role!=="superadmin"){show("home");return;}
  try{
    var s=await api("/api/admin/stats");
    var u=await api("/api/admin/users");
    var p=(await api("/api/posts")).posts||[];
    $("stats").innerHTML=Object.keys(s).map(function(k){return '<div class="stat"><b>'+s[k]+"</b>"+k+"</div>";}).join("");
    $("users").innerHTML=u.users.map(function(x){return '<div class="card"><b>'+esc(x.username)+'</b> <span class="meta">'+esc(x.role)+"</span></div>";}).join("");
    $("adminPosts").innerHTML=p.map(function(x){
      return '<div class="card"><b>'+esc(x.title)+'</b> <span class="meta">'+esc(x.author)+" / "+esc(x.type)+'</span> <button type="button" data-delete="'+esc(x.id)+'">削除</button></div>';
    }).join("")||"<p>作品なし</p>";
    document.querySelectorAll("[data-delete]").forEach(function(btn){
      btn.addEventListener("click",function(){del(btn.getAttribute("data-delete"));});
    });
  }catch(e){console.error(e);}
}

async function del(id){
  if(!confirm("削除しますか？"))return;
  await api("/api/admin/posts/"+encodeURIComponent(id),{method:"DELETE"});
  await load();await adminLoad();
}

document.addEventListener("DOMContentLoaded",function(){
  $("brand").addEventListener("click",function(){show("home");});
  $("navHome").addEventListener("click",function(){show("home");});
  $("navCreate").addEventListener("click",function(){show("create");});
  $("adminNav").addEventListener("click",function(){show("admin");});
  $("auth").addEventListener("click",async function(){
    if(me){await api("/api/logout",{method:"POST"});me=null;update();show("auth");}
    else show("auth");
  });
  $("heroCreate").addEventListener("click",function(){show("create");});
  $("heroSearch").addEventListener("click",function(){$("q").focus();});
  $("authSubmit").addEventListener("click",doAuth);
  $("authToggle").addEventListener("click",toggleAuth);
  $("postSubmit").addEventListener("click",function(e){e.preventDefault();post();});
  $("q").addEventListener("input",render);
  $("f").addEventListener("change",render);
  $("posts").addEventListener("click",function(e){var b=e.target.closest(".openWork");if(b)openWork(b.getAttribute("data-open-id"),b.getAttribute("data-open-type"));});
  $("file").addEventListener("change",updateFileName);
  $("viewerClose").addEventListener("click",closeWork);
  $("viewerModal").addEventListener("click",function(e){if(e.target===$("viewerModal"))closeWork();});
  document.addEventListener("keydown",function(e){if(e.key==="Escape")closeWork();});
  loadMe().then(function(){show(me?"home":"auth");});
});