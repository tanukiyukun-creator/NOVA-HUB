let me=null,register=false,posts=[],feedSort="recommended",currentFilter="";

function $(id){return document.getElementById(id);}

async function api(url,options){
  const response=await fetch(url,options);
  const data=await response.json().catch(function(){return {};});
  if(!response.ok) throw new Error(data.error||"エラー");
  return data;
}

function show(id){
  if(!me && id!=="auth") id="auth";
  ["home","authPage","create","profile","admin"].forEach(function(x){$(x).classList.add("hidden");});
  $(id==="auth"?"authPage":id).classList.remove("hidden");
  if(id==="home") load();
  if(id==="profile") loadProfile();
  if(id==="admin") adminLoad();
}

function update(){
  var p=$("navProfile");
  if(p){
    p.title=me?"ログイン中":"ログインしていません";
    p.setAttribute("aria-label",p.title);
    p.classList.remove("loggedIn");
    p.innerHTML=me&&me.avatarUrl
      ? '<img class="headerAvatar" src="'+esc(me.avatarUrl)+'" alt="プレイヤーアイコン">'
      : "👤";
  }
}

async function loadMe(){
  try{
    var d=await api("/api/me");
    me=d.user;
    if(me){
      try{
        var p=await api("/api/profile/"+encodeURIComponent(me.username));
        me.avatarUrl=p.profile.avatarUrl||null;
      }catch(e){me.avatarUrl=null;}
    }
  }catch(e){me=null;}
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
  var q=($("q").value||"").toLowerCase(),f=currentFilter;
  var icons={manga:"📖",game:"🎮",video:"🎬",image:"🖼️"};
  var filtered=posts.filter(function(p){return (!f||p.type===f)&&((p.title+" "+p.description+" "+p.author).toLowerCase().indexOf(q)>=0);});
  if(feedSort==="new") filtered.sort(function(a,b){return String(b.createdAt).localeCompare(String(a.createdAt));});
  if(feedSort==="popular") filtered.sort(function(a,b){return Number(b.viewsCount||0)-Number(a.viewsCount||0);});
  $("posts").innerHTML=filtered.length?filtered.map(function(p){
    var preview=p.thumbnailUrl?'<img class="postPreview" src="'+esc(p.thumbnailUrl)+'" alt="">':(p.fileUrl&&p.type==="image"?'<img class="postPreview" src="'+esc(p.fileUrl)+'" alt="">':'<div class="thumb">'+(icons[p.type]||"📁")+"</div>");
    return '<article class="card postCard">'+preview+'<div class="tag">'+esc(p.type)+'</div><h3>'+esc(p.title)+'</h3><p>'+esc(p.description||"")+'</p><div class="meta">'+(p.avatarUrl?'<img class="avatarMini" src="'+esc(p.avatarUrl)+'" alt="">':"👤")+' @'+esc(p.author)+'</div><div class="statsLine">👁 '+Number(p.viewsCount||0)+'　👍 '+Number(p.likes||0)+'　👎 '+Number(p.dislikes||0)+'</div><button type="button" class="openWork" data-open-id="'+esc(p.id)+'" data-open-type="'+esc(p.type)+'">作品を開く</button></article>';
  }).join(""):"<div class='card'>まだ作品がありません。</div>";
}

function esc(s){
  return String(s).replace(/[&<>"']/g,function(m){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m];
  });
}

async function openWork(id,type){
  var modal=$("viewerModal"),title=$("viewerTitle"),body=$("viewerBody");
  var p=posts.find(function(x){return String(x.id)===String(id);}); if(!p)return;
  title.textContent=p.title;
  var url="/api/posts/"+encodeURIComponent(id)+"/file";
  var media=type==="image"
    ? '<img class="viewerImage" src="'+url+'" alt="">'
    : type==="video"
      ? '<video class="viewerVideo" controls playsinline preload="metadata"><source src="'+url+'"></video>'
      : type==="game"
        ? '<iframe class="viewerFrame" id="gameFrame" src="about:blank" allow="fullscreen; autoplay; gamepad; pointer-lock" allowfullscreen></iframe>'
        : '<iframe class="viewerFrame" src="'+url+'" allowfullscreen></iframe>';

  var related=posts.filter(function(x){return String(x.id)!==String(id);}).slice(0,8);
  var relatedHtml=related.length?related.map(function(x){
    var thumb=x.thumbnailUrl
      ? '<img src="'+esc(x.thumbnailUrl)+'" alt="">'
      : (x.fileUrl&&x.type==="image"?'<img src="'+esc(x.fileUrl)+'" alt="">':'<div class="relatedPlaceholder">'+({video:"🎬",game:"🎮",manga:"📖",image:"🖼️"}[x.type]||"📁")+'</div>');
    return '<button class="relatedCard" type="button" data-related-id="'+esc(x.id)+'" data-related-type="'+esc(x.type)+'">'+thumb+'<span><b>'+esc(x.title)+'</b><small>@'+esc(x.author)+'</small><small>👁 '+Number(x.viewsCount||0)+' 回視聴</small></span></button>';
  }).join(""):"<p class='muted'>他の作品はありません。</p>";

  body.innerHTML=
    '<div class="youtubeViewerLayout">'+
      '<div class="viewerMain">'+
        '<div class="viewerMedia">'+media+'</div>'+
        '<h1 class="viewerWorkTitle">'+esc(p.title)+'</h1>'+
        '<div class="viewerChannelRow">'+
          (p.avatarUrl?'<img class="viewerAvatar" src="'+esc(p.avatarUrl)+'" alt="">':'<span class="viewerAvatar viewerAvatarFallback">👤</span>')+
          '<div class="viewerChannelName"><b>@'+esc(p.author)+'</b><small>クリエイター</small></div>'+
          '<button class="viewerSubscribe" type="button">＋ フォロー</button>'+
        '</div>'+
        '<div class="viewerActionRow">'+
          '<button data-react="like">👍 '+Number(p.likes||0)+'</button>'+
          '<button data-react="dislike">👎 '+Number(p.dislikes||0)+'</button>'+
          '<button data-save="1">🔖 '+(p.saved?"保存済み":"後で見る")+'</button>'+
          '<span class="viewerStats">👁 '+Number(p.viewsCount||0)+' 回視聴</span>'+
        '</div>'+
        '<div class="viewerDescription"><b>作品について</b><p>'+esc(p.description||"説明はありません。")+'</p></div>'+
        (p.commentsEnabled!==false?
          '<div class="comments youtubeComments"><h2>コメント</h2><div id="commentList">読み込み中…</div><div class="commentForm"><input id="commentInput" maxlength="1000" placeholder="コメントを入力"><button id="commentSend">送信</button></div></div>'
          :'<div class="viewerDescription"><p class="muted">この作品ではコメントが無効です。</p></div>')+
      '</div>'+
      '<aside class="viewerRelated"><h2>おすすめ</h2>'+relatedHtml+'</aside>'+
    '</div>';

  modal.classList.remove("hidden");document.body.classList.add("viewerOpen");

  // ゲームHTMLは直接iframeへURLを入れない。
  // ブラウザやCloudinary側がHTMLをダウンロード扱いにしても、
  // NOVA HUB側で本文を取得してsrcdocとしてiframeへ渡すことで、
  // ダウンロードを発生させず画面内で実行する。
  if(type==="game"){
    var gf=$("gameFrame");
    if(gf){
      gf.srcdoc='<div style="font-family:system-ui,sans-serif;padding:24px;background:#111;color:#fff">ゲームを読み込み中…</div>';
      try{
        var gr=await fetch(url,{credentials:"same-origin",cache:"no-store"});
        if(!gr.ok)throw new Error("ゲームを読み込めませんでした ("+gr.status+")");
        var html=await gr.text();
        if(!html.trim())throw new Error("ゲームHTMLが空です");
        if(!/<base\s/i.test(html) && /<head[\s>]/i.test(html)){
          html=html.replace(/<head([^>]*)>/i,'<head$1><base href="'+location.origin+'/">');
        }
        gf.srcdoc=html;
      }catch(e){
        gf.srcdoc='<div style="font-family:system-ui,sans-serif;padding:24px;background:#111;color:#fff"><h2>ゲームを表示できません</h2><p>'+esc(String(e.message||e))+'</p></div>';
      }
    }
  }
  if(type==="game"){
    var gf=$("gameFrame");
    if(gf){
      gf.srcdoc='<div style="font-family:system-ui,sans-serif;padding:24px;background:#111;color:#fff">ゲームを読み込み中…</div>';
      try{
        var gr=await fetch(url,{credentials:"same-origin",cache:"no-store"});
        var ct=(gr.headers.get("content-type")||"").toLowerCase();
        if(!gr.ok)throw new Error("ゲームを読み込めませんでした ("+gr.status+")");
        var html=await gr.text();
        if(!html.trim())throw new Error("ゲームHTMLが空です");
        if(!/<base\\s/i.test(html)){
          if(/<head[\\s>]/i.test(html)){
            html=html.replace(/<head([^>]*)>/i,'<head$1><base href="'+location.origin+'/">');
          }else{
            html='<!doctype html><html><head><meta charset="utf-8"><base href="'+location.origin+'/"></head><body>'+html+'</body></html>';
          }
        }
        gf.srcdoc=html;
        if(!ct.includes("text/html"))console.warn("Game response content-type:",ct);
      }catch(e){
        gf.srcdoc='<div style="font-family:system-ui,sans-serif;padding:24px;background:#111;color:#fff"><h2>ゲームを表示できません</h2><p>'+esc(String(e.message||e))+'</p></div>';
      }
    }
  }
  try{await api("/api/posts/"+encodeURIComponent(id)+"/view");p.viewsCount=Number(p.viewsCount||0)+1;}catch(e){}
  if(p.commentsEnabled!==false)loadComments(id);

  body.querySelectorAll("[data-react]").forEach(function(b){
    b.addEventListener("click",async function(){
      var r=b.getAttribute("data-react"),next=p.myReaction===r?"none":r;
      try{
        await api("/api/posts/"+encodeURIComponent(id)+"/reaction",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reaction:next})});
        p.myReaction=next;
        p.likes=Number(p.likes||0)+(next==="like"?1:0)-(r==="like"&&next!=="like"?1:0);
        p.dislikes=Number(p.dislikes||0)+(next==="dislike"?1:0)-(r==="dislike"&&next!=="dislike"?1:0);
        render();openWork(id,type);
      }catch(e){}
    });
  });
  var saveBtn=body.querySelector("[data-save]");
  if(saveBtn)saveBtn.addEventListener("click",async function(){
    var r=await api("/api/posts/"+encodeURIComponent(id)+"/save",{method:"POST"});
    p.saved=r.saved;render();openWork(id,type);
  });
  var send=body.querySelector("#commentSend");
  if(send)send.addEventListener("click",async function(){
    var input=$("commentInput");if(!input.value.trim())return;
    await api("/api/posts/"+encodeURIComponent(id)+"/comments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({body:input.value})});
    input.value="";loadComments(id);
  });
  body.querySelectorAll("[data-related-id]").forEach(function(b){
    b.addEventListener("click",function(){openWork(b.getAttribute("data-related-id"),b.getAttribute("data-related-type"));});
  });
}
async function loadComments(id){
  var box=$("commentList");if(!box)return;
  try{var d=await api("/api/posts/"+encodeURIComponent(id)+"/comments");box.innerHTML=d.comments.length?d.comments.map(function(x){return '<div class="comment"><b>@'+esc(x.username)+'</b><p>'+esc(x.body)+'</p></div>';}).join(""):"<p class='muted'>まだコメントはありません。</p>";}catch(e){box.textContent=e.message;}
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
  fd.append("title",title);fd.append("type",type);fd.append("description",$("desc").value);fd.append("file",file);
  fd.append("commentsEnabled",$("commentsEnabled").checked?"true":"false");
  var thumb=$("thumbnail").files[0];
  if(thumb&&!(type==="video"&&$("thumbCanvas").dataset.ready==="1"))fd.append("thumbnail",thumb);
  if(type==="video"&&$("thumbCanvas").dataset.ready==="1"){
    await new Promise(function(resolve){$("thumbCanvas").toBlob(function(blob){if(blob){fd.append("thumbnail",blob,"video-thumbnail.jpg");}resolve();},"image/jpeg",.9);});
  }

  btn.disabled=true;
  msg.textContent="公開中…";

  try{
    await api("/api/posts",{method:"POST",body:fd});
    msg.textContent="公開しました！";
    $("title").value="";
    $("desc").value="";
    $("file").value="";$("thumbnail").value="";$("thumbnailName").textContent="＋ サムネイル画像を選択";$("thumbCanvas").dataset.ready="";$("thumbStatus").textContent="";$("videoThumbBox").classList.add("hidden");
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
  $("navCreate").addEventListener("click",function(){show("create");});
  if($("adminNav"))$("adminNav").addEventListener("click",function(){show("admin");});
  if($("auth"))$("auth").addEventListener("click",async function(){
    if(me){await api("/api/logout",{method:"POST"});me=null;update();show("auth");}
    else show("auth");
  });
  document.querySelectorAll("[data-cat]").forEach(function(b){b.addEventListener("click",function(){ currentFilter=b.dataset.cat; document.querySelectorAll("[data-cat]").forEach(function(x){x.classList.remove("active")}); b.classList.add("active"); render();});});
  document.querySelectorAll(".feedSortChip").forEach(function(b){b.addEventListener("click",function(){feedSort=b.dataset.sort;document.querySelectorAll(".feedSortChip").forEach(function(x){x.classList.remove("active")});b.classList.add("active");render();});});
  document.querySelectorAll(".feedTab").forEach(function(b){b.addEventListener("click",function(){feedSort=b.dataset.sort;document.querySelectorAll(".feedTab").forEach(function(x){x.classList.remove("active")});b.classList.add("active");render();});});
  $("navProfile").addEventListener("click",function(){show(me?"profile":"auth");});
  $("profileLogout").addEventListener("click",async function(){await api("/api/logout",{method:"POST"});me=null;update();show("auth");});
  $("profileSubmit").addEventListener("click",saveProfile);
  $("avatar").addEventListener("change",function(){
    var f=$("avatar").files[0];
    $("avatarName").textContent=f?"✓ "+f.name:"アイコン画像を選択";
    if(f){$("avatarPreview").src=URL.createObjectURL(f);$("avatarPreview").classList.add("hasImage");}
  });
  $("thumbnail").addEventListener("change",function(){var f=$("thumbnail").files[0];$("thumbnailName").textContent=f?"✓ "+f.name:"＋ サムネイル画像を選択";});
  $("file").addEventListener("change",function(){updateFileName();var f=$("file").files[0];if(f&&$("type").value==="video"){var u=URL.createObjectURL(f);$("thumbVideo").src=u;$("videoThumbBox").classList.remove("hidden");}});
  $("type").addEventListener("change",function(){var f=$("file").files[0];if($("type").value==="video"&&f){$("thumbVideo").src=URL.createObjectURL(f);$("videoThumbBox").classList.remove("hidden");}else $("videoThumbBox").classList.add("hidden");});
  $("captureThumb").addEventListener("click",function(){var v=$("thumbVideo"),c=$("thumbCanvas");if(!v.videoWidth)return; c.width=v.videoWidth;c.height=v.videoHeight;c.getContext("2d").drawImage(v,0,0);c.dataset.ready="1";$("thumbStatus").textContent="✓ 現在の場面をサムネイルに設定しました";});
  $("authSubmit").addEventListener("click",doAuth);
  $("authToggle").addEventListener("click",toggleAuth);
  $("postSubmit").addEventListener("click",function(e){e.preventDefault();post();});
  $("q").addEventListener("input",render);
  $("posts").addEventListener("click",function(e){var b=e.target.closest(".openWork");if(b)openWork(b.getAttribute("data-open-id"),b.getAttribute("data-open-type"));});

  $("viewerClose").addEventListener("click",closeWork);
  $("viewerModal").addEventListener("click",function(e){if(e.target===$("viewerModal"))closeWork();});
  document.addEventListener("keydown",function(e){if(e.key==="Escape")closeWork();});
  loadMe().then(function(){show(me?"home":"auth");if(me)loadProfile();});
});

async function loadProfile(){
  if(!me)return;
  try{
    var d=await api("/api/profile/"+encodeURIComponent(me.username));
    $("bio").value=d.profile.bio||"";
    var preview=$("avatarPreview");
    if(preview){
      preview.src=d.profile.avatarUrl||"";
      preview.classList.toggle("hasImage",!!d.profile.avatarUrl);
    }
  }catch(e){console.error(e);}
}

async function saveProfile(){
  var msg=$("profileMsg"),fd=new FormData();
  var a=$("avatar").files[0];if(a)fd.append("avatar",a);
  fd.append("bio",$("bio").value);
  msg.textContent="保存中…";
  try{
    var d=await api("/api/profile",{method:"POST",body:fd});
    if(d.avatarUrl){
      $("avatarPreview").src=d.avatarUrl;
      $("avatarPreview").classList.add("hasImage");
      if(me){me.avatarUrl=d.avatarUrl;update();}
    }
    $("avatar").value="";
    $("avatarName").textContent="アイコン画像を選択";
    msg.textContent="保存しました！";
    await load();
  }catch(e){msg.textContent="保存できませんでした: "+e.message;}
}
