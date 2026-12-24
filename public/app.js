let me=null,register=false,posts=[];
const $=id=>document.getElementById(id);

async function api(u,o){
  const r=await fetch(u,o);
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw Error(d.error||"エラー");
  return d;
}

function show(id){
  if(!me&&id!=="auth") id="auth";
  ["home","authPage","create","admin"].forEach(x=>$(x).classList.add("hidden"));
  $(id==="auth"?"authPage":id).classList.remove("hidden");
  if(id==="home") load();
  if(id==="admin") adminLoad();
}

function toggleAuth(){
  register=!register;
  $("authTitle").textContent=register?"新規登録":"ログイン";
  document.querySelector("#authPage .primary").textContent=register?"登録してログイン":"ログイン";
  $("msg").textContent="";
}

async function doAuth(){
  try{
    const d=await api(register?"/api/register":"/api/login",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:$("user").value,password:$("pass").value})
    });
    me=d.user;
    update();
    show("home");
  }catch(e){$("msg").textContent=e.message}
}

async function loadMe(){
  try{
    const d=await api("/api/me");
    me=d.user;
    update();
  }catch(e){me=null;update()}
}

function update(){
  const b=$("auth");
  b.textContent=me?"@"+me.username+" / ログアウト":"ログイン";
  b.onclick=async()=>{
    if(me){
      await api("/api/logout",{method:"POST"});
      me=null;
      update();
      show("auth");
    }else show("auth");
  };
  $("adminNav").style.display=me?.role==="superadmin"?"inline-flex":"none";
}

async function load(){
  try{
    posts=(await api("/api/posts")).posts;
    render();
  }catch(e){
    if(!me) show("auth");
  }
}

function render(){
  const q=($("q").value||"").toLowerCase(),f=$("f").value;
  const icons={manga:"📖",game:"🎮",video:"🎬",image:"🖼️"};
  const a=posts.filter(p=>(!f||p.type===f)&&((p.title+" "+p.description+" "+p.author).toLowerCase().includes(q)));
  $("posts").innerHTML=a.length?a.map(p=>{
    const preview=p.fileUrl&&p.type==="image"?'<img class="postPreview" src="'+p.fileUrl+'" alt="">':'<div class="thumb">'+icons[p.type]+"</div>";
    return '<article class="card postCard">'+preview+'<div class="tag">'+esc(p.type)+'</div><h3>'+esc(p.title)+'</h3><p>'+esc(p.description)+'</p><div class="meta">@'+esc(p.author)+'</div>'+(p.fileUrl?'<a href="'+p.fileUrl+'" target="_blank" rel="noopener"><button>作品を開く</button></a>':"")+"</article>";
  }).join(""):"<div class='card'>まだ作品がありません。</div>";
}

function updateFileName(){
  const input=$("file"),name=$("fileName");
  if(input.files&&input.files[0]) name.textContent="✓ "+input.files[0].name;
  else name.textContent="＋ ファイルを選択";
}

async function post(){
  if(!me) return show("auth");
  const fd=new FormData();
  fd.append("title",$("title").value);
  fd.append("type",$("type").value);
  fd.append("description",$("desc").value);
  if($("file").files[0]) fd.append("file",$("file").files[0]);
  try{
    await api("/api/posts",{method:"POST",body:fd});
    $("postmsg").textContent="公開しました";
    $("title").value="";
    $("desc").value="";
    $("file").value="";
    updateFileName();
    await load();
    show("home");
  }catch(e){$("postmsg").textContent=e.message}
}

async function adminLoad(){
  if(!me||me.role!=="superadmin"){show("home");return}
  try{
    const s=await api("/api/admin/stats");
    const u=await api("/api/admin/users");
    const p=(await api("/api/posts")).posts;
    $("stats").innerHTML=Object.entries(s).map(x=>'<div class="stat"><b>'+x[1]+"</b>"+x[0]+"</div>").join("");
    $("users").innerHTML=u.users.map(x=>'<div class="card"><b>'+esc(x.username)+'</b> <span class="meta">'+esc(x.role)+"</span></div>").join("");
    $("adminPosts").innerHTML=p.map(x=>'<div class="card"><b>'+esc(x.title)+'</b> <span class="meta">'+esc(x.author)+" / "+esc(x.type)+'</span><button onclick="del(\''+x.id+"\')">削除</button></div>").join("")||"<p>作品なし</p>";
  }catch(e){console.error(e)}
}

async function del(id){
  if(confirm("削除しますか？")){
    await api("/api/admin/posts/"+id,{method:"DELETE"});
    await load();
    await adminLoad();
  }
}

function esc(s){
  return String(s).replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));
}

document.addEventListener("DOMContentLoaded",()=>{
  $("file").addEventListener("change",updateFileName);
  loadMe().then(()=>{if(me)show("home");else show("auth")});
});
