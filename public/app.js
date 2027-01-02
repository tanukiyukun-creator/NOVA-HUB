let me=null,register=false,posts=[],feedSort="recommended",currentFilter="";
let viewerPageIndex=0,viewerPageUrls=[],viewerPageType="",viewerPagePostId="";
let viewCountTimer=null,viewCountDone=false;
let banMonitorTimer=null,banScreenShown=false;

function $(id){return document.getElementById(id);}
function formatBytes(bytes){
  var n=Number(bytes||0);
  if(n>=1024*1024*1024)return (n/(1024*1024*1024)).toFixed(2)+" GB";
  if(n>=1024*1024)return (n/(1024*1024)).toFixed(1)+" MB";
  if(n>=1024)return (n/1024).toFixed(1)+" KB";
  return Math.round(n)+" B";
}

async function api(url,options){
  const response=await fetch(url,options);
  const data=await response.json().catch(function(){return {};});
  if(!response.ok) throw new Error(data.error||"エラー");
  return data;
}

function showBanScreen(reason){
  if(banScreenShown)return;
  banScreenShown=true;
  if(banMonitorTimer){clearInterval(banMonitorTimer);banMonitorTimer=null;}
  try{document.body.classList.remove("viewerOpen","viewerZoomedOpen");}catch(e){}
  document.querySelectorAll("body > *").forEach(function(el){
    if(el.id!=="banScreen")el.classList.add("hidden");
  });
  var old=document.getElementById("banScreen");
  if(old)old.remove();
  var screen=document.createElement("div");
  screen.id="banScreen";
  screen.style.cssText="position:fixed;inset:0;z-index:2147483647;background:#070a12;color:#eef2ff;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-align:center;";
  var panel=document.createElement("div");
  panel.style.cssText="width:min(520px,100%);padding:40px 28px;border:1px solid #30394b;border-radius:18px;background:#111824;box-shadow:0 24px 80px rgba(0,0,0,.45);box-sizing:border-box;";
  panel.innerHTML="<div style='font-size:48px;margin-bottom:14px'>🚫</div><h1 style='margin:0 0 12px;font-size:28px'>アカウントがBANされました</h1><p style='margin:0;color:#aeb9ca;line-height:1.7'>このアカウントは管理者によってBANされたため、NOVA HUBを利用できません。</p>"+(reason?"<div style='margin-top:20px;padding:12px 14px;border-radius:10px;background:#0b101b;color:#dce5f3;text-align:left'><b>理由</b><br>"+esc(reason)+"</div>":"")+"<p style='margin:22px 0 0;color:#7f8ba0;font-size:13px'>ログイン画面には戻れません。管理者に確認してください。</p>";
  screen.appendChild(panel);
  document.body.appendChild(screen);
}

function startBanMonitor(){
  if(banMonitorTimer)clearInterval(banMonitorTimer);
  banMonitorTimer=setInterval(async function(){
    if(!me||banScreenShown)return;
    try{
      var response=await fetch("/api/me",{cache:"no-store"});
      if(response.status===403){
        var data=await response.json().catch(function(){return {};});
        showBanScreen(data.banReason||"");
      }else if(response.ok){
        var data=await response.json().catch(function(){return {};});
        if(data.user&&data.user.banned)showBanScreen(data.user.banReason||"");
      }
    }catch(e){}
  },2000);
}

function show(id){
  if(!me && id!=="auth" && id!=="bugReport") id="auth";
  closeWork();
  ["home","authPage","create","manage","profile","admin","bugReport"].forEach(function(x){if($(x))$(x).classList.add("hidden");});
  if(featureBox)featureBox.classList.add("hidden");
  $(id==="auth"?"authPage":id).classList.remove("hidden");
  if((id==="create"||id==="manage") && !(me&&["superadmin","creator"].includes(me.role))){show("home");return;}
  if(id==="admin" && !(me&&me.role==="superadmin")){show("home");return;}
  if(id==="bugReport"){initBugReportForm();}
  if(id==="home") load();
  if(id==="manage") manageLoad();
  if(id==="profile") loadProfile();
  if(id==="admin") adminLoad();
  closeMenu();
}

function update(){
  var canCreate=!!(me&&["superadmin","creator"].includes(me.role));
  var adminMenu=$("menuAdmin");
  if(adminMenu)adminMenu.classList.toggle("hidden",!(me&&me.role==="superadmin"));
  var navCreate=$("navCreate");
  if(navCreate)navCreate.classList.toggle("hidden",!canCreate);
  var liveMenu=$("menuLive");
  if(liveMenu)liveMenu.classList.add("hidden");
  var liveStartMenu=$("menuLiveStart");
  if(liveStartMenu)liveStartMenu.classList.toggle("hidden",!canCreate);
  document.querySelectorAll('[data-menu="create"],[data-menu="manage"]').forEach(function(btn){
    btn.classList.toggle("hidden",!canCreate);
  });
  var p=$("navProfile");
  if(p){
    p.title=me?"ログイン中":"ログインしていません";
    p.setAttribute("aria-label",p.title);
    p.classList.remove("loggedIn");
    p.innerHTML=me&&me.avatarUrl
      ? '<img class="headerAvatar" src="/api/profile/'+encodeURIComponent(me.username)+'/avatar" alt="プレイヤーアイコン">'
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
  if(me)startBanMonitor();
}

async function doAuth(){
  try{
    var d=await api(register?"/api/register":"/api/login",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:$("user").value,password:$("pass").value})
    });
    me=d.user;update();startBanMonitor();show("home");
  }catch(e){$("msg").textContent=e.message;}
}

function toggleAuth(){
  register=!register;
  $("authTitle").textContent=register?"新規登録":"ログイン";
  $("authSubmit").textContent=register?"登録してログイン":"ログイン";
  $("authToggle").textContent=register?"ログインに戻る":"新規登録はこちら";
  $("msg").textContent="";
}

var managePosts=[],manageSelected=new Set(),manageInitialized=false;

function manageTypeLabel(type){
  return ({video:"動画",game:"ゲーム",manga:"漫画",image:"画像"}[type]||type||"作品");
}
function manageVisibilityLabel(v){
  return ({public:"公開",unlisted:"限定公開",private:"非公開"}[v]||"公開");
}
function manageRender(){
  var box=$("myPosts");
  if(!box)return;
  var q=String($("manageSearch")?$("manageSearch").value:"").trim().toLowerCase();
  var type=$("manageTypeFilter")?$("manageTypeFilter").value:"";
  var status=$("manageStatusFilter")?$("manageStatusFilter").value:"";
  var sort=$("manageSort")?$("manageSort").value:"new";
  var filtered=managePosts.filter(function(p){
    var hay=(String(p.title||"")+" "+String(p.description||"")+" "+String(p.type||"")+" "+String(p.author||"")).toLowerCase();
    return (!q||hay.indexOf(q)>=0)&&(!type||p.type===type)&&(!status||(p.visibility||"public")===status);
  });
  filtered.sort(function(a,b){
    if(sort==="old")return String(a.createdAt||"").localeCompare(String(b.createdAt||""));
    if(sort==="views")return Number(b.viewsCount||0)-Number(a.viewsCount||0);
    if(sort==="title")return String(a.title||"").localeCompare(String(b.title||""),"ja");
    return String(b.createdAt||"").localeCompare(String(a.createdAt||""));
  });
  var visibleIds=new Set(filtered.map(function(p){return String(p.id);}));
  manageSelected.forEach(function(id){if(!visibleIds.has(String(id)))manageSelected.delete(id);});
  var selectedCount=manageSelected.size;
  $("manageCount").textContent=filtered.length+"件 / 全"+managePosts.length+"件";
  $("manageSelectedCount").textContent=selectedCount+"件選択";
  var allVisibleSelected=filtered.length>0&&filtered.every(function(p){return manageSelected.has(String(p.id));});
  $("manageSelectAll").checked=allVisibleSelected;
  var actionDisabled=selectedCount===0;
  ["manageBulkPublic","manageBulkPrivate","manageBulkComments","manageBulkDelete"].forEach(function(id){if($(id))$(id).disabled=actionDisabled;});
  box.innerHTML=filtered.length?filtered.map(function(p){
    var id=String(p.id),selected=manageSelected.has(id),visibility=p.visibility||"public";
    var thumb=thumbnailUrl(p);
    var image=thumb?'<img class="myPostThumb" src="'+esc(thumb)+'" alt="">':'<div class="myPostThumb myPostThumbPlaceholder">'+({video:"🎬",game:"🎮",manga:"📖",image:"🖼️"}[p.type]||"📁")+'</div>';
    var scheduled=p.scheduledAt?'<span class="manageScheduled">予約 '+esc(new Date(p.scheduledAt).toLocaleString("ja-JP"))+'</span>':"";
    return '<article class="myPostItem '+(selected?"selected":"")+'">'+
      '<label class="manageCheck"><input type="checkbox" data-manage-select="'+esc(id)+'" '+(selected?"checked":"")+' aria-label="'+esc(p.title)+'を選択"></label>'+
      image+
      '<div class="myPostInfo"><div class="manageTitleRow"><b>'+esc(p.title)+'</b><span class="manageStatus status-'+esc(visibility)+'">'+esc(manageVisibilityLabel(visibility))+'</span></div>'+
      '<small>'+esc(manageTypeLabel(p.type))+'　👁 '+Number(p.viewsCount||0).toLocaleString()+' 回　💬 '+(p.commentsEnabled!==false?"ON":"OFF")+scheduled+'</small>'+
      '<div class="myPostActions"><button type="button" data-manage-open="'+esc(id)+'" data-manage-type="'+esc(p.type)+'">開く</button><button type="button" data-manage-edit="'+esc(id)+'">編集</button><button type="button" class="danger" data-manage-delete="'+esc(id)+'">削除</button></div></div>'+
    '</article>';
  }).join(""):"<div class='manageEmpty'>"+(q||type||status?"条件に一致する作品がありません。":"まだ作品を投稿していません。")+"</div>";

  box.querySelectorAll("[data-manage-select]").forEach(function(b){b.addEventListener("change",function(){
    var id=String(b.dataset.manageSelect);if(b.checked)manageSelected.add(id);else manageSelected.delete(id);manageRender();
  });});
  box.querySelectorAll("[data-manage-open]").forEach(function(b){b.addEventListener("click",function(){openWork(b.dataset.manageOpen,b.dataset.manageType);});});
  box.querySelectorAll("[data-manage-edit]").forEach(function(b){b.addEventListener("click",function(){openEditPost(b.dataset.manageEdit);});});
  box.querySelectorAll("[data-manage-delete]").forEach(function(b){b.addEventListener("click",async function(){
    if(!confirm("この作品を削除しますか？\n削除した作品は元に戻せません。"))return;
    try{await api("/api/posts/"+encodeURIComponent(b.dataset.manageDelete),{method:"DELETE"});manageSelected.delete(String(b.dataset.manageDelete));await load();await manageLoad();}catch(e){alert(e.message);}
  });});
}

async function manageLoad(){
  var box=$("myPosts");
  if(!box||!me)return;
  box.innerHTML="<p class='muted'>読み込み中…</p>";
  try{
    var d=await api("/api/posts");
    managePosts=(d.posts||[]).filter(function(p){return String(p.authorId)===String(me.id)||String(p.author).toLowerCase()===String(me.username).toLowerCase();});
    manageSelected.clear();
    manageRender();
    if(!manageInitialized){
      manageInitialized=true;
      $("manageSearch").addEventListener("input",manageRender);
      $("manageTypeFilter").addEventListener("change",manageRender);
      $("manageStatusFilter").addEventListener("change",manageRender);
      $("manageSort").addEventListener("change",manageRender);
      $("manageSelectAll").addEventListener("change",function(){
        var q=String($("manageSearch").value||"").trim().toLowerCase(),type=$("manageTypeFilter").value,status=$("manageStatusFilter").value;
        var visible=managePosts.filter(function(p){
          var hay=(String(p.title||"")+" "+String(p.description||"")+" "+String(p.type||"")+" "+String(p.author||"")).toLowerCase();
          return (!q||hay.indexOf(q)>=0)&&(!type||p.type===type)&&(!status||(p.visibility||"public")===status);
        });
        visible.forEach(function(p){if($("manageSelectAll").checked)manageSelected.add(String(p.id));else manageSelected.delete(String(p.id));});
        manageRender();
      });
      $("manageBulkDelete").addEventListener("click",manageBulkDelete);
      $("manageBulkPublic").addEventListener("click",function(){manageBulkVisibility("public");});
      $("manageBulkPrivate").addEventListener("click",function(){manageBulkVisibility("private");});
      $("manageBulkComments").addEventListener("click",manageBulkComments);
    }
  }catch(e){box.innerHTML="<p>読み込みに失敗しました: "+esc(e.message)+"</p>";}
}

async function manageBulkDelete(){
  var ids=Array.from(manageSelected);
  if(!ids.length)return;
  if(!confirm(ids.length+"件の作品を削除しますか？\n削除した作品は元に戻せません。"))return;
  try{
    for(var i=0;i<ids.length;i++)await api("/api/posts/"+encodeURIComponent(ids[i]),{method:"DELETE"});
    manageSelected.clear();await load();await manageLoad();
  }catch(e){alert("一括削除中にエラーが発生しました: "+e.message);await manageLoad();}
}

async function manageBulkVisibility(visibility){
  var ids=Array.from(manageSelected);if(!ids.length)return;
  if(!confirm(ids.length+"件を「"+manageVisibilityLabel(visibility)+"」にしますか？"))return;
  try{
    for(var i=0;i<ids.length;i++)await api("/api/posts/"+encodeURIComponent(ids[i])+"/publish-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({visibility:visibility,scheduledAt:null})});
    manageSelected.clear();await load();await manageLoad();
  }catch(e){alert("公開設定の変更に失敗しました: "+e.message);await manageLoad();}
}

async function manageBulkComments(){
  var ids=Array.from(manageSelected);if(!ids.length)return;
  var selected=managePosts.filter(function(p){return manageSelected.has(String(p.id));});
  var turnOn=selected.some(function(p){return p.commentsEnabled===false;});
  var label=turnOn?"ON":"OFF";
  if(!confirm(ids.length+"件のコメントを"+label+"にしますか？"))return;
  try{
    for(var i=0;i<selected.length;i++){
      var fd=new FormData();fd.append("title",selected[i].title||"");fd.append("description",selected[i].description||"");fd.append("commentsEnabled",turnOn?"true":"false");
      await api("/api/posts/"+encodeURIComponent(selected[i].id),{method:"PUT",body:fd});
    }
    manageSelected.clear();await load();await manageLoad();
  }catch(e){alert("コメント設定の変更に失敗しました: "+e.message);await manageLoad();}
}

async function openEditPost(id){
  var p=posts.find(function(x){return String(x.id)===String(id);});if(!p)return;
  $("editPostId").value=p.id;$("editTitle").value=p.title||"";$("editDesc").value=p.description||"";
  $("editCommentsEnabled").checked=p.commentsEnabled!==false;$("editVisibility").value=p.visibility||"public";$("editScheduledAt").value=p.scheduledAt?new Date(p.scheduledAt).toISOString().slice(0,16):"";try{$("editChapters").value=p.chapters?JSON.stringify(typeof p.chapters==="string"?JSON.parse(p.chapters):p.chapters):""}catch(e){$("editChapters").value=p.chapters||""}$("editSubtitleUrl").value=p.subtitleUrl||"";$("editTranscript").value=p.transcript||"";$("editFile").value="";$("editThumbnail").value="";$("editFile").multiple=(p.type==="image"||p.type==="manga");
  $("editFileName").textContent="作品ファイルを変更しない";$("editThumbnailName").textContent="サムネイルを変更しない";
  $("editFileHint").textContent=(p.type==="image"||p.type==="manga")?"複数選択できます。選択すると現在の作品ファイルを差し替えます":"選択すると現在の作品ファイルを差し替えます";
  $("editPostMsg").textContent="";$("editPostModal").classList.remove("hidden");
}
function closeEditPost(){$("editPostModal").classList.add("hidden");}
async function saveEditPost(){
  var id=$("editPostId").value,btn=$("editPostSave"),msg=$("editPostMsg");if(!id)return;
  var title=$("editTitle").value.trim();if(!title){msg.textContent="作品タイトルを入力してください";return;}
  var fd=new FormData();fd.append("title",title);fd.append("description",$("editDesc").value);fd.append("commentsEnabled",$("editCommentsEnabled").checked?"true":"false");
  Array.from($("editFile").files||[]).forEach(function(f){fd.append("file",f);});
  var thumb=$("editThumbnail").files[0];if(thumb)fd.append("thumbnail",thumb);
  btn.disabled=true;msg.textContent="保存中…";
  try{await api("/api/posts/"+encodeURIComponent(id),{method:"PUT",body:fd});var ch=[];try{ch=JSON.parse($("editChapters").value||"[]");if(!Array.isArray(ch))ch=[]}catch(e){}await api("/api/posts/"+encodeURIComponent(id)+"/publish-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({visibility:$("editVisibility").value,scheduledAt:$("editScheduledAt").value||null})});await api("/api/posts/"+encodeURIComponent(id)+"/metadata",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chapters:ch,subtitleUrl:$("editSubtitleUrl").value.trim(),transcript:$("editTranscript").value})});closeEditPost();await load();manageLoad();}
  catch(e){msg.textContent="保存できませんでした: "+e.message;}finally{btn.disabled=false;}
}
function closeMenu(){var m=$("sideMenu");if(m)m.classList.add("hidden");}

async function load(){
  if(!me)return;
  try{var d=await api("/api/posts");posts=d.posts||[];render();}catch(e){console.error(e);}
}

function render(){
  var q=($("q").value||"").toLowerCase(),f=currentFilter;
  var icons={manga:"📖",game:"🎮",video:"🎬",image:"🖼️"};
  var filtered=posts.filter(function(p){
    return (!f||p.type===f)&&((p.title+" "+p.description+" "+p.author).toLowerCase().indexOf(q)>=0);
  });
  if(feedSort==="new") filtered.sort(function(a,b){return String(b.createdAt).localeCompare(String(a.createdAt));});
  if(feedSort==="popular") filtered.sort(function(a,b){return Number(b.viewsCount||0)-Number(a.viewsCount||0);});
  $("posts").innerHTML=filtered.length?filtered.map(function(p){
    var preview=thumbnailUrl(p)?'<img class="postPreview" src="'+esc(thumbnailUrl(p))+'" alt="">':(fileUrls(p).length&&p.type==="image"?'<img class="postPreview" src="'+esc(mediaUrl(p,0))+'" alt="">':'<div class="thumb">'+(icons[p.type]||"📁")+"</div>");
    return '<article class="card postCard" role="button" tabindex="0" data-open-id="'+esc(p.id)+'" data-open-type="'+esc(p.type)+'">'+preview+'<div class="tag">'+esc(p.type)+'</div><h3>'+esc(p.title)+'</h3><p>'+esc(p.description||"")+'</p><div class="meta">'+(avatarUrl(p)?'<img class="avatarMini" src="'+esc(avatarUrl(p))+'" alt="">':"👤")+' @'+esc(p.author)+'</div><div class="statsLine">👁 '+Number(p.viewsCount||0)+'　👍 '+Number(p.likes||0)+'　👎 '+Number(p.dislikes||0)+'</div></article>';
  }).join(""):"<div class='card'>まだ作品がありません。</div>";
}

function cloudinaryMediaUrl(p){
  var s=String(p&&p.fileUrl||"");
  if(!(s.indexOf("https://res.cloudinary.com/")===0||s.indexOf("http://res.cloudinary.com/")===0))return "";
  if(p.type==="video"&&s.indexOf("/video/upload/")>=0){
    if(s.indexOf("/video/upload/f_mp4,vc_h264/")<0){
      s=s.replace("/video/upload/","/video/upload/f_mp4,vc_h264/");
    }
    // Cloudinaryは拡張子も変換指定として扱えるため、iPad/Safari向けに
    // 必ずMP4として配信させる。
    s=s.replace(/\.(mp4|mov|m4v|webm|avi|mkv)(\?.*)?$/i,".mp4$2");
    if(!/\.mp4(?:\?.*)?$/i.test(s))s+=".mp4";
  }
  return s;
}
function fileUrls(p){
  if(Array.isArray(p.fileUrls)&&p.fileUrls.length)return p.fileUrls;
  if(typeof p.fileUrls==="string"){
    try{var a=JSON.parse(p.fileUrls);if(Array.isArray(a)&&a.length)return a;}catch(e){}
  }
  return p.fileUrl?[p.fileUrl]:[];
}
function mediaUrl(p,index){
  return "/api/posts/"+encodeURIComponent(p.id)+"/file"+(Number(index||0)>0?"?page="+Number(index):"");
}
function thumbnailUrl(p){
  if(p.thumbnailUrl){
    // ライブ配信はアップロード済みのサムネイルURLを直接表示する。
    // 通常作品は既存のプロキシ経由で表示する。
    return p.liveRoom ? String(p.thumbnailUrl) : "/api/posts/"+encodeURIComponent(p.id)+"/thumbnail";
  }
  return p.liveRoom&&p.avatarUrl ? "/api/profile/"+encodeURIComponent(p.author)+"/avatar" : (fileUrls(p).length&&p.type==="image" ? mediaUrl(p,0) : "");
}
function avatarUrl(p){
  return p.avatarUrl ? "/api/profile/"+encodeURIComponent(p.author)+"/avatar" : "";
}

function esc(s){
  return String(s).replace(/[&<>"']/g,function(m){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m];
  });
}

async function openWork(id,type){
  var modal=$("viewerModal"),title=$("viewerTitle"),body=$("viewerBody");
  var p=posts.find(function(x){return String(x.id)===String(id);}); if(!p)return;
  if(p.liveRoom){openLiveViewer(p);return;}
  if(title)title.textContent=p.title;
  var urls=fileUrls(p);
  var url=mediaUrl(p,0);
  viewerPageIndex=0;viewerPageUrls=urls.slice();viewerPageType=type;viewerPagePostId=String(p.id);
  var media=type==="image"
    ? '<div class="pageViewerWrap"><img id="pageViewerImage" class="viewerImage" src="'+url+'" alt=""></div>'
    : type==="manga"
      ? '<div class="pageViewerWrap"><img id="pageViewerImage" class="viewerImage" src="'+url+'" alt=""></div>'
      : type==="video"
        ? '<video class="viewerVideo" controls playsinline webkit-playsinline preload="metadata" poster="'+esc(thumbnailUrl(p))+'" src="'+url+'"></video>'
        : type==="game"
          ? '<iframe class="viewerFrame" id="gameFrame" src="about:blank" allow="fullscreen; autoplay; gamepad; pointer-lock" allowfullscreen></iframe>'
          : '<iframe class="viewerFrame" src="'+url+'" allowfullscreen></iframe>';
  var fullscreenControl='<button type="button" id="viewerFullscreen" class="mediaFullscreen" title="作品を大きく表示" aria-label="作品を大きく表示">⛶</button>';
  var galleryThumbs=(type==="image"||type==="manga")&&urls.length>1
    ? '<div class="galleryThumbs" id="galleryThumbs">'+urls.map(function(_,i){return '<button type="button" class="galleryThumb'+(i===0?' active':'')+'" data-gallery-page="'+i+'"><img src="'+esc(mediaUrl(p,i))+'" alt="'+(i+1)+'ページ目"></button>';}).join("")+'</div>'
    : '';

  var related=posts.filter(function(x){return String(x.id)!==String(id);}).slice(0,8);
  var relatedHtml=related.length?related.map(function(x){
    var thumb=thumbnailUrl(x)
      ? '<img src="'+esc(thumbnailUrl(x))+'" alt="">'
      : (x.fileUrl&&x.type==="image"?'<img src="'+esc(mediaUrl(x))+'" alt="">':'<div class="relatedPlaceholder">'+({video:"🎬",game:"🎮",manga:"📖",image:"🖼️"}[x.type]||"📁")+'</div>');
    return '<button class="relatedCard" type="button" data-related-id="'+esc(x.id)+'" data-related-type="'+esc(x.type)+'">'+thumb+'<span><b>'+esc(x.title)+'</b><small>@'+esc(x.author)+'</small><small>👁 '+Number(x.viewsCount||0)+' 回視聴</small></span></button>';
  }).join(""):"<p class='muted'>他の作品はありません。</p>";

  body.innerHTML=
    '<div class="youtubeViewerLayout">'+
      '<div class="viewerMain">'+
        '<div class="viewerMedia" id="viewerMedia">'+media+fullscreenControl+'</div>'+galleryThumbs+
        '<h1 class="viewerWorkTitle">'+esc(p.title)+'</h1>'+
        '<div class="viewerChannelRow">'+
          (avatarUrl(p)?'<img class="viewerAvatar" src="'+esc(avatarUrl(p))+'" alt="">':'<span class="viewerAvatar viewerAvatarFallback">👤</span>')+
          '<div class="viewerChannelName"><b>@'+esc(p.author)+'</b><small>クリエイター</small></div>'+
          '<button class="viewerSubscribe" id="viewerSubscribe" type="button">＋ フォロー</button><button class="viewerFollowingLink" id="viewerFollowingLink" type="button">フォロー中を見る</button>'+
        '</div>'+
        '<div class="viewerActionRow">'+
          '<button data-react="like">👍 '+Number(p.likes||0)+'</button>'+
          '<button data-react="dislike">👎 '+Number(p.dislikes||0)+'</button>'+
          '<button data-playlist-add="1">📚 プレイリストに追加</button>'+
          '<button data-share="1">↗ 共有</button>'+
          (type==="video" ? '<button data-pip="1">▣ PiP</button><select id="playbackSpeed" class="viewerSpeed" aria-label="再生速度"><option value="0.5">0.5x</option><option value="1" selected>1x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2x</option></select><button data-autoplay="1">自動再生: '+(localStorage.getItem("novaAutoplay")!=="off"?"ON":"OFF")+'</button>' : '')+
          '<span class="viewerStats">👁 '+Number(p.viewsCount||0)+' 回視聴</span>'+
        '</div>'+
        '<div class="viewerDescription"><b>作品について</b><p>'+esc(p.description||"説明はありません。")+'</p></div>'+
        (p.commentsEnabled!==false?
          '<div class="comments youtubeComments"><h2>コメント</h2><div id="commentList">読み込み中…</div><div class="commentForm"><input id="commentInput" maxlength="1000" placeholder="コメントを入力"><button id="commentSend">送信</button></div></div>'
          :'<div class="viewerDescription"><p class="muted">この作品ではコメントが無効です。</p></div>')+
      '</div>'+
      '<aside class="viewerRelated"><h2>おすすめ</h2>'+relatedHtml+'</aside>'+
    '</div>';

  var subscribeButton=$("viewerSubscribe");
  var followingLink=$("viewerFollowingLink");
  async function refreshSubscribeState(){
    if(!subscribeButton||!p.authorId)return;
    try{
      var sd=await api("/api/subscriptions");
      var followed=(sd.channels||[]).some(function(ch){return String(ch.id)===String(p.authorId);});
      subscribeButton.textContent=followed?"✓ フォロー中":"＋ フォロー";
      subscribeButton.classList.toggle("following",followed);
    }catch(e){}
  }
  if(subscribeButton){
    subscribeButton.addEventListener("click",async function(){
      if(!p.authorId)return;
      subscribeButton.disabled=true;
      try{
        var sd=await api("/api/users/"+encodeURIComponent(p.authorId)+"/subscribe",{method:"POST"});
        subscribeButton.textContent=sd.subscribed?"✓ フォロー中":"＋ フォロー";
        subscribeButton.classList.toggle("following",!!sd.subscribed);
      }catch(e){alert("フォローを変更できませんでした: "+e.message);}
      finally{subscribeButton.disabled=false;}
    });
    refreshSubscribeState();
  }
  if(followingLink)followingLink.addEventListener("click",function(){featureOpen("subscriptions");});
  modal.classList.remove("hidden");modal.scrollTop=0;document.body.classList.add("viewerOpen");
  var fullscreenButton=$("viewerFullscreen");
  if(fullscreenButton)fullscreenButton.addEventListener("click",function(e){
    e.preventDefault();e.stopPropagation();
    var viewerModalEl=$("viewerModal");
    var zoomed=viewerModalEl.classList.toggle("workZoomed");
    document.body.classList.toggle("viewerZoomedOpen",zoomed);
    fullscreenButton.textContent=zoomed?"⛶":"⛶";
    fullscreenButton.setAttribute("aria-label",zoomed?"作品を元の大きさに戻す":"作品を大きく表示");
    fullscreenButton.title=zoomed?"作品を元の大きさに戻す":"作品を大きく表示";
  });
  function updateViewerPage(){
    if(!(type==="image"||type==="manga")||!viewerPageUrls.length)return;
    var img=$("pageViewerImage");if(img)img.src=mediaUrl(p,viewerPageIndex);
    document.querySelectorAll("[data-gallery-page]").forEach(function(b){
      b.classList.toggle("active",Number(b.getAttribute("data-gallery-page"))===viewerPageIndex);
    });
  }
  if((type==="image"||type==="manga")&&urls.length>1){
    updateViewerPage();
    if(type==="manga"){
      // 画像漫画なら<img>、PDF漫画ならブラウザ内PDF表示へ自動フォールバック。
      // 既存投稿のMIME不整合でも「本篇が真っ白」にならないようにする。
      var mangaImage=$("pageViewerImage");
      if(mangaImage){
        mangaImage.addEventListener("error",function(){
          var current=mediaUrl(p,viewerPageIndex);
          var iframe=document.createElement("iframe");
          iframe.className="viewerFrame";
          iframe.src=current;
          iframe.setAttribute("title","漫画ページ");
          iframe.setAttribute("allowfullscreen","");
          mangaImage.replaceWith(iframe);
        },{once:true});
      }
    }
    body.querySelectorAll("[data-gallery-page]").forEach(function(b){
      b.addEventListener("click",function(){viewerPageIndex=Number(b.getAttribute("data-gallery-page"))||0;updateViewerPage();});
    });
    var wrap=$("pageViewerImage");
    if(wrap){
      var touchStartX=0;
      wrap.addEventListener("touchstart",function(e){if(e.touches&&e.touches[0])touchStartX=e.touches[0].clientX;},{passive:true});
      wrap.addEventListener("touchend",function(e){
        if(!e.changedTouches||!e.changedTouches[0])return;
        var dx=e.changedTouches[0].clientX-touchStartX;
        if(Math.abs(dx)<45)return;
        if(dx<0&&viewerPageIndex<viewerPageUrls.length-1)viewerPageIndex++;
        if(dx>0&&viewerPageIndex>0)viewerPageIndex--;
        updateViewerPage();
      },{passive:true});
    }
  }

  async function countView(){
    if(viewCountDone)return;
    viewCountDone=true;
    if(viewCountTimer){clearTimeout(viewCountTimer);viewCountTimer=null;}
    try{
      var result=await api("/api/posts/"+encodeURIComponent(id)+"/view",{method:"POST"});
      p.viewsCount=Number(result.count||p.viewsCount||0);
      var stats=body.querySelector(".viewerStats");
      if(stats)stats.textContent="👁 "+p.viewsCount+" 回視聴";
    }catch(e){
      viewCountDone=false;
    }
  }
  if(type==="video"){
    var vv=body.querySelector(".viewerVideo");
    if(vv){
      vv.addEventListener("error",function(){
        var err=vv.error;
        var code=err&&err.code?String(err.code):"unknown";
        vv.insertAdjacentHTML("afterend",'<div class="mediaError">動画を再生できませんでした。もう一度開き直してください。（エラー '+esc(code)+'）</div>');
      },{once:true});
      vv.addEventListener("loadedmetadata",function(){
        var threshold=Math.min(30,Math.max(5,(Number(vv.duration)||60)*0.5));
        vv.addEventListener("timeupdate",function(){
          if(vv.currentTime>=threshold)countView();
        });
      },{once:true});
    }
  }else{
    viewCountTimer=setTimeout(countView,2000);
  }

  if(type==="game"){
    var gf=$("gameFrame");
    if(gf){
      // HTMLゲームをURLへ遷移させず、fetch→srcdocでiframe内に直接描画する。
      // これならContent-Disposition等の影響でHTMLがダウンロードされる経路を完全に避けられる。
      gf.srcdoc="<div style=\"font-family:sans-serif;color:#fff;background:#111;min-height:100vh;padding:24px\">ゲームを読み込んでいます…</div>";
      fetch("/game/"+encodeURIComponent(id)+"?v="+Date.now(),{credentials:"same-origin",cache:"no-store"})
        .then(function(response){
          if(!response.ok) throw new Error("ゲームHTMLを取得できませんでした");
          return response.text();
        })
        .then(function(html){
          if(gf && !gf.isConnected) return;
          if(gf) gf.srcdoc=html;
        })
        .catch(function(error){
          if(gf) gf.srcdoc="<div style=\"font-family:sans-serif;color:#fff;background:#111;min-height:100vh;padding:24px\"><h2>ゲームを読み込めません</h2><p>"+esc(error.message)+"</p></div>";
        });
    }
  }
  try{await api("/api/posts/"+encodeURIComponent(id)+"/history",{method:"POST"});}catch(e){}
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
  var followBtn=body.querySelector(".viewerSubscribe");
  if(followBtn){
    api("/api/channel/"+encodeURIComponent(p.author)).then(function(d){
      followBtn.textContent=d.channel&&d.channel.subscribed?"✓ フォロー中":"＋ フォロー";
    }).catch(function(){});
    followBtn.addEventListener("click",async function(){
      if(!me){show("auth");return;}
      if(!p.authorId)return;
      try{
        var d=await api("/api/users/"+encodeURIComponent(p.authorId)+"/subscribe",{method:"POST"});
        followBtn.textContent=d.subscribed?"✓ フォロー中":"＋ フォロー";
      }catch(e){alert(e.message);}
    });
  }
  var shareBtn=body.querySelector("[data-share]");if(shareBtn)shareBtn.addEventListener("click",async function(){try{await navigator.clipboard.writeText(location.origin+"/?work="+encodeURIComponent(id));shareBtn.textContent="✓ URLをコピー"}catch(e){shareBtn.textContent="共有できませんでした"}});
  var pipBtn=body.querySelector("[data-pip]");if(pipBtn)pipBtn.addEventListener("click",function(){var v=body.querySelector(".viewerVideo");if(v&&v.requestPictureInPicture)v.requestPictureInPicture().catch(()=>{});});
  var speed=body.querySelector("#playbackSpeed"),video=body.querySelector(".viewerVideo");if(speed&&video)speed.onchange=function(){video.playbackRate=Number(speed.value)};
  var autoBtn=body.querySelector("[data-autoplay]");if(autoBtn&&video)autoBtn.onclick=function(){var on=localStorage.getItem("novaAutoplay")!=="off";on=!on;localStorage.setItem("novaAutoplay",on?"on":"off");autoBtn.textContent="自動再生: "+(on?"ON":"OFF")};
  if(video&&localStorage.getItem("novaAutoplay")!=="off")video.addEventListener("ended",function(){var idx=posts.findIndex(function(x){return String(x.id)===String(id)});if(idx>=0&&posts[idx+1])openWork(posts[idx+1].id,posts[idx+1].type)});
  var playlistBtn=body.querySelector("[data-playlist-add]");
  if(playlistBtn)playlistBtn.addEventListener("click",async function(){
    try{
      var d=await api("/api/playlists");
      var names=d.playlists||[];
      if(!names.length){alert("プレイリストがありません。先に「メニュー → プレイリスト」から作成してください。");return;}
      var options=names.map(function(x,i){return (i+1)+": "+x.name;}).join("\n");
      var answer=prompt("追加するプレイリスト番号を入力してください。\n\n"+options);
      if(answer===null)return;
      var n=Number(answer)-1;
      if(!Number.isInteger(n)||!names[n]){alert("番号が正しくありません。");return;}
      await api("/api/playlists/"+encodeURIComponent(names[n].id)+"/items",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({postId:id})});
      playlistBtn.textContent="✓ プレイリストに追加済み";
    }catch(e){alert("プレイリストに追加できませんでした: "+e.message);}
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
  try{
    var d=await api("/api/posts/"+encodeURIComponent(id)+"/comments");
    box.innerHTML=d.comments.length?d.comments.map(function(x){
      var avatar=x.avatarUrl?'<img class="commentAvatar" src="/api/profile/'+encodeURIComponent(x.username)+'/avatar" alt="">':'<span class="commentAvatar commentAvatarFallback">👤</span>';
      var del=me&&String(x.userId)===String(me.id)?'<button type="button" class="commentDelete" data-comment-delete="'+esc(x.id)+'">削除</button>':'';
      return '<div class="comment"><div class="commentHeader">'+avatar+'<b>'+esc(x.username)+'</b>'+del+'</div><p>'+esc(x.body)+'</p></div>';
    }).join(""):"<p class='muted'>まだコメントはありません。</p>";
    box.querySelectorAll("[data-comment-delete]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        if(!confirm("このコメントを削除しますか？"))return;
        btn.disabled=true;
        try{await api("/api/posts/"+encodeURIComponent(id)+"/comments/"+encodeURIComponent(btn.dataset.commentDelete),{method:"DELETE"});await loadComments(id);}
        catch(e){alert("コメントを削除できませんでした: "+e.message);btn.disabled=false;}
      });
    });
  }catch(e){box.textContent=e.message;}
}

function closeWork(){
  if(viewCountTimer){clearTimeout(viewCountTimer);viewCountTimer=null;}
  viewCountDone=false;
  $("viewerModal").classList.add("hidden");
  $("viewerModal").classList.remove("workZoomed");
  $("viewerBody").innerHTML="";
  document.body.classList.remove("viewerOpen","viewerZoomedOpen");
}
function updateFileName(){
  var input=$("file"),name=$("fileName"),hint=$("fileHint");
  var files=input.files?Array.from(input.files):[];
  if(!files.length){name.textContent="＋ ファイルを選択";if(hint)hint.textContent="作品ファイルをアップロード";return;}
  name.textContent=files.length===1?"✓ "+files[0].name:"✓ "+files.length+"個のファイルを選択";
  if(hint)hint.textContent=files.length>1?"選択した順番で表示されます":"作品ファイルをアップロード";
}

async function post(){
  var msg=$("postmsg"),btn=$("postSubmit");
  if(!me){show("auth");return;}

  var title=$("title").value.trim();
  var type=$("type").value;
  var selectedFiles=Array.from($("file").files||[]);
  var file=selectedFiles[0];
  if(selectedFiles.length>1&&selectedFiles.some(function(f){return f.webkitRelativePath;})){
    selectedFiles.sort(function(a,b){return String(a.webkitRelativePath||a.name).localeCompare(String(b.webkitRelativePath||b.name),undefined,{numeric:true,sensitivity:"base"});});
    file=selectedFiles[0];
  }

  if(!title){msg.textContent="作品タイトルを入力してください";$("title").focus();return;}
  if(!file){msg.textContent="公開する作品ファイルを選択してください";return;}

  var fd=new FormData();
  fd.append("title",title);fd.append("type",type);fd.append("description",$("desc").value);
  selectedFiles.forEach(function(f){fd.append("file",f);});
  fd.append("commentsEnabled",$("commentsEnabled").checked?"true":"false");
  fd.append("visibility",$("visibility").value||"public");
  fd.append("scheduledAt",$("scheduledAt").value?new Date($("scheduledAt").value).toISOString():"");
  fd.append("subtitleUrl",$("subtitleUrl").value.trim());
  fd.append("transcript",$("transcript").value);
  var chapterValue=$("chapters").value.trim();
  if(chapterValue){try{var chapterData=JSON.parse(chapterValue);if(Array.isArray(chapterData))fd.append("chapters",JSON.stringify(chapterData));}catch(e){msg.textContent="チャプターのJSON形式が正しくありません";return;}}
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
    $("visibility").value="public";$("scheduledAt").value="";$("chapters").value="";$("subtitleUrl").value="";$("transcript").value="";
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
    var p=(await api("/api/admin/posts")).posts||[];
    var reports=(await api("/api/bug-reports")).reports||[];

    var statLabels={users:"ユーザー",posts:"作品",comments:"コメント",views:"総再生数",subscriptions:"フォロー",reports:"通報"};
    $("stats").innerHTML=Object.keys(s).map(function(k){
      return '<div class="adminStatCard"><span>'+esc(statLabels[k]||k)+'</span><strong>'+Number(s[k]||0).toLocaleString()+'</strong></div>';
    }).join("")||'<div class="adminEmpty">統計情報がありません。</div>';

    try{
      var storage=await api("/api/admin/storage");
      $("adminStorageRemaining").textContent=formatBytes(storage.remainingBytes)+" 残り";
      $("adminStorageTotal").textContent="/ "+formatBytes(storage.quotaBytes);
      $("adminStorageMeta").textContent=formatBytes(storage.usedBytes)+" 使用中 ・ "+storage.files.toLocaleString()+" ファイル ・ "+storage.usedPercent.toFixed(1)+"%";
      $("adminStorageBarFill").style.width=storage.usedPercent+"%";
    }catch(e){
      $("adminStorageRemaining").textContent="取得失敗";
      $("adminStorageTotal").textContent="";
      $("adminStorageMeta").textContent=e.message;
      $("adminStorageBarFill").style.width="0%";
    }

    var notifyTarget=$("adminNotifyTarget"),notifyUserWrap=$("adminNotifyUserWrap"),notifyUser=$("adminNotifyUser"),notifyTitle=$("adminNotifyTitle"),notifyBody=$("adminNotifyBody"),notifySend=$("adminNotifySend"),notifyMsg=$("adminNotifyMsg");
    if(notifyTarget){
      notifyTarget.onchange=function(){if(notifyUserWrap)notifyUserWrap.classList.toggle("hidden",notifyTarget.value!=="user");};
    }
    if(notifySend){
      notifySend.onclick=async function(){
        var target=notifyTarget?notifyTarget.value:"all";
        var user=notifyUser?notifyUser.value.trim():"";
        var title=notifyTitle?notifyTitle.value.trim():"";
        var body=notifyBody?notifyBody.value.trim():"";
        if(!title||!body){if(notifyMsg)notifyMsg.textContent="タイトルと本文を入力してください。";return;}
        if(target==="user"&&!user){if(notifyMsg)notifyMsg.textContent="送信先のユーザー名またはIDを入力してください。";return;}
        try{
          notifySend.disabled=true;if(notifyMsg)notifyMsg.textContent="送信中…";
          var result=await api("/api/admin/notifications",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({target,user,title,body})});
          if(notifyMsg)notifyMsg.textContent=(result.count||0)+"人に通知を送信しました。";
          if(notifyTitle)notifyTitle.value="";if(notifyBody)notifyBody.value="";
        }catch(e){if(notifyMsg)notifyMsg.textContent="送信できませんでした: "+e.message;}
        finally{notifySend.disabled=false;}
      };
    }

    var allAdminUsers=u.users||[];
    var searchInput=$("adminUserSearchInput");
    function renderAdminUsers(){
      var query=String(searchInput?searchInput.value:"").trim().toLowerCase();
      var filtered=allAdminUsers.filter(function(x){
        if(!query)return true;
        return String(x.username||"").toLowerCase().indexOf(query)>=0
          || String(x.id||"").toLowerCase().indexOf(query)>=0;
      });
      $("adminUserCount").textContent=(query?filtered.length+"人 / "+allAdminUsers.length+"人":allAdminUsers.length+"人");
      $("users").innerHTML=filtered.map(function(x){
      var role=String(x.role||"viewer");
      var roleLabel=String(x.roleLabel||({superadmin:"SUPER ADMIN",creator:"CREATOR",viewer:"VIEWER"}[role]||"VIEWER"));
      var options=["superadmin","creator","viewer"].map(function(r){
        var label={superadmin:"SUPER ADMIN",creator:"CREATOR",viewer:"VIEWER"}[r];
        var disabled=(x.id===me.id&&r!=="superadmin");
        return '<option value="'+r+'" '+(role===r?"selected":"")+(disabled?" disabled":"")+'>'+label+'</option>';
      }).join("");
      var banButton=x.banned
        ? '<button type="button" class="adminAction" data-unban-user="'+esc(x.id)+'">BAN解除</button>'
        : (x.id===me.id ? '<span class="adminSelf">自分のアカウント</span>' : '<button type="button" class="adminAction danger" data-ban-user="'+esc(x.id)+'">アカウントBAN</button>');
      var adminAvatar=x.avatarUrl
        ? '<img class="adminUserAvatar" src="/api/profile/'+encodeURIComponent(x.username)+'/avatar" alt="">'
        : '<span class="adminUserAvatar adminUserAvatarFallback">👤</span>';
      return '<article class="adminUserCard"><div class="adminUserTop"><div class="adminUserIdentity">'+adminAvatar+'<div><div class="adminUserName">'+esc(x.username)+'</div><div class="adminUserMeta">'+esc(roleLabel)+' ・ '+(x.banned?"🚫 BAN中":"● ACTIVE")+'</div></div></div><span class="adminUserId">ID: '+esc(x.id)+'</span></div><div class="adminPermTitle">ロール</div><select class="adminRoleSelect" data-role-user="'+esc(x.id)+'">'+options+'</select><div class="adminUserActions"><button type="button" class="adminAction primaryAction" data-save-role="'+esc(x.id)+'">ロールを保存</button>'+banButton+'</div>'+(x.banned&&x.banReason?'<div class="adminBanReason">BAN理由：'+esc(x.banReason)+'</div>':'')+'</article>';
    }).join("")||(query?'<div class="adminEmpty">「'+esc(query)+'」に一致するユーザーがいません。</div>':'<div class="adminEmpty">ユーザーがいません。</div>');
    }

    if(searchInput){
      searchInput.oninput=renderAdminUsers;
    }
    renderAdminUsers();

    var adminPostSearch=$("adminPostSearch"),adminPostType=$("adminPostType"),adminPostVisibility=$("adminPostVisibility"),adminPostSort=$("adminPostSort");
    function renderAdminPosts(){
      var q=String(adminPostSearch?.value||"").trim().toLowerCase();
      var type=String(adminPostType?.value||"");
      var visibility=String(adminPostVisibility?.value||"");
      var sort=String(adminPostSort?.value||"new");
      var list=p.filter(function(x){
        var hit=!q||String(x.title||"").toLowerCase().includes(q)||String(x.author||"").toLowerCase().includes(q)||String(x.id||"").toLowerCase().includes(q);
        return hit&&(!type||x.type===type)&&(!visibility||String(x.visibility||"public")===visibility);
      }).sort(function(a,b){
        if(sort==="old")return String(a.createdAt||"").localeCompare(String(b.createdAt||""));
        if(sort==="views")return Number(b.viewsCount||0)-Number(a.viewsCount||0);
        if(sort==="title")return String(a.title||"").localeCompare(String(b.title||""),"ja");
        return String(b.createdAt||"").localeCompare(String(a.createdAt||""));
      });
      $("adminPostCount").textContent=list.length+"件 / 全"+p.length+"件";
      $("adminPosts").innerHTML=list.map(function(x){
        var thumb=x.thumbnailUrl||((x.fileUrls&&x.fileUrls[0])||x.fileUrl)||"";
        var vis={public:"公開",unlisted:"限定公開",private:"非公開"}[x.visibility||"public"]||"公開";
        var image=thumb?'<img class="adminPostThumb" src="'+esc(thumb)+'" alt="">':'<div class="adminPostThumb adminPostThumbEmpty">'+({video:"🎬",game:"🎮",manga:"📖",image:"🖼️"}[x.type]||"作品")+'</div>';
        return '<article class="adminPostRow adminPostManageRow">'+image+'<div class="adminPostMain"><div class="adminPostTitle">'+esc(x.title)+'</div><div class="adminPostMeta">'+esc(x.author||"不明")+' ・ '+esc(x.type||"")+ ' ・ '+vis+' ・ 👁 '+Number(x.viewsCount||0).toLocaleString()+'</div><div class="adminPostId">ID: '+esc(x.id)+'</div></div><div class="adminPostManageActions"><button type="button" class="adminAction" data-admin-open="'+esc(x.id)+'">開く</button><button type="button" class="adminAction danger" data-delete="'+esc(x.id)+'">削除</button></div></article>';
      }).join("")||'<div class="adminEmpty">条件に一致する作品がありません。</div>';
      document.querySelectorAll("[data-delete]").forEach(function(btn){btn.addEventListener("click",function(){del(btn.getAttribute("data-delete"));});});
      document.querySelectorAll("[data-admin-open]").forEach(function(btn){btn.addEventListener("click",function(){var x=p.find(function(v){return String(v.id)===String(btn.getAttribute("data-admin-open"));});if(x)openViewer(x.id);});});
    }
    [adminPostSearch,adminPostType,adminPostVisibility,adminPostSort].forEach(function(el){if(el)el.addEventListener("input",renderAdminPosts);if(el)el.addEventListener("change",renderAdminPosts);});
    renderAdminPosts();

    function renderAdminReports(){
      var list=reports;
      $("adminReportCount").textContent=list.length+"件";
      $("adminReports").innerHTML=list.map(function(x){
        var statusLabel={open:"未対応",checking:"確認中",resolved:"対応済み"}[x.status]||"未対応";
        var statusOptions=["open","checking","resolved"].map(function(s){
          var label={open:"未対応",checking:"確認中",resolved:"対応済み"}[s];
          return '<option value="'+s+'" '+(x.status===s?"selected":"")+'>'+label+'</option>';
        }).join("");
        var shot=x.screenshotUrl?'<a class="adminReportImageLink" href="'+esc(x.screenshotUrl)+'" target="_blank" rel="noopener">スクリーンショットを見る</a>':"";
        return '<article class="adminReportCard"><div class="adminReportTop"><div><div class="adminReportTitle">'+esc(x.title)+'</div><div class="adminReportMeta">'+esc(x.username||"ゲスト")+' ・ '+esc(x.pageName||"ページ不明")+' ・ '+esc(x.createdAt||"")+'</div></div><span class="adminReportStatus">'+statusLabel+'</span></div><p class="adminReportBody">'+esc(x.description)+'</p><div class="adminReportMeta">端末: '+esc(x.device||"不明")+' ・ ブラウザ: '+esc(x.browser||"不明")+'</div><div class="adminReportMeta">発生ページ: '+esc(x.pageUrl||"")+'</div>'+shot+'<div class="adminReportActions"><select data-report-status="'+esc(x.id)+'">'+statusOptions+'</select><button type="button" class="adminAction primaryAction" data-report-save="'+esc(x.id)+'">状態を保存</button><button type="button" class="adminAction danger" data-report-delete="'+esc(x.id)+'">削除</button></div></article>';
      }).join("")||'<div class="adminEmpty">不具合・バグ報告はありません。</div>';
    }
    renderAdminReports();
    document.querySelectorAll("[data-report-delete]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        var rid=btn.getAttribute("data-report-delete");
        if(!confirm("この通報を削除しますか？"))return;
        try{btn.disabled=true;await api("/api/bug-reports/"+encodeURIComponent(rid),{method:"DELETE"});var rr=await api("/api/bug-reports");reports=rr.reports||[];renderAdminReports();}catch(e){alert(e.message);}finally{btn.disabled=false;}
      });
    });
    document.querySelectorAll("[data-report-save]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        var rid=btn.getAttribute("data-report-save");
        var select=document.querySelector('[data-report-status="'+rid+'"]');
        try{
          btn.disabled=true;
          await api("/api/bug-reports/"+encodeURIComponent(rid),{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:select?select.value:"open"})});
          var rr=await api("/api/bug-reports");reports=rr.reports||[];renderAdminReports();
        }catch(e){alert(e.message);}finally{btn.disabled=false;}
      });
    });

    document.querySelectorAll("[data-save-role]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        var uid=btn.getAttribute("data-save-role");
        var select=document.querySelector('[data-role-user="'+uid+'"]');
        try{
          btn.disabled=true;
          await api("/api/admin/users/"+encodeURIComponent(uid)+"/role",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({role:select?select.value:"viewer"})});
          await adminLoad();
        }catch(e){alert(e.message);}finally{btn.disabled=false;}
      });
    });
    document.querySelectorAll("[data-ban-user]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        var uid=btn.getAttribute("data-ban-user"),reason=prompt("BAN理由（任意）","")||"";
        if(!confirm("このアカウントをBANしますか？"))return;
        try{await api("/api/admin/users/"+encodeURIComponent(uid)+"/ban",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason:reason})});await adminLoad();}catch(e){alert(e.message);}
      });
    });
    document.querySelectorAll("[data-unban-user]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        try{await api("/api/admin/users/"+encodeURIComponent(btn.getAttribute("data-unban-user"))+"/unban",{method:"POST"});await adminLoad();}catch(e){alert(e.message);}
      });
    });
    document.querySelectorAll("[data-admin-jump]").forEach(function(btn){
      btn.onclick=function(){var target=$(btn.getAttribute("data-admin-jump"));if(target)target.scrollIntoView({behavior:"smooth",block:"start"});};
    });
  }catch(e){
    console.error(e);
    if($("stats"))$("stats").innerHTML='<div class="adminError">管理データを取得できませんでした：'+esc(e.message)+'</div>';
  }
}

async function del(id){
  if(!confirm("削除しますか？"))return;
  await api("/api/admin/posts/"+encodeURIComponent(id),{method:"DELETE"});
  await load();await adminLoad();
}

function initBugReportForm(){
  var title=$("bugReportTitle"),desc=$("bugReportDescription"),file=$("bugReportScreenshot"),name=$("bugReportFileName"),msg=$("bugReportMsg"),btn=$("bugReportSubmit"),page=$("bugReportPageName");
  if(page)page.textContent=document.title||"NOVA HUB";
  if(file&&name&&!file.dataset.bound){file.dataset.bound="1";file.onchange=function(){name.textContent=file.files&&file.files[0]?file.files[0].name:"画像を選択していません";};}
  if(btn&&!btn.dataset.bound){btn.dataset.bound="1";btn.onclick=async function(){
    if(!title.value.trim()||!desc.value.trim()){msg.textContent="件名と不具合の内容を入力してください。";return;}
    btn.disabled=true;msg.textContent="送信中…";
    try{
      var fd=new FormData();
      fd.append("title",title.value.trim());
      fd.append("description",desc.value.trim());
      fd.append("pageUrl",location.href);
      fd.append("pageName",document.title||"NOVA HUB");
      fd.append("device",navigator.platform||"");
      fd.append("browser",navigator.userAgent||"");
      if(file&&file.files&&file.files[0])fd.append("screenshot",file.files[0]);
      await api("/api/bug-reports",{method:"POST",body:fd});
      title.value="";desc.value="";if(file)file.value="";if(name)name.textContent="画像を選択していません";
      msg.textContent="不具合・バグ報告を送信しました。ありがとうございます。";
    }catch(e){msg.textContent="送信できませんでした: "+e.message;}
    finally{btn.disabled=false;}
  };}
}

document.addEventListener("DOMContentLoaded",function(){
  var menuButton=document.querySelector(".menuBtn");
  if(menuButton)menuButton.addEventListener("click",function(){$("sideMenu").classList.remove("hidden");});
  if($("sideMenuClose"))$("sideMenuClose").addEventListener("click",closeMenu);
  if($("sideMenuBackdrop"))$("sideMenuBackdrop").addEventListener("click",closeMenu);
  document.querySelectorAll("[data-feature]").forEach(function(b){b.addEventListener("click",function(){featureOpen(b.getAttribute("data-feature"));});});
  document.querySelectorAll("[data-menu]").forEach(function(b){b.addEventListener("click",async function(){
    var action=b.getAttribute("data-menu");
    if(action==="logout"){await api("/api/logout",{method:"POST"});me=null;update();closeMenu();show("auth");return;}
    show(action);
  });});
  update();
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
  $("editPostSave").addEventListener("click",function(e){e.preventDefault();saveEditPost();});
  $("editPostClose").addEventListener("click",closeEditPost);
  $("editPostCancel").addEventListener("click",closeEditPost);
  $("editPostBackdrop").addEventListener("click",closeEditPost);
  $("editFile").addEventListener("change",function(){var n=$("editFile").files.length;$("editFileName").textContent=n?(n+"個のファイルを選択"):"作品ファイルを変更しない";});
  $("editThumbnail").addEventListener("change",function(){var f=$("editThumbnail").files[0];$("editThumbnailName").textContent=f?"✓ "+f.name:"サムネイルを変更しない";});
  $("profileSubmit").addEventListener("click",saveProfile);
  $("avatar").addEventListener("change",function(){
    var f=$("avatar").files[0];
    $("avatarName").textContent=f?"✓ "+f.name:"アイコン画像を選択";
    if(f){$("avatarPreview").src=URL.createObjectURL(f);$("avatarPreview").classList.add("hasImage");}
  });
  $("thumbnail").addEventListener("change",function(){var f=$("thumbnail").files[0];$("thumbnailName").textContent=f?"✓ "+f.name:"＋ サムネイル画像を選択";});
  $("file").addEventListener("change",function(){updateFileName();var f=$("file").files[0];if(f&&$("type").value==="video"){var u=URL.createObjectURL(f);$("thumbVideo").src=u;$("videoThumbBox").classList.remove("hidden");}else if($("type").value!=="video"){$("videoThumbBox").classList.add("hidden");}});
  if($("folderPick"))$("folderPick").addEventListener("click",function(){var input=$("file");input.multiple=true;input.setAttribute("webkitdirectory","");input.setAttribute("directory","");input.click();});
  $("type").addEventListener("change",function(){var input=$("file");var multi=$("type").value==="image"||$("type").value==="manga";input.multiple=multi;input.removeAttribute("webkitdirectory");input.removeAttribute("directory");var hint=$("fileHint");if(hint)hint.textContent=multi?"複数選択・フォルダー選択ができます":"作品ファイルをアップロード";var fh=$("folderHint");if(fh)fh.textContent=multi?"フォルダー内の画像をまとめて1作品として投稿できます。":"フォルダー投稿は漫画・画像で利用できます。";var f=$("file").files[0];if($("type").value==="video"&&f){$("thumbVideo").src=URL.createObjectURL(f);$("videoThumbBox").classList.remove("hidden");}else $("videoThumbBox").classList.add("hidden");});
  $("captureThumb").addEventListener("click",function(){var v=$("thumbVideo"),c=$("thumbCanvas");if(!v.videoWidth)return; c.width=v.videoWidth;c.height=v.videoHeight;c.getContext("2d").drawImage(v,0,0);c.dataset.ready="1";$("thumbStatus").textContent="✓ 現在の場面をサムネイルに設定しました";});
  $("authSubmit").addEventListener("click",doAuth);
  $("authToggle").addEventListener("click",toggleAuth);
  $("postSubmit").addEventListener("click",function(e){e.preventDefault();post();});
  $("file").multiple=($("type").value==="image"||$("type").value==="manga");
  $("q").addEventListener("input",render);
  $("posts").addEventListener("click",function(e){
    var b=e.target.closest(".postCard");
    if(b)openWork(b.getAttribute("data-open-id"),b.getAttribute("data-open-type"));
  });
  $("posts").addEventListener("keydown",function(e){
    if(e.key!=="Enter"&&e.key!==" ")return;
    var b=e.target.closest(".postCard");
    if(b){e.preventDefault();openWork(b.getAttribute("data-open-id"),b.getAttribute("data-open-type"));}
  });

  $("viewerBack").addEventListener("click",closeWork);
  
  $("viewerModal").addEventListener("click",function(e){if(e.target===$("viewerModal"))closeWork();});
  document.addEventListener("keydown",function(e){
    if(e.key==="Escape"){closeWork();return;}
    var modal=$("viewerModal");
    if(!modal||modal.classList.contains("hidden"))return;
    if(!(viewerPageType==="image"||viewerPageType==="manga")||viewerPageUrls.length<2)return;

    var key=e.key;
    var next=(key==="Enter"||e.code==="Enter"||e.code==="NumpadEnter");
    var prev=(key==="Backspace"||e.code==="Backspace");

    if(!next&&!prev)return;

    // 作品ビューアーを開いている間は、PCのEnter/Backspaceをページ操作専用にする。
    e.preventDefault();
    e.stopPropagation();

    if(next && viewerPageIndex<viewerPageUrls.length-1){
      viewerPageIndex++;
      var vp=posts.find(function(x){return String(x.id)===String(viewerPagePostId);});
      if(vp){
        var vi=$("pageViewerImage");
        if(vi)vi.src=mediaUrl(vp,viewerPageIndex);
        document.querySelectorAll("[data-gallery-page]").forEach(function(b){
          b.classList.toggle("active",Number(b.getAttribute("data-gallery-page"))===viewerPageIndex);
        });
      }
    }else if(prev && viewerPageIndex>0){
      viewerPageIndex--;
      var vp2=posts.find(function(x){return String(x.id)===String(viewerPagePostId);});
      if(vp2){
        var vi2=$("pageViewerImage");
        if(vi2)vi2.src=mediaUrl(vp2,viewerPageIndex);
        document.querySelectorAll("[data-gallery-page]").forEach(function(b){
          b.classList.toggle("active",Number(b.getAttribute("data-gallery-page"))===viewerPageIndex);
        });
      }
    }
  });
  loadMe().then(async function(){
    show(me?"home":"auth");
    if(me){
      await load();
      loadProfile();
      var sharedWork=new URLSearchParams(location.search).get("work");
      if(sharedWork){
        var shared=posts.find(function(x){return String(x.id)===String(sharedWork);});
        if(shared)openWork(shared.id,shared.type);
      }
    }
  });
});

async function loadProfile(){
  if(!me)return;
  try{
    var d=await api("/api/profile/"+encodeURIComponent(me.username));
    $("bio").value=d.profile.bio||"";
    var preview=$("avatarPreview");
    if(preview){
      preview.src=d.profile.avatarUrl?"/api/profile/"+encodeURIComponent(me.username)+"/avatar":"";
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
      $("avatarPreview").src="/api/profile/"+encodeURIComponent(me.username)+"/avatar";
      $("avatarPreview").classList.add("hasImage");
      if(me){me.avatarUrl=d.avatarUrl;update();}
    }
    $("avatar").value="";
    $("avatarName").textContent="アイコン画像を選択";
    msg.textContent="保存しました！";
    await load();
  }catch(e){msg.textContent="保存できませんでした: "+e.message;}
}


/* ===== NOVA HUB: YouTube-like feature pack ===== */
let featureBox=null;
function ensureFeatureBox(){
  if(featureBox)return featureBox;
  featureBox=document.createElement("section");
  featureBox.id="featureBox";
  featureBox.className="card featureBox hidden";
  featureBox.innerHTML='<div class="featureHead"><button id="featureBack" type="button">‹ 戻る</button><h2 id="featureTitle">機能</h2></div><div id="featureContent"></div>';
  document.querySelector(".appLayout main").appendChild(featureBox);
  $("featureBack").addEventListener("click",function(){featureBox.classList.add("hidden");show("home");});
  return featureBox;
}
function feature(title,html){
  closeWork();
  var b=ensureFeatureBox();$("featureTitle").textContent=title;$("featureContent").innerHTML=html;
  ["home","authPage","create","manage","profile","admin","bugReport"].forEach(function(x){if($(x))$(x).classList.add("hidden")});
  b.classList.remove("hidden");closeMenu();return b;
}
async function featureOpen(kind){
  if(!me){show("auth");return;}
  if(kind==="live" && !me){show("auth");return;}
  if(kind==="notifications"){
    var b=feature("通知","<p class='muted'>チャンネル登録やライブ開始などの通知。</p><div id='featureList'>読み込み中…</div>");
    try{var d=await api("/api/notifications");$("featureList").innerHTML=d.notifications.length?d.notifications.map(function(n){return "<div class='featureItem'><b>"+esc(n.title)+"</b><p>"+esc(n.body)+"</p><small>"+esc(n.createdAt||"")+"</small></div>"}).join(""):"<p class='muted'>通知はありません。</p>";await api("/api/notifications/read",{method:"POST"});}catch(e){$("featureList").textContent=e.message}
  }else if(kind==="subscriptions"){
    var b=feature("フォロー中","<div id='featureList'>読み込み中…</div>");
    try{
      var d=await api("/api/subscriptions");
      $("featureList").innerHTML=d.channels.length?d.channels.map(function(ch){
        return "<div class='featureItem subscriptionRow'><div class='subscriptionUser'>"+(ch.avatarUrl?"<img class='avatarMini' src='/api/profile/"+encodeURIComponent(ch.username)+"/avatar' alt=''>":"👤")+"<b>@"+esc(ch.username)+"</b></div><button type='button' data-unfollow='"+esc(ch.id)+"'>フォロー解除</button></div>";
      }).join(""):"<p class='muted'>まだフォローしている作者はいません。</p>";
      $("featureList").querySelectorAll("[data-unfollow]").forEach(function(btn){
        btn.onclick=async function(){
          try{await api("/api/users/"+encodeURIComponent(btn.dataset.unfollow)+"/subscribe",{method:"POST"});featureOpen("subscriptions");}
          catch(e){alert("フォローを解除できませんでした: "+e.message);}
        };
      });
    }catch(e){$("featureList").textContent="フォロー一覧を取得できませんでした: "+e.message;}
  }else if(kind==="history"){
    var b=feature("再生履歴","<div class='featureActions'><button id='clearHistory'>履歴をすべて削除</button></div><div id='featureList'>読み込み中…</div>");
    try{var d=await api("/api/history");$("featureList").innerHTML=d.posts.length?d.posts.map(function(p){return "<button class='featurePost' data-fid='"+esc(p.id)+"' data-ftype='"+esc(p.type)+"'><b>"+esc(p.title)+"</b><small>@"+esc(p.author)+"　👁 "+Number(p.viewsCount||0)+"</small></button>"}).join(""):"<p class='muted'>再生履歴はありません。</p>";$("featureList").querySelectorAll("[data-fid]").forEach(function(x){x.onclick=function(){openWork(x.dataset.fid,x.dataset.ftype);}});$("clearHistory").onclick=async function(){await api("/api/history",{method:"DELETE"});featureOpen("history")}}catch(e){$("featureList").textContent=e.message}
  }else if(kind==="playlists"){
    var b=feature("プレイリスト","<div class='featureActions'><input id='playlistName' placeholder='新しいプレイリスト名'><button id='playlistCreate'>作成</button></div><div id='featureList'>読み込み中…</div>");
    try{
      var d=await api("/api/playlists");
      $("featureList").innerHTML=d.playlists.length?d.playlists.map(function(p){
        return "<div class='featureItem playlistRow'><div><b>"+esc(p.name)+"</b></div><div class='featureActions'><button type='button' data-pid='"+esc(p.id)+"'>開く</button><button type='button' data-edit-playlist='"+esc(p.id)+"' data-edit-name='"+esc(p.name)+"'>編集</button><button type='button' data-delete-playlist='"+esc(p.id)+"'>削除</button></div></div>";
      }).join(""):"<p class='muted'>プレイリストはありません。</p>";
      $("featureList").querySelectorAll("[data-edit-playlist]").forEach(function(btn){
        btn.onclick=async function(){
          var name=prompt("プレイリスト名を編集",btn.dataset.editName||"");
          if(name===null)return;
          name=name.trim();
          if(!name)return;
          try{
            await api("/api/playlists/"+encodeURIComponent(btn.dataset.editPlaylist),{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name})});
            featureOpen("playlists");
          }catch(e){alert("編集できませんでした: "+e.message);}
        };
      });
      $("featureList").querySelectorAll("[data-delete-playlist]").forEach(function(btn){
        btn.onclick=async function(){
          if(!confirm("このプレイリストを削除しますか？"))return;
          try{
            await api("/api/playlists/"+encodeURIComponent(btn.dataset.deletePlaylist),{method:"DELETE"});
            featureOpen("playlists");
          }catch(e){alert("削除できませんでした: "+e.message);}
        };
      });
      $("playlistCreate").onclick=async function(){
        var n=$("playlistName").value.trim();if(!n)return;
        await api("/api/playlists",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:n,isPublic:false})});
        featureOpen("playlists");
      };
      $("featureList").querySelectorAll("[data-pid]").forEach(function(btn){
        btn.onclick=async function(){
          try{
            var d=await api("/api/playlists/"+encodeURIComponent(btn.dataset.pid));
            $("featureList").innerHTML=d.posts.length?d.posts.map(function(p){
              return "<div class='featureItem'><button type='button' class='featurePost' data-pidwork='"+esc(p.id)+"' data-pidtype='"+esc(p.type)+"'><b>"+esc(p.title)+"</b><small>@"+esc(p.author)+"　👁 "+Number(p.viewsCount||0)+"</small></button><button type='button' data-remove-playlist='"+esc(btn.dataset.pid)+"' data-remove-post='"+esc(p.id)+"'>削除</button></div>";
            }).join(""):"<p class='muted'>このプレイリストは空です。</p>";
            $("featureList").querySelectorAll("[data-pidwork]").forEach(function(x){
              x.onclick=function(){openWork(x.dataset.pidwork,x.dataset.pidtype);};
            });
            $("featureList").querySelectorAll("[data-remove-playlist]").forEach(function(x){
              x.onclick=async function(){
                try{
                  await api("/api/playlists/"+encodeURIComponent(x.dataset.removePlaylist)+"/items/"+encodeURIComponent(x.dataset.removePost),{method:"DELETE"});
                  btn.click();
                }catch(e){alert("削除できませんでした: "+e.message);}
              };
            });
          }catch(e){$("featureList").textContent=e.message;}
        };
      });
    }catch(e){$("featureList").textContent=e.message;}
  }else if(kind==="community"){
    var b=feature("コミュニティ","<textarea id='communityBody' maxlength='2000' placeholder='コミュニティ投稿を書く'></textarea><input id='poll1' placeholder='投票項目1（任意）'><input id='poll2' placeholder='投票項目2（任意）'><button id='communitySend' class='primary'>投稿</button><hr><div id='featureList'>読み込み中…</div>");
    try{var d=await api("/api/community");$("featureList").innerHTML=d.posts.length?d.posts.map(function(p){return "<div class='featureItem'><b>@"+esc(p.username)+"</b><p>"+esc(p.body)+"</p>"+(p.options&&p.options!=="[]"? "<small>投票: "+esc(p.options)+"</small>":"")+"</div>"}).join(""):"<p class='muted'>まだ投稿がありません。</p>"}catch(e){$("featureList").textContent=e.message}
    $("communitySend").onclick=async function(){var opts=[$("poll1").value,$("poll2").value].filter(Boolean);await api("/api/community",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({body:$("communityBody").value,options:opts})});featureOpen("community")}
  }else if(kind==="live"||kind==="liveStart"){
    var canLiveStart=!!(me&&["superadmin","creator"].includes(me.role));
    if(kind==="liveStart"&&!canLiveStart){show("home");return;}
    if(kind==="live"){
      feature("ライブ配信",'<div class="liveBrowse"><div class="liveBrowseHead"><div class="eyebrow">LIVE</div><h3>🔴 配信中のライブ</h3><p class="muted">現在配信中のライブを選択して視聴できます。</p></div><div id="activeLives">読み込み中…</div></div>');
    }else{
      feature("ライブ配信を始める",'<div class="liveSetup"><div class="eyebrow">GO LIVE</div><h3>ライブ配信を設定</h3><p class="muted">YouTubeのライブ配信のように、配信前にタイトル・説明・サムネイル・配信方法を設定します。</p><label>配信タイトル<input id="liveTitle" maxlength="120" placeholder="配信タイトル"></label><label>説明<textarea id="liveDesc" maxlength="2000" placeholder="配信について"></textarea></label><label class="liveThumbPicker"><span>🖼️ 配信サムネイル（任意）</span><input id="liveThumbnail" type="file" accept="image/*"><small>設定しない場合はプレイヤーのアイコンがサムネイルになります。</small></label><div class="liveSetupBlock"><strong>配信方法</strong><p class="muted">カメラまたは画面共有を選択できます。配信開始後も切り替えられます。</p><div class="liveModeRow"><button id="liveCameraMode" type="button" class="liveMode active">📷 カメラ</button><button id="liveScreenMode" type="button" class="liveMode">🖥️ 画面共有</button><button id="liveBothMode" type="button" class="liveMode">🖥️＋📷 両方</button></div><div id="liveDeviceRow" class="liveDeviceRow"><label>カメラ<select id="liveCameraDevice"><option value="">自動選択</option></select></label><button id="liveRefreshDevices" type="button" class="ghost">🔄 カメラ更新</button></div></div><button id="liveStart" class="primary">🔴 配信を開始</button><p id="liveMsg"></p></div>');
      $("liveStart").onclick=startLive;
      $("liveCameraMode").onclick=function(){liveCaptureMode="camera";$("liveCameraMode").classList.add("active");$("liveScreenMode").classList.remove("active");$("liveBothMode")&&$("liveBothMode").classList.remove("active");$("liveDeviceRow").classList.remove("hidden");};
      $("liveScreenMode").onclick=function(){if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia){$("liveMsg").textContent="⚠️ この端末・ブラウザでは画面共有に対応していません。";return;}liveCaptureMode="screen";$("liveScreenMode").classList.add("active");$("liveCameraMode").classList.remove("active");$("liveBothMode")&&$("liveBothMode").classList.remove("active");$("liveDeviceRow").classList.add("hidden");};
      $("liveBothMode").onclick=function(){if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia){$("liveMsg").textContent="⚠️ この端末・ブラウザでは画面共有＋カメラに対応していません。";return;}liveCaptureMode="both";$("liveBothMode").classList.add("active");$("liveCameraMode").classList.remove("active");$("liveScreenMode").classList.remove("active");$("liveDeviceRow").classList.remove("hidden");};
      $("liveRefreshDevices").onclick=loadLiveCameraDevices;
      $("liveCameraDevice").onchange=function(){liveCameraDeviceId=$("liveCameraDevice").value||"";};
      loadLiveCameraDevices();
      return;
    }
    try{
      var ld=await api("/api/live");
      $("activeLives").innerHTML=ld.lives.length?ld.lives.map(function(x){var thumb=x.thumbnailUrl||x.avatarUrl||"";var media=thumb?'<img class="liveCardThumb" src="'+esc(thumb)+'" alt="">':'<div class="liveCardThumb liveCardThumbFallback">👤</div>';return '<button type="button" class="featurePost liveFeaturePost" data-live-room="'+esc(x.room)+'">'+media+'<span class="liveCardInfo"><b>🔴 '+esc(x.title)+'</b><small>@'+esc(x.author)+'　👥 '+Number(x.viewers||0)+'　👁 '+Number(x.viewsCount||0)+'</small></span></button>';}).join(""):"<p class='muted'>現在配信中のライブはありません。</p>";
      $("activeLives").querySelectorAll("[data-live-room]").forEach(function(b){b.onclick=function(){var live=ld.lives.find(function(x){return String(x.room)===String(b.dataset.liveRoom)});if(live)openLiveViewer({id:live.id,title:live.title,author:live.author,liveRoom:live.room,description:live.description,viewsCount:live.viewsCount,thumbnailUrl:live.thumbnailUrl,avatarUrl:live.avatarUrl});};});
    }catch(e){$("activeLives").textContent="ライブ一覧を取得できませんでした: "+e.message;}
  }
}
let liveCaptureMode="camera";
let liveCameraDeviceId="";
let liveSwitching=false;

async function loadLiveCameraDevices(){
  var select=$("liveCameraDevice");
  if(!select||!navigator.mediaDevices||!navigator.mediaDevices.enumerateDevices)return;
  try{
    var devices=await navigator.mediaDevices.enumerateDevices();
    var cameras=devices.filter(function(d){return d.kind==="videoinput";});
    var current=liveCameraDeviceId||select.value||"";
    select.innerHTML='<option value="">自動選択</option>'+cameras.map(function(d,i){var label=d.label||("カメラ "+(i+1));return '<option value="'+esc(d.deviceId)+'">'+esc(label)+'</option>';}).join("");
    if(current&&cameras.some(function(d){return d.deviceId===current;}))select.value=current;
  }catch(e){}
}
function appendLiveHostChat(user,text,id){
  var list=$("liveHostChatList");if(!list)return;
  var avatar=user&&user.avatarUrl?String(user.avatarUrl):"";var name=user&&user.name?String(user.name):"user";var uid=user&&user.userId?String(user.userId):"";var safeId=id?String(id):"";
  var controls=safeId?'<span class="liveHostCommentActions"><button type="button" class="ghost liveCommentDeleteBtn" data-comment-id="'+esc(safeId)+'">削除</button><button type="button" class="ghost liveCommentBanBtn" data-comment-user="'+esc(uid||name)+'">BAN</button></span>':"";
  list.insertAdjacentHTML("beforeend",'<div class="liveChatMessage liveChatUserMessage" data-live-comment-id="'+esc(safeId)+'">'+(avatar?'<img class="liveChatAvatar" src="'+esc(avatar)+'" alt="">':'<div class="liveChatAvatarFallback">👤</div>')+'<div class="liveHostCommentBody"><div class="liveHostCommentTop"><b>'+esc(name)+'</b>'+controls+'</div><p>'+esc(text||"")+'</p></div></div>');
  list.querySelectorAll("[data-comment-id]").forEach(function(btn){if(btn.dataset.bound==="1")return;btn.dataset.bound="1";btn.onclick=function(){var live=window.__novaLive;if(!live||!live.ws||live.ws.readyState!==WebSocket.OPEN)return;if(btn.classList.contains("liveCommentDeleteBtn"))live.ws.send(JSON.stringify({type:"commentDelete",id:btn.dataset.commentId}));else{if(!confirm("このユーザーをこのライブ中だけコメントBANしますか？"))return;live.ws.send(JSON.stringify({type:"commentBan",userId:btn.dataset.commentUser,user:btn.dataset.commentUser}));btn.textContent="BAN済み";btn.disabled=true;}};});
  var count=$("liveHostChatCount");if(count)count.textContent=String(list.children.length);
  list.scrollTop=list.scrollHeight;
}
function sendLiveHostChat(){
  var live=window.__novaLive,i=$("liveHostChatInput");
  if(!live||!live.ws||live.ws.readyState!==WebSocket.OPEN||!i||!i.value.trim())return;
  var t=i.value.trim().slice(0,200),u=me&&me.username?me.username:"user";
  live.ws.send(JSON.stringify({type:"chat",user:u,userId:me&&me.id?me.id:"",avatarUrl:me&&me.avatarUrl?me.avatarUrl:"",text:t}));i.value="";
}
async function getLiveStream(mode,deviceId){
  if(!navigator.mediaDevices)throw new Error("このブラウザではカメラ・画面共有に対応していません");
  if(mode==="screen"){
    if(!navigator.mediaDevices.getDisplayMedia)throw new Error("このブラウザでは画面共有に対応していません");
    return navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
  }
  if(mode==="both"){
    if(!navigator.mediaDevices.getDisplayMedia||!navigator.mediaDevices.getUserMedia)throw new Error("このブラウザではカメラと画面共有に対応していません");
    var screen=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
    var camera=await navigator.mediaDevices.getUserMedia({video:deviceId?{deviceId:{exact:deviceId}}:true,audio:true});
    var canvas=document.createElement("canvas"),ctx=canvas.getContext("2d"),screenVideo=document.createElement("video"),cameraVideo=document.createElement("video");
    screenVideo.srcObject=screen;cameraVideo.srcObject=camera;screenVideo.muted=true;cameraVideo.muted=true;screenVideo.playsInline=true;cameraVideo.playsInline=true;
    await Promise.all([screenVideo.play().catch(function(){}),cameraVideo.play().catch(function(){})]);
    var drawTimer=null,drawRunning=true;
    function draw(){
      if(!drawRunning)return;
      if(!screenVideo.videoWidth||!screenVideo.videoHeight){
        if(document.visibilityState==="hidden")drawTimer=setTimeout(draw,250);
        else requestAnimationFrame(draw);
        return;
      }
      canvas.width=screenVideo.videoWidth;canvas.height=screenVideo.videoHeight;
      ctx.drawImage(screenVideo,0,0,canvas.width,canvas.height);
      var cw=Math.max(180,Math.round(canvas.width*0.22)),ch=Math.round(cw*(cameraVideo.videoHeight||9)/(cameraVideo.videoWidth||16));
      var margin=Math.max(16,Math.round(canvas.width*0.025)),x=canvas.width-cw-margin,y=canvas.height-ch-margin;
      ctx.save();ctx.beginPath();ctx.roundRect?ctx.roundRect(x,y,cw,ch,Math.max(10,cw*0.06)):ctx.rect(x,y,cw,ch);ctx.clip();
      if(cameraVideo.readyState>=2)ctx.drawImage(cameraVideo,x,y,cw,ch);
      ctx.restore();
      if(document.visibilityState==="hidden")drawTimer=setTimeout(draw,250);
      else requestAnimationFrame(draw);
    }
    function restartBothDraw(){
      if(!drawRunning)return;
      if(drawTimer){clearTimeout(drawTimer);drawTimer=null;}
      if(document.visibilityState==="hidden")drawTimer=setTimeout(draw,50);
      else requestAnimationFrame(draw);
    }
    document.addEventListener("visibilitychange",restartBothDraw);
    draw();
    var stopBothDraw=function(){
      drawRunning=false;
      if(drawTimer){clearTimeout(drawTimer);drawTimer=null;}
      document.removeEventListener("visibilitychange",restartBothDraw);
    };
    var mixed=canvas.captureStream(30);
    screen.getAudioTracks().forEach(function(t){mixed.addTrack(t);});
    if(!screen.getAudioTracks().length)camera.getAudioTracks().forEach(function(t){mixed.addTrack(t);});
    mixed._novaSources=[screen,camera];
    mixed._novaCleanup=function(){stopBothDraw();screenVideo.pause();cameraVideo.pause();screen.getTracks().forEach(function(t){try{t.stop();}catch(e){}});camera.getTracks().forEach(function(t){try{t.stop();}catch(e){}});};
    var screenVideoTrack=screen.getVideoTracks()[0];
    if(screenVideoTrack)screenVideoTrack.onended=function(){if(window.__novaLive&&!window.__novaLive.switching)switchLiveSource("camera");};
    return mixed;
  }
  if(!navigator.mediaDevices.getUserMedia)throw new Error("このブラウザではカメラに対応していません");
  return navigator.mediaDevices.getUserMedia({video:deviceId?{deviceId:{exact:deviceId}}:true,audio:true});
}
async function replaceLiveStream(stream,mode){
  var live=window.__novaLive;if(!live||live.switching)return;
  live.switching=true;
  try{
    var oldStream=live.stream,newVideo=stream.getVideoTracks()[0];
    if(!newVideo)throw new Error("映像を取得できませんでした");

    // 先に全視聴者のWebRTC senderを新しい映像へ差し替える。
    for(var pid in live.peers){
      var pc=live.peers[pid];if(!pc)continue;
      var senders=pc.getSenders?pc.getSenders():[];
      var videoSender=senders.find(function(x){return x.track&&x.track.kind==="video";});
      if(videoSender)await videoSender.replaceTrack(newVideo);
      var newAudio=stream.getAudioTracks()[0];
      var audioSender=senders.find(function(x){return x.track&&x.track.kind==="audio";});
      if(audioSender&&newAudio)await audioSender.replaceTrack(newAudio);
    }

    // 音声トラックはカメラ/画面共有を切り替えても維持する。
    if(!stream.getAudioTracks().length&&oldStream&&oldStream.getAudioTracks().length){
      stream.addTrack(oldStream.getAudioTracks()[0]);
    }

    if(oldStream){
      oldStream.getVideoTracks().forEach(function(t){try{t.stop();}catch(e){}});
      oldStream.getAudioTracks().forEach(function(t){
        if(!stream.getAudioTracks().includes(t)){try{t.stop();}catch(e){}}
      });
      if(oldStream._novaCleanup)try{oldStream._novaCleanup();}catch(e){}
    }

    live.stream=stream;
    live.captureMode=mode;
    var preview=$("livePreview");
    if(preview){
      preview.srcObject=stream;
      preview.muted=true;
      preview.autoplay=true;
      preview.playsInline=true;
      if(preview.play)preview.play().catch(function(){});
    }

    var msg=$("liveMsg");
    if(msg)msg.textContent=mode==="screen"?"🔴 配信中（画面共有）":mode==="both"?"🔴 配信中（画面共有＋カメラ）":"🔴 配信中（カメラ）";

    // 画面共有終了時だけカメラへ戻す。
    if(mode==="screen"){
      newVideo.onended=function(){
        if(window.__novaLive&&!window.__novaLive.switching)switchLiveSource("camera");
      };
    }else{
      newVideo.onended=null;
    }
  }finally{
    live.switching=false;
  }
}
async function switchLiveSource(mode){
  var live=window.__novaLive;
  if(!live||live.switching||!live.stream)return;
  try{
    var select=$("liveCameraDevice");
    var deviceId=(mode==="camera"||mode==="both")?String(select&&select.value||""):"";
    var stream=await getLiveStream(mode,deviceId);
    if(mode==="camera"||mode==="both"){
      var vt=stream.getVideoTracks()[0],settings=vt&&vt.getSettings?vt.getSettings():{};
      liveCameraDeviceId=settings.deviceId||deviceId||"";
      if(select&&liveCameraDeviceId)select.value=liveCameraDeviceId;
    }
    await replaceLiveStream(stream,mode);
  }catch(e){
    var msg=$("liveMsg");
    if(msg)msg.textContent="切り替えられませんでした: "+(e&&e.message?e.message:"映像を取得できませんでした");
  }
}
function openLiveStudio(title){
  if($("liveStudioScreen"))return;
  var overlay=document.createElement("div");
  overlay.id="liveStudioScreen";overlay.className="liveStudioScreen";
  overlay.innerHTML='<div class="liveStudioHeader"><strong>🔴 '+esc(title)+'</strong><span>ライブ配信中</span><span id="liveHostViewerCount" style="margin-left:auto;font-weight:700;white-space:nowrap;">👥 0</span></div><div class="liveStudioMain"><div class="liveStudioVideoArea"></div><div class="liveStudioSide"><div class="liveStudioControls"></div></div></div>';
  document.body.appendChild(overlay);
  document.body.classList.add("liveStudioOpen");
  var ids=["livePreview","liveMsg","liveCameraMode","liveScreenMode","liveBothMode","liveDeviceRow","liveStart","liveHostChat"];
  window.__novaLiveStudio={nodes:{},parents:{},next:{}};
  ids.forEach(function(id){
    var el=$(id);if(!el)return;
    window.__novaLiveStudio.nodes[id]=el;
    window.__novaLiveStudio.parents[id]=el.parentNode;
    window.__novaLiveStudio.next[id]=el.nextSibling;
  });
  var video=$("livePreview"),videoArea=overlay.querySelector(".liveStudioVideoArea");
  if(!video){
    video=document.createElement("video");
    video.id="livePreview";
    video.autoplay=true;
    video.muted=true;
    video.playsInline=true;
    video.controls=true;
    video.className="livePreview";
    videoArea.appendChild(video);
  }else{
    videoArea.appendChild(video);
  }
  var controls=overlay.querySelector(".liveStudioControls");
  ["liveMsg","liveCameraMode","liveScreenMode","liveBothMode","liveDeviceRow","liveStart"].forEach(function(id){var el=$(id);if(el)controls.appendChild(el);});
  // 配信中は「カメラ」「画面共有」を押した瞬間に映像ソースを切り替える。
  // 配信前は従来どおり、次回の配信方法を選択するだけにする。
  var cameraModeButton=$("liveCameraMode"),screenModeButton=$("liveScreenMode"),bothModeButton=$("liveBothMode"),cameraDevice=$("liveCameraDevice"),refreshDevices=$("liveRefreshDevices");
  if(cameraModeButton)cameraModeButton.onclick=function(){
    liveCaptureMode="camera";
    cameraModeButton.classList.add("active");screenModeButton&&screenModeButton.classList.remove("active");
    $("liveDeviceRow")&&$("liveDeviceRow").classList.remove("hidden");
    if(window.__novaLive&&window.__novaLive.stream)switchLiveSource("camera");
  };
  if(screenModeButton)screenModeButton.onclick=function(){
    if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia){$("liveMsg").textContent="⚠️ この端末・ブラウザでは画面共有に対応していません。";return;}
    liveCaptureMode="screen";
    screenModeButton.classList.add("active");cameraModeButton&&cameraModeButton.classList.remove("active");bothModeButton&&bothModeButton.classList.remove("active");
    $("liveDeviceRow")&&$("liveDeviceRow").classList.add("hidden");
    if(window.__novaLive&&window.__novaLive.stream)switchLiveSource("screen");
  };
  if(bothModeButton)bothModeButton.onclick=function(){
    if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia){$("liveMsg").textContent="⚠️ この端末・ブラウザでは画面共有＋カメラに対応していません。";return;}
    liveCaptureMode="both";
    bothModeButton.classList.add("active");cameraModeButton&&cameraModeButton.classList.remove("active");screenModeButton&&screenModeButton.classList.remove("active");
    $("liveDeviceRow")&&$("liveDeviceRow").classList.remove("hidden");
    if(window.__novaLive&&window.__novaLive.stream)switchLiveSource("both");
  };
  if(cameraDevice)cameraDevice.onchange=function(){
    liveCameraDeviceId=cameraDevice.value||"";
    if(window.__novaLive&&window.__novaLive.stream)switchLiveSource("camera");
  };
  if(refreshDevices)refreshDevices.onclick=function(){
    loadLiveCameraDevices();
    if(window.__novaLive&&window.__novaLive.stream&&liveCaptureMode==="camera")setTimeout(function(){switchLiveSource("camera");},100);
  };
  var liveButtons=document.createElement("div");
  liveButtons.className="liveStudioQuickControls";
  liveButtons.innerHTML='<button type="button" id="liveVideoToggle" class="ghost">📹 画面OFF</button><button type="button" id="liveAudioToggle" class="ghost">🎙️ ボイスOFF</button><button type="button" id="liveCommentsToggle" class="ghost">💬 コメントON</button>';
  controls.appendChild(liveButtons);
  var videoToggle=$("liveVideoToggle"),audioToggle=$("liveAudioToggle"),commentsToggle=$("liveCommentsToggle"),commentsEnabled=true;
  var livePaused=false;
  var liveVideoOff=false;
  function liveProfileUrl(){return me&&me.avatarUrl?"/api/profile/"+encodeURIComponent(me.username)+"/avatar":"";}
  function showLiveProfileOverlay(video){
    if(!video||!video.parentElement)return;
    var old=video.parentElement.querySelector(".liveProfileOverlay");if(old)old.remove();
    var ov=document.createElement("div");ov.className="liveProfileOverlay";
    ov.style.cssText="position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;background:#080b12;";
    var avatar=liveProfileUrl();
    ov.innerHTML=avatar?"<img src=\""+esc(avatar)+"\" alt=\"プレイヤーアイコン\">":"<div class=\"liveProfileFallback\">👤</div>";
    video.parentElement.appendChild(ov);
  }
  function hideLiveProfileOverlay(video){if(video&&video.parentElement){var ov=video.parentElement.querySelector(".liveProfileOverlay");if(ov)ov.remove();}}
  function broadcastLiveState(state){var live=window.__novaLive;if(live&&live.ws&&live.ws.readyState===WebSocket.OPEN)live.ws.send(JSON.stringify({type:"liveState",state:state}));}
  function updateLiveVisualState(){
    var preview=$("livePreview");
    if(livePaused||liveVideoOff)showLiveProfileOverlay(preview);else hideLiveProfileOverlay(preview);
    if(videoToggle){videoToggle.textContent=liveVideoOff?"📹 画面ON":"📹 画面OFF";videoToggle.disabled=livePaused;}
    pauseButton.textContent=livePaused?"▶️ 配信を再開":"⏸ 配信一時停止";
  }
  var pauseButton=document.createElement("button");
  pauseButton.type="button";pauseButton.id="livePauseToggle";pauseButton.className="ghost";pauseButton.textContent="⏸ 配信一時停止";controls.appendChild(pauseButton);
  if(videoToggle)videoToggle.onclick=function(){
    var live=window.__novaLive;if(!live||!live.stream||livePaused)return;
    var tracks=live.stream.getVideoTracks();liveVideoOff=!liveVideoOff;tracks.forEach(function(t){t.enabled=!liveVideoOff;});
    updateLiveVisualState();broadcastLiveState(liveVideoOff?"video_off":"live");
  };
  if(audioToggle)audioToggle.onclick=function(){
    var live=window.__novaLive;if(!live||!live.stream)return;
    var tracks=live.stream.getAudioTracks(),enabled=tracks.some(function(t){return t.enabled;});
    tracks.forEach(function(t){t.enabled=!enabled;});audioToggle.textContent=enabled?"🎙️ ボイスON":"🎙️ ボイスOFF";
  };
  if(commentsToggle)commentsToggle.onclick=function(){
    var live=window.__novaLive;if(!live||!live.ws||live.ws.readyState!==WebSocket.OPEN)return;
    commentsEnabled=!commentsEnabled;live.ws.send(JSON.stringify({type:"commentToggle",enabled:commentsEnabled}));
    commentsToggle.textContent=commentsEnabled?"💬 コメントON":"💬 コメントOFF";
    var ci=$("liveHostChatInput"),cs=$("liveHostChatSend");if(ci)ci.disabled=!commentsEnabled;if(cs)cs.disabled=!commentsEnabled;
  };
  pauseButton.onclick=function(){
    var live=window.__novaLive;if(!live||!live.stream)return;
    livePaused=!livePaused;var tracks=live.stream.getVideoTracks();
    if(livePaused){tracks.forEach(function(t){t.enabled=false;});updateLiveVisualState();broadcastLiveState("paused");}
    else{liveVideoOff=false;tracks.forEach(function(t){t.enabled=true;});updateLiveVisualState();broadcastLiveState("live");}
  };

  var chat=$("liveHostChat");
  if(!chat){
    chat=document.createElement("section");
    chat.id="liveHostChat";
    chat.className="liveHostChat";
    chat.innerHTML='<div class="liveChatHead"><div><b>💬 ライブコメント</b><small>視聴者のコメントがここに表示されます</small></div><span id="liveHostChatCount">0</span></div><div id="liveHostChatList" class="liveHostChatList"></div><div class="liveChatForm"><input id="liveHostChatInput" maxlength="200" placeholder="コメントに返信…"><button id="liveHostChatSend" type="button">送信</button></div>';
    document.body.appendChild(chat);
    $("liveHostChatSend").onclick=sendLiveHostChat;
    $("liveHostChatInput").addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendLiveHostChat();}});
  }
  overlay.querySelector(".liveStudioSide").appendChild(chat);
  return overlay;
}
function closeLiveStudio(){
  var st=window.__novaLiveStudio;if(!st)return;
  Object.keys(st.nodes).forEach(function(id){
    var el=st.nodes[id],parent=st.parents[id],next=st.next[id];
    if(!el||!parent)return;
    if(next&&next.parentNode===parent)parent.insertBefore(el,next);else parent.appendChild(el);
  });
  var overlay=$("liveStudioScreen");if(overlay)overlay.remove();
  document.body.classList.remove("liveStudioOpen");
  window.__novaLiveStudio=null;
}

function endLiveOnPageExit(){
  var live=window.__novaLive;if(!live||!live.room)return;
  try{var blob=new Blob([JSON.stringify({room:live.room})],{type:"application/json"});if(navigator.sendBeacon)navigator.sendBeacon("/api/live/end",blob);}catch(e){}
}
// pagehideは最小化・タブ切替でも発火するため、配信終了には使わない。
window.addEventListener("beforeunload",endLiveOnPageExit);

async function startLive(){
  var msg=$("liveMsg"),title=$("liveTitle").value.trim()||"NOVA HUB ライブ";
  var thumbnailInput=$("liveThumbnail"),thumbnailFile=thumbnailInput&&thumbnailInput.files&&thumbnailInput.files[0]?thumbnailInput.files[0]:null;
  try{
    var stream=await getLiveStream(liveCaptureMode,liveCameraDeviceId);
    await loadLiveCameraDevices();
    var initialVideo=stream.getVideoTracks()[0],settings=initialVideo&&initialVideo.getSettings?initialVideo.getSettings():{};
    if(liveCaptureMode==="camera"&&settings.deviceId){liveCameraDeviceId=settings.deviceId;var select=$("liveCameraDevice");if(select)select.value=liveCameraDeviceId;}
    var form=new FormData();form.append("title",title);form.append("description",$("liveDesc").value);if(thumbnailFile)form.append("thumbnail",thumbnailFile);
    var d=await api("/api/live/start",{method:"POST",body:form});
    openLiveStudio(title);
    var preview=$("livePreview");
    if(!preview)throw new Error("ライブ映像プレイヤーを作成できませんでした。");
    preview.srcObject=stream;
    preview.muted=true;
    preview.autoplay=true;
    if(preview.play)preview.play().catch(function(){});
    preview.classList.remove("hidden");
    msg.textContent=liveCaptureMode==="screen"?"🔴 配信中（画面共有）":liveCaptureMode==="both"?"🔴 配信中（画面共有＋カメラ）":"🔴 配信中（カメラ）";
    var ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/live/"+encodeURIComponent(d.room)),peers={};
    var iceConfig=await api("/api/live/config"),iceServers=Array.isArray(iceConfig.iceServers)&&iceConfig.iceServers.length?iceConfig.iceServers:[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun1.l.google.com:19302"},{urls:"stun.cloudflare.com:3478"}];
    ws.onopen=function(){ws.send(JSON.stringify({type:"host",userId:me&&me.id?me.id:"",user:me&&me.username?me.username:""}));};
    ws.onmessage=function(ev){
      var m;try{m=JSON.parse(ev.data)}catch{return};
      if(m.type==="join")makeHostPeer(m.from);
      else if(m.type==="answer"&&peers[m.from])peers[m.from].setRemoteDescription(m.sdp).catch(function(e){console.error("answer",e);});
      else if(m.type==="ice"&&peers[m.from]){
        var pc=peers[m.from];
        if(pc.remoteDescription)pc.addIceCandidate(m.candidate).catch(function(){});
        else(pc._pendingIce||(pc._pendingIce=[])).push(m.candidate);
      }else if(m.type==="viewerCount"){
      var viewerCount=Number(m.count||0);
      var hostCount=$("liveHostViewerCount");if(hostCount)hostCount.textContent="👥 "+viewerCount;
      var viewerCountEl=$("liveViewerCount");if(viewerCountEl)viewerCountEl.textContent="👥 "+viewerCount;
    }else if(m.type==="chatHistory"){
        if(Array.isArray(m.messages))m.messages.forEach(function(x){appendLiveHostChat({name:x.user,userId:x.userId,avatarUrl:x.avatarUrl},x.text,x.id);});
      }else if(m.type==="chatAck")appendLiveHostChat({name:m.user,userId:m.userId,avatarUrl:m.avatarUrl},m.text,m.id);
      else if(m.type==="chat")appendLiveHostChat({name:m.user,userId:m.userId,avatarUrl:m.avatarUrl},m.text,m.id);
      else if(m.type==="commentDelete"){var d=document.querySelector('[data-live-comment-id="'+esc(String(m.id||""))+'"]');if(d)d.remove();}
      else if(m.type==="commentsState"){commentsEnabled=m.enabled!==false;if(commentsToggle)commentsToggle.textContent=commentsEnabled?"💬 コメントON":"💬 コメントOFF";}
    };
    async function makeHostPeer(pid){
      if(peers[pid])try{peers[pid].close()}catch(e){}
      var pc=new RTCPeerConnection({iceServers:iceServers});peers[pid]=pc;window.__novaLive.stream.getTracks().forEach(function(t){pc.addTrack(t,window.__novaLive.stream);});
      pc.onicecandidate=function(e){if(e.candidate&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"ice",candidate:e.candidate,to:pid}));};
      pc.onconnectionstatechange=function(){if(pc.connectionState==="connected")msg.textContent="🔴 配信中（視聴者と接続済み）";if(pc.connectionState==="failed")msg.textContent="🔴 配信中（視聴者との接続に失敗しました）";};
      var offer=await pc.createOffer();await pc.setLocalDescription(offer);if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"offer",sdp:pc.localDescription,to:pid}));
    }
    window.__novaLive={room:d.room,ws:ws,stream:stream,peers:peers,postId:d.postId,switching:false,ending:false};
    var hostReconnectTimer=null,hostOpenHandler=ws.onopen,hostMessageHandler=ws.onmessage;
    function reconnectHostSignaling(){
      var live=window.__novaLive;if(!live||live.ending||hostReconnectTimer)return;
      msg.textContent="🟡 配信通信を復旧しています…";
      hostReconnectTimer=setTimeout(function(){
        hostReconnectTimer=null;
        var liveNow=window.__novaLive;if(!liveNow||liveNow.ending)return;
        var nw=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/live/"+encodeURIComponent(liveNow.room));
        nw.onopen=hostOpenHandler;nw.onmessage=hostMessageHandler;
        nw.onclose=function(){reconnectHostSignaling();};
        nw.onerror=function(){};
        liveNow.ws=nw;ws=nw;
      },1000);
    }
    ws.onclose=function(){reconnectHostSignaling();};
    ws.onerror=function(){msg.textContent="🟡 配信通信を復旧しています…";};
    $("liveStart").textContent="⏹ 配信を終了";
    $("liveStart").onclick=async function(){
      var live=window.__novaLive;if(!live)return;live.ending=true;if(hostReconnectTimer){clearTimeout(hostReconnectTimer);hostReconnectTimer=null;}$("liveStart").disabled=true;
      for(var k in peers)try{peers[k].close()}catch(e){} if(live.stream._novaCleanup)try{live.stream._novaCleanup();}catch(e){} live.stream.getTracks().forEach(function(t){try{t.stop()}catch(e){}});try{ws.close()}catch(e){}
      try{await api("/api/live/end",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({room:d.room})});}catch(e){}
      try{await api("/api/posts/"+encodeURIComponent(d.postId),{method:"DELETE"});}catch(e){}
      window.__novaLive=null;
      var preview=$("livePreview"),ended=$("liveEndedState");
      if(preview){preview.pause();preview.srcObject=null;preview.classList.add("hidden");}
      if(ended){var icon=me&&me.avatarUrl?'<img src="/api/profile/'+encodeURIComponent(me.username)+'/avatar" alt="プレイヤーアイコン">':'<div class="liveEndedIcon">👤</div>';ended.innerHTML=icon+"<b>配信を終了しました</b><small>配信者のアイコンを表示しています。</small>";ended.classList.remove("hidden");}
      msg.textContent="配信は終了しました。";closeLiveStudio();$("liveStart").textContent="🔴 配信を開始";$("liveStart").disabled=false;$("liveStart").onclick=startLive;
      $("liveCameraMode").classList.add("active");$("liveScreenMode").classList.remove("active");$("liveBothMode")&&$("liveBothMode").classList.remove("active");liveCaptureMode="camera";$("liveDeviceRow").classList.remove("hidden");
    };
  }catch(e){msg.textContent="ライブを開始できませんでした: "+e.message;}
}
async function openLiveViewer(p){
  var modal=$("viewerModal"),body=$("viewerBody");
  body.innerHTML='<div class="liveViewer"><div class="liveViewerVideo"><video id="liveRemote" autoplay playsinline controls poster="'+esc(p.thumbnailUrl||p.avatarUrl||"")+'"></video><div id="liveConnectionStatus" class="liveBadge">🔴 接続中…</div><div id="liveViewerCount" style="position:absolute;top:12px;right:12px;z-index:8;padding:6px 10px;border-radius:999px;background:rgba(0,0,0,.68);color:#fff;font-weight:700;white-space:nowrap;">👥 0</div></div><div class="liveChat"><div class="liveChatHead"><div><b>💬 ライブコメント</b><small>配信中のコメント</small></div><span id="liveChatCount">0</span></div><div id="liveChatList" class="liveChatList"></div><div class="liveChatForm"><input id="liveChatInput" maxlength="200" placeholder="コメントを入力"><button id="liveChatSend">送信</button></div></div></div>';
  modal.classList.remove("hidden");document.body.classList.add("viewerOpen");
  var remote=$("liveRemote"),status=$("liveConnectionStatus");
  var viewerClosing=false,liveEnded=false,reconnectTimer=null;
  var ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/live/"+encodeURIComponent(p.liveRoom));
  var pc=null,remoteDescriptionSet=false,pendingIce=[];
  var iceServers=[
    {urls:"stun:stun.l.google.com:19302"},
    {urls:"stun:stun1.l.google.com:19302"},
    {urls:"stun.cloudflare.com:3478"}
  ];
  try{
    var iceConfig=await api("/api/live/config");
    if(Array.isArray(iceConfig.iceServers)&&iceConfig.iceServers.length)iceServers=iceConfig.iceServers;
  }catch(e){console.warn("live ICE config unavailable:",e.message||e);}
  function addPendingIce(){
    if(!pc||!remoteDescriptionSet)return;
    var list=pendingIce.splice(0);
    list.forEach(function(c){pc.addIceCandidate(c).catch(function(){});});
  }
  ws.onopen=function(){
    status.textContent="🔴 配信を探しています…";
    ws.send(JSON.stringify({type:"join",userId:me&&me.id?me.id:"",user:me&&me.username?me.username:""}));
    if(typeof updateLiveChatInputState==="function")updateLiveChatInputState();
  };
  ws.onmessage=async function(ev){
    var m;try{m=JSON.parse(ev.data)}catch{return};
    if(m.type==="liveEnded"){
      liveEnded=true;
      status.textContent="⚫ 配信終了";
      var box=remote.parentElement,ov=box&&box.querySelector(".liveEndedOverlay");
      if(box&&!ov){
        ov=document.createElement("div");ov.className="liveEndedOverlay";
        var av=p.avatarUrl?String(p.avatarUrl):"";
        ov.innerHTML=(av?"<img src=\""+esc(av)+"\" alt=\"\">":"<div class=\"liveEndedOverlayIcon\">👤</div>")+"<b>このライブは終了しました</b><small>配信者がライブを終了しました。</small><button type=\"button\" id=\"liveEndedBackBtn\">ホームへ戻る</button>";
        box.appendChild(ov);
        $("liveEndedBackBtn").onclick=function(){viewerClosing=true;if(reconnectTimer)clearTimeout(reconnectTimer);closeWork();};
      }
      var ei=$("liveChatInput"),es=$("liveChatSend");if(ei)ei.disabled=true;if(es)es.disabled=true;
      return;
    }
    if(m.type==="offer"){
      try{
        if(pc)try{pc.close()}catch(e){}
        pc=new RTCPeerConnection({iceServers:iceServers});
        remoteDescriptionSet=false;
        pendingIce=[];
        pc.ontrack=function(e){
          var stream=e.streams&&e.streams[0]?e.streams[0]:new MediaStream([e.track]);
          remote.srcObject=stream;
          status.textContent="🔴 LIVE";
          var play=remote.play();
          if(play&&play.catch)play.catch(function(){});
        };
        pc.onicecandidate=function(e){
          if(e.candidate&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"ice",candidate:e.candidate,to:m.from}));
        };
        pc.onconnectionstatechange=function(){
          if(pc.connectionState==="connected")status.textContent="🔴 LIVE";
          else if(pc.connectionState==="connecting")status.textContent="🔴 接続中…";
          else if(pc.connectionState==="failed"){status.textContent="🟡 通信を復旧しています…";try{pc.restartIce();}catch(e){}}
          else if(pc.connectionState==="disconnected")status.textContent="🟡 通信が一時的に不安定です…";
        };
        pc.oniceconnectionstatechange=function(){if(pc.iceConnectionState==="failed"){try{pc.restartIce();}catch(e){}}};
        await pc.setRemoteDescription(m.sdp);
        remoteDescriptionSet=true;
        addPendingIce();
        var a=await pc.createAnswer();
        await pc.setLocalDescription(a);
        ws.send(JSON.stringify({type:"answer",sdp:pc.localDescription,to:m.from}));
      }catch(e){
        console.error("live viewer negotiation",e);
        status.textContent="⚠️ ライブに接続できませんでした";
      }
    }else if(m.type==="ice"){
      if(pc&&remoteDescriptionSet)pc.addIceCandidate(m.candidate).catch(function(){});
      else pendingIce.push(m.candidate);
    }else if(m.type==="viewerCount"){
      var viewerCount=Number(m.count||0);
      var viewerCountEl=$("liveViewerCount");if(viewerCountEl)viewerCountEl.textContent="👥 "+viewerCount;
      var hostCount=$("liveHostViewerCount");if(hostCount)hostCount.textContent="👥 "+viewerCount;
    }else if(m.type==="liveState"){
      var ov=remote.parentElement&&remote.parentElement.querySelector(".liveProfileOverlay");
      if(m.state==="paused"||m.state==="video_off"){if(!ov){ov=document.createElement("div");ov.className="liveProfileOverlay";ov.style.cssText="position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;background:#080b12;";var avatar=p.avatarUrl?String(p.avatarUrl):"";ov.innerHTML=avatar?"<img src=\""+esc(avatar)+"\" alt=\"プレイヤーアイコン\">":"<div class=\"liveProfileFallback\">👤</div>";remote.parentElement.appendChild(ov);}}else if(ov){ov.remove();}
    }else if(m.type==="chatHistory"){
      var historyList=$("liveChatList");
      if(historyList&&Array.isArray(m.messages)){
        m.messages.forEach(function(x){
          var avatar=x.avatarUrl?String(x.avatarUrl):"";
          var name=x.user?String(x.user):"user";
          historyList.insertAdjacentHTML("beforeend",'<div class="liveChatMessage liveChatUserMessage">'+(avatar?'<img class="liveChatAvatar" src="'+esc(avatar)+'" alt="">':'<div class="liveChatAvatarFallback">👤</div>')+'<div><b>'+esc(name)+'</b><p>'+esc(x.text||"")+'</p></div></div>');
        });
        historyList.scrollTop=historyList.scrollHeight;
        var historyCount=$("liveChatCount");if(historyCount)historyCount.textContent=String(historyList.children.length);
      }
    }else if(m.type==="commentsState"){
      var ce=m.enabled!==false;if(liveChatInput){liveChatInput.disabled=!me||!ce||ws.readyState!==WebSocket.OPEN;liveChatInput.placeholder=!me?"ログインするとコメントできます":(ce?"コメントを入力":"コメントOFF");}if(liveChatSend)liveChatSend.disabled=!me||!ce||ws.readyState!==WebSocket.OPEN;
    }else if(m.type==="chatError"){
      if(status)status.textContent=m.reason==="banned"?"🚫 このライブではコメントできません":"💬 コメントは現在OFFです";
    }else if(m.type==="commentDelete"){
      var deleted=document.querySelector('[data-live-comment-id="'+esc(String(m.id||""))+'"]');if(deleted)deleted.remove();
      var dc=$("liveChatCount"),dl=$("liveChatList");if(dc&&dl)dc.textContent=String(dl.children.length);
    }else if(m.type==="chat"){
      var chatList=$("liveChatList");if(chatList){var avatar=m.avatarUrl?String(m.avatarUrl):"";var name=m.user?String(m.user):"user";chatList.insertAdjacentHTML("beforeend",'<div class="liveChatMessage liveChatUserMessage" data-live-comment-id="'+esc(String(m.id||""))+'">'+(avatar?'<img class="liveChatAvatar" src="'+esc(avatar)+'" alt="">':'<div class="liveChatAvatarFallback">👤</div>')+'<div><b>'+esc(name)+'</b><p>'+esc(m.text||"")+'</p></div></div>');chatList.scrollTop=chatList.scrollHeight;var count=$("liveChatCount");if(count)count.textContent=String(chatList.children.length);}
    }
  };
  ws.onerror=function(){status.textContent="⚠️ ライブ通信に接続できませんでした";updateLiveChatInputState();};
  ws.onclose=function(){
    if(viewerClosing||liveEnded){updateLiveChatInputState();return;}
    status.textContent="🟡 通信が切れました。自動再接続中…";
    updateLiveChatInputState();
    if(reconnectTimer)return;
    reconnectTimer=setTimeout(function(){
      reconnectTimer=null;
      if(viewerClosing||liveEnded)return;
      closeWork();
      openLiveViewer(p);
    },1500);
  };
  var liveChatInput=$("liveChatInput"),liveChatSend=$("liveChatSend");
  function updateLiveChatInputState(){
    var connected=ws&&ws.readyState===WebSocket.OPEN;
    if(liveChatInput){
      liveChatInput.disabled=!me||!connected;
      liveChatInput.placeholder=!me?"ログインするとコメントできます":(connected?"コメントを入力":"接続中…");
    }
    if(liveChatSend)liveChatSend.disabled=!me||!connected;
  }
  function sendLiveViewerChat(){
    var i=$("liveChatInput");
    if(!i||!me)return;
    var t=i.value.trim().slice(0,200);
    if(!t)return;
    if(ws.readyState!==WebSocket.OPEN){
      if(status)status.textContent="⚠️ コメントサーバーに接続中です…";
      return;
    }
    ws.send(JSON.stringify({type:"chat",user:me.username,userId:me.id||"",avatarUrl:me.avatarUrl||"",text:t}));
    var chatList=$("liveChatList");
    if(chatList){
      var avatar=me.avatarUrl?String(me.avatarUrl):"";
      chatList.insertAdjacentHTML("beforeend",'<div class="liveChatMessage liveChatUserMessage">'+(avatar?'<img class="liveChatAvatar" src="'+esc(avatar)+'" alt="">':'<div class="liveChatAvatarFallback">👤</div>')+'<div><b>'+esc(me.username||"user")+'</b><p>'+esc(t)+'</p></div></div>');
      chatList.scrollTop=chatList.scrollHeight;
      var count=$("liveChatCount");if(count)count.textContent=String(chatList.children.length);
    }
    i.value="";
  }
  if(liveChatSend)liveChatSend.onclick=sendLiveViewerChat;
  if(liveChatInput)liveChatInput.addEventListener("keydown",function(e){
    if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendLiveViewerChat();}
  });
  updateLiveChatInputState();
  try{await api("/api/posts/"+encodeURIComponent(p.id)+"/view");await api("/api/posts/"+encodeURIComponent(p.id)+"/history",{method:"POST"});}catch(e){}
  $("viewerBack").onclick=function(){viewerClosing=true;if(reconnectTimer)clearTimeout(reconnectTimer);try{ws.close();if(pc)pc.close();}catch(e){}closeWork();};
}
