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

    $("adminUserCount").textContent=u.users.length+"人";
    $("users").innerHTML=u.users.map(function(x){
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
      var adminAvatar='<img class="adminUserAvatar" src="/api/profile/'+encodeURIComponent(x.username)+'/avatar" alt="" onerror="this.classList.add(\'avatarMissing\');this.removeAttribute(\'src\');">';
      return '<article class="adminUserCard"><div class="adminUserTop"><div class="adminUserIdentity">'+adminAvatar+'<div><div class="adminUserName">'+esc(x.username)+'</div><div class="adminUserMeta">'+esc(roleLabel)+' ・ '+(x.banned?"🚫 BAN中":"● ACTIVE")+'</div></div></div><span class="adminUserId">ID: '+esc(x.id)+'</span></div><div class="adminPermTitle">ロール</div><select class="adminRoleSelect" data-role-user="'+esc(x.id)+'">'+options+'</select><div class="adminUserActions"><button type="button" class="adminAction primaryAction" data-save-role="'+esc(x.id)+'">ロールを保存</button>'+banButton+'</div>'+(x.banned&&x.banReason?'<div class="adminBanReason">BAN理由：'+esc(x.banReason)+'</div>':'')+'</article>';
    }).join("")||'<div class="adminEmpty">ユーザーがいません。</div>';

    $("adminPostCount").textContent=p.length+"件";
    $("adminPosts").innerHTML=p.map(function(x){
      return '<article class="adminPostRow"><div class="adminPostMain"><div class="adminPostTitle">'+esc(x.title)+'</div><div class="adminPostMeta">'+esc(x.author)+'　・　'+esc(x.type)+'　・　👁 '+Number(x.viewsCount||0).toLocaleString()+'</div></div><button type="button" class="adminAction danger" data-delete="'+esc(x.id)+'">削除</button></article>';
    }).join("")||'<div class="adminEmpty">作品がありません。</div>';

    document.querySelectorAll("[data-delete]").forEach(function(btn){btn.addEventListener("click",function(){del(btn.getAttribute("data-delete"));});});
    document.querySelectorAll("[data-save-role]").forEach(function(btn){
      btn.addEventListener("click",async function(){
        var uid=btn.getAttribute("data-save-role");
        var select=document.querySelector('[data-role-user="'+uid+'"]');