const express=require("express");
const session=require("express-session");
const pgSession=require("connect-pg-simple")(session);
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const multer=require("multer");
const fs=require("fs");
const path=require("path");
const http=require("http");
const WebSocket=require("ws");
const {Readable,Writable}=require("stream");

function cloudinaryVideoPlaybackUrl(url){
  const s=String(url||"");
  if(!(s.startsWith("https://res.cloudinary.com/")||s.startsWith("http://res.cloudinary.com/")))return url;
  if(!s.includes("/video/upload/"))return url;
  if(s.includes("/video/upload/f_mp4,vc_h264/"))return url;
  return s.replace("/video/upload/","/video/upload/f_mp4,vc_h264/");
}


// Cloudinary停止後も既存のアップロード処理を壊さないためのStorage互換層。
// 実体はSupabase Storageで、Cloudinaryには接続しない。
function storagePublicUrl(objectPath){
  const base=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
  const bucket=encodeURIComponent(String(process.env.SUPABASE_STORAGE_BUCKET||"nova-hub"));
  return base+"/storage/v1/object/public/"+bucket+"/"+String(objectPath).split("/").map(encodeURIComponent).join("/");
}
async function uploadToStorage(buffer,contentType,folder,originalName){
  const base=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
  const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
  const bucket=String(process.env.SUPABASE_STORAGE_BUCKET||"nova-hub").trim();
  if(!base||!key||!bucket)throw new Error("Supabase Storageの環境変数が設定されていません");
  const ext=path.extname(String(originalName||"")).toLowerCase().replace(/[^a-z0-9.]/g,"").slice(0,12);
  const objectPath=String(folder||"nova-hub").replace(/^\/+|\/+$/g,"")+"/"+id()+ext;
  const url=base+"/storage/v1/object/"+encodeURIComponent(bucket)+"/"+objectPath.split("/").map(encodeURIComponent).join("/");
  const response=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+key,apikey:key,"Content-Type":contentType||"application/octet-stream","x-upsert":"false"},body:buffer});
  if(!response.ok){const detail=await response.text().catch(()=>"");throw new Error("Supabase Storageへの保存に失敗しました: "+response.status+" "+detail.slice(0,300));}
  return {secure_url:storagePublicUrl(objectPath),public_id:objectPath};
}
const cloudinary={uploader:{upload_stream:(options,callback)=>{
  const chunks=[];
  const writable=new Writable({write(chunk,enc,done){chunks.push(Buffer.from(chunk));done();}});
  writable.on("finish",async()=>{
    try{
      const folder=String(options?.folder||"nova-hub");
      const result=await uploadToStorage(Buffer.concat(chunks),options?.content_type||"application/octet-stream",folder,"upload.bin");
      callback(null,result);
    }catch(e){callback(e);}
  });
  return writable;
}}};
const streamifier={createReadStream:buffer=>Readable.from(buffer)};

const app=express();
app.set("trust proxy",1);
const PORT=process.env.PORT||10000;
const useDB=!!process.env.DATABASE_URL;
const useCloudinary=!!(process.env.SUPABASE_URL&&process.env.SUPABASE_SERVICE_ROLE_KEY&&process.env.SUPABASE_STORAGE_BUCKET);
const data=path.join(__dirname,"data");
const uploads=path.join(__dirname,"uploads");
fs.mkdirSync(data,{recursive:true});
fs.mkdirSync(uploads,{recursive:true});

const jf=n=>path.join(data,n);
const read=(n,d)=>{try{return JSON.parse(fs.readFileSync(jf(n),"utf8"))}catch{return d}};
let users=read("users.json",[]);
let posts=read("posts.json",[]);
const save=(n,v)=>fs.writeFileSync(jf(n),JSON.stringify(v,null,2));
const id=()=>Math.random().toString(36).slice(2)+Date.now().toString(36);

const pool=useDB?new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.DATABASE_URL.includes("localhost")?false:{rejectUnauthorized:false}
}):null;

async function initDB(){
  if(!pool)return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'viewer',
      permissions TEXT NOT NULL DEFAULT '[]',
      banned BOOLEAN NOT NULL DEFAULT FALSE,
      ban_reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS posts(
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      author TEXT NOT NULL,
      author_id TEXT NOT NULL,
      file_url TEXT,
      thumbnail_url TEXT,
      comments_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      views_count INTEGER NOT NULL DEFAULT 0,
      html_content TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS banned BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS html_content TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS comments_enabled BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS views_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS file_urls TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public';
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS chapters TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS subtitle_url TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS transcript TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS live_room TEXT;
    ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_short BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE IF NOT EXISTS subscriptions(subscriber_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,channel_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(subscriber_id,channel_id));
    CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',post_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),read_at TIMESTAMPTZ);
    ALTER TABLE notifications ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS watch_history(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,watched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(user_id,post_id));
    CREATE TABLE IF NOT EXISTS playlists(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,is_public BOOLEAN NOT NULL DEFAULT FALSE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS playlist_items(playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,position INTEGER NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(playlist_id,post_id));
    CREATE TABLE IF NOT EXISTS not_interested(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,PRIMARY KEY(user_id,post_id));
    CREATE TABLE IF NOT EXISTS post_view_events(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE INDEX IF NOT EXISTS idx_post_view_events_lookup ON post_view_events(user_id,post_id,viewed_at DESC);

    CREATE TABLE IF NOT EXISTS user_sessions(
      sid VARCHAR NOT NULL PRIMARY KEY,
      sess JSON NOT NULL,
      expire TIMESTAMP(6) NOT NULL
    );
    CREATE TABLE IF NOT EXISTS post_reactions(
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reaction TEXT NOT NULL CHECK(reaction IN ('like','dislike')),
      PRIMARY KEY(post_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS saved_posts(
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(post_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS comments(
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE;
    ALTER TABLE comments ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE IF NOT EXISTS profiles(
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      avatar_url TEXT,
      bio TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS bug_reports(
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      username TEXT NOT NULL DEFAULT 'ゲスト',
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      page_url TEXT NOT NULL DEFAULT '',
      page_name TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL DEFAULT '',
      browser TEXT NOT NULL DEFAULT '',
      screenshot_url TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS page_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS page_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS device TEXT NOT NULL DEFAULT '';
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS browser TEXT NOT NULL DEFAULT '';
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS screenshot_url TEXT;
    ALTER TABLE bug_reports ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';
  `);
  // 一度だけ完全初期化するための安全な起動スイッチ。
  // Renderで RESET_ALL_DATA=true を設定した起動時だけ、アプリの保存データを全消去する。
  // テーブル構造・機能・コードは削除しない。
  if(String(process.env.RESET_ALL_DATA||"").toLowerCase()==="true"){
    await pool.query("BEGIN");
    try{
      await pool.query("DELETE FROM user_sessions");
      await pool.query("DELETE FROM post_view_events");
      await pool.query("DELETE FROM not_interested");
      await pool.query("DELETE FROM playlist_items");
      await pool.query("DELETE FROM playlists");
      await pool.query("DELETE FROM saved_posts");
      await pool.query("DELETE FROM post_reactions");
      await pool.query("DELETE FROM comments");
      await pool.query("DELETE FROM notifications");
      await pool.query("DELETE FROM subscriptions");
      await pool.query("DELETE FROM profiles");
      await pool.query("DELETE FROM posts");
      await pool.query("DELETE FROM users");
      await pool.query("COMMIT");
      console.log("RESET_ALL_DATA: all application data cleared; schema and features preserved");
    }catch(e){
      await pool.query("ROLLBACK");
      throw e;
    }
  }

  const r=await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE role='superadmin'");
  if(!r.rows[0].n){
    const username=process.env.SUPERADMIN_USERNAME||"admin";
    const password=process.env.SUPERADMIN_PASSWORD;
    if(!password)throw new Error("SUPERADMIN_PASSWORD is required when DATABASE_URL is set");
    await pool.query(
      "INSERT INTO users(id,username,password_hash,role,permissions,banned,ban_reason) VALUES($1,$2,$3,'superadmin',$4,FALSE,'')",
      [id(),username,bcrypt.hashSync(password,10),JSON.stringify(["SUPER ADMIN"])]
    );
  }
  await pool.query("UPDATE users SET permissions=$1 WHERE role='superadmin' AND (permissions IS NULL OR permissions='[]')",[JSON.stringify(["SUPER ADMIN"])]);
}
async function getUsers(){
  if(useDB){
    const r=await pool.query("SELECT id,username,password_hash AS \"passwordHash\",role,permissions,banned,ban_reason AS \"banReason\" FROM users ORDER BY created_at");
    return r.rows;
  }
  return users;
}
async function getPosts(){
  if(useDB){
    const r=await pool.query("SELECT p.id,p.title,p.description,p.type,p.author,p.author_id AS \"authorId\",p.file_url AS \"fileUrl\",p.file_urls AS \"fileUrls\",p.thumbnail_url AS \"thumbnailUrl\",p.comments_enabled AS \"commentsEnabled\",p.views_count AS \"viewsCount\",p.created_at AS \"createdAt\",p.visibility AS \"visibility\",p.scheduled_at AS \"scheduledAt\",p.chapters AS \"chapters\",p.subtitle_url AS \"subtitleUrl\",p.transcript AS \"transcript\",p.live_room AS \"liveRoom\",p.is_short AS \"isShort\",pr.avatar_url AS \"avatarUrl\" FROM posts p LEFT JOIN profiles pr ON pr.user_id=p.author_id ORDER BY p.created_at DESC");
    return r.rows.map(x=>({...x,fileUrls:(()=>{try{const a=JSON.parse(x.fileUrls||"");if(Array.isArray(a)&&a.length)return a;}catch(e){}return x.fileUrl?[x.fileUrl]:[];})(),createdAt:new Date(x.createdAt).toISOString(),scheduledAt:x.scheduledAt?new Date(x.scheduledAt).toISOString():null,commentsEnabled:x.commentsEnabled!==false,viewsCount:Number(x.viewsCount||0),isShort:!!x.isShort})).filter(x=>x.visibility!=="private"&&(!x.scheduledAt||new Date(x.scheduledAt)<=new Date()));
  }
  return [...posts].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
const safe=u=>({id:u.id,username:u.username,role:normalizeRole(u.role),roleLabel:roleLabel(u.role),permissions:(()=>{try{const a=JSON.parse(u.permissions||"[]");return Array.isArray(a)?a:[]}catch(e){return []}})(),banned:!!u.banned,banReason:u.banReason||""});
const storage=multer.diskStorage({
  destination:(req,file,cb)=>cb(null,uploads),
  filename:(req,file,cb)=>{
    const ext=path.extname(file.originalname||"").slice(0,12).replace(/[^a-zA-Z0-9._-]/g,"");
    cb(null,id()+ext);
  }
});
const upload=multer({storage,limits:{fileSize:200*1024*1024}});
const memoryUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:200*1024*1024}});
app.use(express.json({limit:"1mb"}));
app.use(express.urlencoded({extended:true}));
app.use(session({
  secret:process.env.SESSION_SECRET||"change-this-session-secret",
  resave:false,
  saveUninitialized:false,
  rolling:true,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:1000*60*60*24*365},
  ...(pool?{store:new pgSession({pool,tableName:"user_sessions",createTableIfMissing:true})}:{})
}));
app.use("/uploads",express.static(uploads));
app.use(express.static(path.join(__dirname,"public"),{
  setHeaders(res,filePath){
    // HTML/JS/CSSをブラウザやRender/CDNに古い状態で残さない。
    // 特にゲーム表示処理の更新を確実に反映させるため、公開ファイルは常に最新を取得させる。
    res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Pragma","no-cache");
  }
}));

const normalizeRole=r=>String(r||"").toLowerCase()==="superadmin"?"superadmin":String(r||"").toLowerCase()==="creator"?"creator":"viewer";
const roleLabel=r=>normalizeRole(r)==="superadmin"?"SUPER ADMIN":normalizeRole(r)==="creator"?"CREATOR":"VIEWER";

const login=async(req,res,next)=>{
  if(!req.session.uid)return res.status(401).json({error:"ログインが必要です"});
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  if(!u){req.session.destroy(()=>{});return res.status(401).json({error:"セッションが無効です。再ログインしてください"});}
  if(u.banned){
    req.session.destroy(()=>{});
    return res.status(403).json({error:"このアカウントはBANされています",banReason:u.banReason||""});
  }
  req.user=u;
  next();
};

const creator=async(req,res,next)=>{
  await login(req,res,()=>{
    const role=normalizeRole(req.user?.role);
    if(role!=="superadmin"&&role!=="creator")return res.status(403).json({error:"CREATOR以上の権限が必要です"});
    next();
  });
};

async function verifyMediaUrl(url,expectedType){
  if(!url||!/^https?:\/\//i.test(String(url))) return {ok:!!url, status:null, contentType:null};
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
    const r=await fetch(String(url),{redirect:"follow",signal:controller.signal,headers:{Range:"bytes=0-1"}});
    const ct=(r.headers.get("content-type")||"").split(";")[0].toLowerCase();
    const wanted=expectedType==="image" ? ct.startsWith("image/") :
      expectedType==="video" ? (ct.startsWith("video/")||ct==="application/octet-stream") : true;
    return {ok:(r.ok||r.status===206)&&wanted,status:r.status,contentType:ct};
  }catch(e){
    return {ok:false,status:null,contentType:null,error:e.name==="AbortError"?"timeout":String(e.message||e)};
  }finally{clearTimeout(timer);}
}

async function verifyUploadedAsset(result,expectedType){
  if(!result?.secure_url) throw new Error("保存先からURLを取得できませんでした");
  const check=await verifyMediaUrl(result.secure_url,expectedType);
  if(!check.ok) throw new Error("保存したファイルを確認できませんでした");
  return result;
}

const admin=async(req,res,next)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  if(!u||u.role!=="superadmin")return res.status(403).json({error:"スーパーAdmin権限が必要です"});
  if(u.banned){
    req.session.destroy(()=>{});
    return res.status(403).json({error:"このアカウントはBANされています",banReason:u.banReason||""});
  }
  next();
};

app.get("/api/admin/media-diagnostics",login,admin,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  try{
    const r=await pool.query('SELECT id,title,type,file_url AS "fileUrl",file_urls AS "fileUrls",thumbnail_url AS "thumbnailUrl" FROM posts ORDER BY created_at DESC');
    const results=[];
    for(const p of r.rows){
      let urls=[];
      try{const a=JSON.parse(p.fileUrls||"");if(Array.isArray(a))urls=a.filter(Boolean);}catch(e){}
      if(!urls.length&&p.fileUrl)urls=[p.fileUrl];
      const checked=[];
      for(const u of urls.slice(0,20)){
        const v=await verifyMediaUrl(u,p.type);
        checked.push({ok:v.ok,status:v.status,contentType:v.contentType});
      }
      let thumb=null;
      if(p.thumbnailUrl)thumb=await verifyMediaUrl(p.thumbnailUrl,"image");
      results.push({id:p.id,title:p.title,type:p.type,fileCount:urls.length,file:checked,thumbnail:thumb});
    }
    res.json({ok:true,count:results.length,results});
  }catch(e){
    console.error("media diagnostics error:",e);
    res.status(500).json({error:"メディア診断に失敗しました"});
  }
});

app.get("/api/health",(req,res)=>res.json({ok:true,database:useDB,storage:useCloudinary,storageProvider:useCloudinary?"supabase":"none"}));

app.get("/api/me",async(req,res)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  if(u?.banned){
    req.session.destroy(()=>{});
    return res.status(403).json({error:"このアカウントはBANされています",banReason:u.banReason||""});
  }
  res.json({user:u?safe(u):null});
});

app.post("/api/register",async(req,res)=>{
  const username=String(req.body.username||"").trim();
  const password=String(req.body.password||"");
  if(username.length<2||username.length>24||password.length<6)return res.status(400).json({error:"ユーザー名は2〜24文字、パスワードは6文字以上"});
  const us=await getUsers();
  if(us.some(u=>u.username.toLowerCase()===username.toLowerCase()))return res.status(409).json({error:"そのユーザー名は使用されています"});
  const u={id:id(),username,passwordHash:bcrypt.hashSync(password,10),role:"viewer",permissions:"[]",banned:false,banReason:""};
  if(useDB)await pool.query("INSERT INTO users(id,username,password_hash,role,permissions,banned,ban_reason) VALUES($1,$2,$3,$4,$5,$6,$7)",[u.id,u.username,u.passwordHash,u.role,u.permissions,u.banned,u.banReason]);
  else{users.push(u);save("users.json",users)}
  req.session.uid=u.id;
  res.json({user:safe(u)});
});

app.post("/api/login",async(req,res)=>{
  const username=String(req.body.username||"").trim();
  const password=String(req.body.password||"");
  const us=await getUsers();
  const u=us.find(x=>x.username.toLowerCase()===username.toLowerCase());
  if(!u||!bcrypt.compareSync(password,u.passwordHash))return res.status(401).json({error:"ログイン情報が違います"});
  if(u.banned)return res.status(403).json({error:"このアカウントはBANされています",banReason:u.banReason||""});
  req.session.uid=u.id;
  res.json({user:safe(u)});
});

app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.get("/api/posts",login,async(req,res)=>{
  const ps=await getPosts();
  if(useDB){
    const ids=ps.map(p=>p.id);
    if(ids.length){
      const r=await pool.query("SELECT post_id,reaction,COUNT(*)::int AS n FROM post_reactions WHERE post_id=ANY($1) GROUP BY post_id,reaction",[ids]);
      const m={}; r.rows.forEach(x=>{m[x.post_id]??={like:0,dislike:0};m[x.post_id][x.reaction]=x.n});
      const sv=await pool.query("SELECT post_id FROM saved_posts WHERE user_id=$1 AND post_id=ANY($2)",[req.session.uid,ids]);
      const mr=await pool.query("SELECT post_id,reaction FROM post_reactions WHERE user_id=$1 AND post_id=ANY($2)",[req.session.uid,ids]);
      const mine={};mr.rows.forEach(x=>mine[x.post_id]=x.reaction);
      const saved=new Set(sv.rows.map(x=>x.post_id));
      ps.forEach(p=>{p.likes=m[p.id]?.like||0;p.dislikes=m[p.id]?.dislike||0;p.myReaction=mine[p.id]||null;p.saved=saved.has(p.id);});
    }
  } else ps.forEach(p=>{p.likes=0;p.dislikes=0;p.myReaction=null;p.saved=false;});
  res.json({posts:ps});
});
app.put("/api/posts/:id",creator,(useCloudinary?memoryUpload:upload).fields([{name:"file",maxCount:500},{name:"thumbnail",maxCount:1}]),async(req,res)=>{
  try{
    const us=await getUsers(),u=us.find(x=>x.id===req.session.uid),ps=await getPosts(),p=ps.find(x=>String(x.id)===String(req.params.id));
    if(!p||String(p.authorId)!==String(u.id))return res.status(404).json({error:"自分の作品が見つかりません"});
    const title=String(req.body.title??p.title).trim(),description=String(req.body.description??p.description??"").slice(0,2000);
    const commentsEnabled=String(req.body.commentsEnabled??(p.commentsEnabled!==false?"true":"false"))!=="false";
    if(!title||title.length>120)return res.status(400).json({error:"タイトルは1〜120文字で入力してください"});
    const reqFiles=req.files?.file||[],thumbFile=req.files?.thumbnail?.[0];
    let fileUrl=p.fileUrl||null,fileUrls=Array.isArray(p.fileUrls)&&p.fileUrls.length?p.fileUrls.slice():[],htmlContent=p.htmlContent||null;
    if(useDB&&p.type==="game"){const hr=await pool.query('SELECT html_content AS "htmlContent" FROM posts WHERE id=$1',[p.id]);htmlContent=hr.rows[0]?.htmlContent||null;}
    if(reqFiles.length){
      if(p.type==="game"){
        const f=reqFiles[0],name=String(f.originalname||"").toLowerCase(),mime=String(f.mimetype||"").toLowerCase();
        if(!(/\.(html?|xhtml)$/.test(name)||mime.includes("html")))return res.status(400).json({error:"ゲームはHTMLファイルを選択してください"});
        htmlContent=f.buffer.toString("utf8");fileUrl=null;fileUrls=[];
      }else if(useCloudinary){
        fileUrls=[];
        for(const f of reqFiles){
          const resourceType=p.type==="video"?"video":(p.type==="image"?"image":(p.type==="manga"&&String(f.mimetype||"").toLowerCase().startsWith("image/")?"image":"raw"));
          const uploaded=await new Promise((resolve,reject)=>{
            const st=cloudinary.uploader.upload_stream({folder:"nova-hub",resource_type:resourceType,content_type:f.mimetype},(err,result)=>err?reject(err):resolve(result));
            streamifier.createReadStream(f.buffer).pipe(st);
          });
          fileUrls.push(uploaded.secure_url);
        }
        fileUrl=fileUrls[0]||null;
      }else{fileUrls=reqFiles.map(f=>"/uploads/"+f.filename);fileUrl=fileUrls[0]||null;}
    }
    let thumbnailUrl=p.thumbnailUrl||null;
    if(thumbFile){
      if(useCloudinary){
        const tr=await new Promise((resolve,reject)=>{
          const st=cloudinary.uploader.upload_stream({folder:"nova-hub/thumbnails",resource_type:"image",content_type:thumbFile.mimetype},(err,result)=>err?reject(err):resolve(result));
          streamifier.createReadStream(thumbFile.buffer).pipe(st);
        });
        thumbnailUrl=tr.secure_url;
      }else thumbnailUrl="/uploads/"+thumbFile.filename;
    }
    if(useDB)await pool.query("UPDATE posts SET title=$1,description=$2,comments_enabled=$3,file_url=$4,file_urls=$5,thumbnail_url=$6,html_content=$7 WHERE id=$8 AND author_id=$9",[title,description,commentsEnabled,fileUrl,JSON.stringify(fileUrls),thumbnailUrl,htmlContent,p.id,u.id]);
    else{
      const target=posts.find(x=>String(x.id)===String(p.id));
      if(!target)return res.status(404).json({error:"作品が見つかりません"});
      Object.assign(target,{title,description,commentsEnabled,fileUrl,fileUrls,thumbnailUrl,htmlContent});save("posts.json",posts);
    }
    res.json({ok:true});
  }catch(e){console.error("post edit error:",e);res.status(500).json({error:"作品を更新できませんでした"});}
});
app.delete("/api/posts/:id",creator,async(req,res)=>{
  if(useDB){
    const r=await pool.query("DELETE FROM posts WHERE id=$1 AND author_id=$2 RETURNING id",[req.params.id,req.session.uid]);
    if(!r.rowCount)return res.status(404).json({error:"自分の作品が見つかりません"});
  }else{
    const before=posts.length;
    posts=posts.filter(function(x){return !(String(x.id)===String(req.params.id)&&String(x.authorId)===String(req.session.uid));});
    if(posts.length===before)return res.status(404).json({error:"自分の作品が見つかりません"});
    save("posts.json",posts);
  }
  res.json({ok:true});
});

app.get("/api/posts/:id/comments",login,async(req,res)=>{
  if(!useDB)return res.json({comments:[]});
  const p=(await getPosts()).find(x=>x.id===req.params.id);
  if(!p)return res.status(404).json({error:"作品が見つかりません"});
  if(p.commentsEnabled===false)return res.status(403).json({error:"コメントは無効です"});
  const r=await pool.query("SELECT c.id,c.user_id AS \"userId\",c.username,c.body,c.parent_id AS \"parentId\",c.pinned,c.created_at AS \"createdAt\",pr.avatar_url AS \"avatarUrl\" FROM comments c LEFT JOIN profiles pr ON pr.user_id=c.user_id WHERE c.post_id=$1 ORDER BY c.pinned DESC,c.created_at ASC",[req.params.id]);
  res.json({comments:r.rows.map(x=>({...x,createdAt:new Date(x.createdAt).toISOString()}))});
});
app.post("/api/posts/:id/comments",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"コメント機能はデータベース接続時に利用できます"});
  const p=(await getPosts()).find(x=>x.id===req.params.id);
  if(!p)return res.status(404).json({error:"作品が見つかりません"});
  if(p.commentsEnabled===false)return res.status(403).json({error:"コメントは無効です"});
  const body=String(req.body.body||"").trim().slice(0,1000);
  if(!body)return res.status(400).json({error:"コメントを入力してください"});
  const u=(await getUsers()).find(x=>x.id===req.session.uid);
  const r=await pool.query("INSERT INTO comments(id,post_id,user_id,username,body) VALUES($1,$2,$3,$4,$5) RETURNING id,username,body,created_at AS \"createdAt\"",[id(),p.id,u.id,u.username,body]);
  res.json({comment:{...r.rows[0],userId:u.id,avatarUrl:null,createdAt:new Date(r.rows[0].createdAt).toISOString()}});
});
app.delete("/api/posts/:id/comments/:commentId",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"コメント機能はデータベース接続時に利用できます"});
  const r=await pool.query("DELETE FROM comments WHERE id=$1 AND post_id=$2 AND user_id=$3 RETURNING id",[req.params.commentId,req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(403).json({error:"自分のコメントだけ削除できます"});
  res.json({ok:true});
});
app.delete("/api/posts/:id/comments/:commentId",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"コメント機能はデータベース接続時に利用できません"});
  const r=await pool.query("DELETE FROM comments WHERE id=$1 AND post_id=$2 AND user_id=$3 RETURNING id",[req.params.commentId,req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(403).json({error:"自分のコメントだけ削除できます"});
  res.json({ok:true});
});
app.post("/api/posts/:id/reaction",login,async(req,res)=>{
  if(!useDB)return res.json({ok:true});
  const reaction=String(req.body.reaction||"");
  if(!["like","dislike","none"].includes(reaction))return res.status(400).json({error:"不正なリアクションです"});
  if(reaction==="none")await pool.query("DELETE FROM post_reactions WHERE post_id=$1 AND user_id=$2",[req.params.id,req.session.uid]);
  else await pool.query("INSERT INTO post_reactions(post_id,user_id,reaction) VALUES($1,$2,$3) ON CONFLICT(post_id,user_id) DO UPDATE SET reaction=EXCLUDED.reaction",[req.params.id,req.session.uid,reaction]);
  res.json({ok:true});
});
app.post("/api/posts/:id/save",login,async(req,res)=>{
  if(!useDB)return res.json({saved:false});
  const row=await pool.query("SELECT 1 FROM saved_posts WHERE post_id=$1 AND user_id=$2",[req.params.id,req.session.uid]);
  if(row.rowCount)await pool.query("DELETE FROM saved_posts WHERE post_id=$1 AND user_id=$2",[req.params.id,req.session.uid]);
  else await pool.query("INSERT INTO saved_posts(post_id,user_id) VALUES($1,$2)",[req.params.id,req.session.uid]);
  res.json({saved:!row.rowCount});
});
app.get("/api/saved",login,async(req,res)=>{
  if(!useDB)return res.json({posts:[]});
  const r=await pool.query("SELECT p.id,p.title,p.description,p.type,p.author,p.author_id AS \"authorId\",p.file_url AS \"fileUrl\",p.thumbnail_url AS \"thumbnailUrl\",p.comments_enabled AS \"commentsEnabled\",p.views_count AS \"viewsCount\",p.created_at AS \"createdAt\" FROM posts p JOIN saved_posts s ON s.post_id=p.id WHERE s.user_id=$1 ORDER BY s.created_at DESC",[req.session.uid]);
  res.json({posts:r.rows});
});
app.post("/api/posts/:id/view",login,async(req,res)=>{
  if(!useDB)return res.json({ok:true,count:0,counted:false});
  const postId=req.params.id;
  const exists=await pool.query("SELECT 1 FROM posts WHERE id=$1",[postId]);
  if(!exists.rowCount)return res.status(404).json({error:"作品が見つかりません"});
  const recent=await pool.query("SELECT 1 FROM post_view_events WHERE user_id=$1 AND post_id=$2 AND viewed_at>NOW()-INTERVAL '30 minutes' LIMIT 1",[req.session.uid,postId]);
  if(recent.rowCount){
    const r=await pool.query("SELECT views_count AS count FROM posts WHERE id=$1",[postId]);
    return res.json({ok:true,count:Number(r.rows[0]?.count||0),counted:false});
  }
  await pool.query("INSERT INTO post_view_events(user_id,post_id) VALUES($1,$2)",[req.session.uid,postId]);
  const r=await pool.query("UPDATE posts SET views_count=views_count+1 WHERE id=$1 RETURNING views_count AS count",[postId]);
  res.json({ok:true,count:Number(r.rows[0]?.count||0),counted:true});
});
app.get("/api/profile/:username",login,async(req,res)=>{
  const u=(await getUsers()).find(x=>x.username.toLowerCase()===String(req.params.username).toLowerCase());
  if(!u)return res.status(404).json({error:"ユーザーが見つかりません"});
  if(!useDB)return res.json({profile:{username:u.username,avatarUrl:null,bio:""}});
  const r=await pool.query("SELECT avatar_url AS \"avatarUrl\",bio FROM profiles WHERE user_id=$1",[u.id]);
  res.json({profile:{username:u.username,avatarUrl:r.rows[0]?.avatarUrl||null,bio:r.rows[0]?.bio||""}});
});


app.get("/api/subscriptions",login,async(req,res)=>{
  if(!useDB)return res.json({channels:[]});
  const r=await pool.query("SELECT u.id,u.username,pr.avatar_url AS \"avatarUrl\" FROM subscriptions s JOIN users u ON u.id=s.channel_id LEFT JOIN profiles pr ON pr.user_id=u.id WHERE s.subscriber_id=$1 ORDER BY s.created_at DESC",[req.session.uid]);
  res.json({channels:r.rows});
});
app.post("/api/users/:id/subscribe",login,async(req,res)=>{
  if(!useDB)return res.json({subscribed:false});
  if(String(req.params.id)===String(req.session.uid))return res.status(400).json({error:"自分自身は登録できません"});
  const exists=await pool.query("SELECT 1 FROM subscriptions WHERE subscriber_id=$1 AND channel_id=$2",[req.session.uid,req.params.id]);
  if(exists.rowCount){await pool.query("DELETE FROM subscriptions WHERE subscriber_id=$1 AND channel_id=$2",[req.session.uid,req.params.id]);return res.json({subscribed:false});}
  await pool.query("INSERT INTO subscriptions(subscriber_id,channel_id) VALUES($1,$2)",[req.session.uid,req.params.id]);
  await pool.query("INSERT INTO notifications(id,user_id,kind,title,body) VALUES($1,$2,'subscription','新しいチャンネル登録','あなたのチャンネルが登録されました')",[id(),req.params.id]);
  res.json({subscribed:true});
});
app.post("/api/admin/notifications",admin,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const title=String(req.body?.title||"").trim().slice(0,120);
  const body=String(req.body?.body||"").trim().slice(0,2000);
  const target=String(req.body?.target||"all").trim();
  const targetUser=String(req.body?.user||"").trim();
  if(!title||!body)return res.status(400).json({error:"タイトルと本文を入力してください"});
  let usersQuery;
  if(target==="user"){
    if(!targetUser)return res.status(400).json({error:"送信先のユーザー名またはIDを入力してください"});
    usersQuery=await pool.query("SELECT id FROM users WHERE id=$1 OR username=$2 LIMIT 1",[targetUser,targetUser]);
    if(!usersQuery.rowCount)return res.status(404).json({error:"送信先ユーザーが見つかりません"});
  }else{
    usersQuery=await pool.query("SELECT id FROM users WHERE banned=FALSE");
  }
  const expiresAt=new Date(Date.now()+14*24*60*60*1000).toISOString();
  const values=usersQuery.rows.map(u=>[id(),u.id,"admin",title,body,expiresAt]);
  if(values.length){
    const placeholders=[]; const params=[];
    values.forEach((v,idx)=>{const base=idx*6;placeholders.push("($"+(base+1)+",$"+(base+2)+",$"+(base+3)+",$"+(base+4)+",$"+(base+5)+",$"+(base+6)+")");params.push(...v);});
    await pool.query("INSERT INTO notifications(id,user_id,kind,title,body,expires_at) VALUES "+placeholders.join(","),params);
  }
  res.json({ok:true,count:values.length});
});

app.get("/api/notifications",login,async(req,res)=>{
  if(useDB)await pool.query("DELETE FROM notifications WHERE expires_at IS NOT NULL AND expires_at <= NOW()");
  if(!useDB)return res.json({notifications:[]});
  const r=await pool.query("SELECT id,kind,title,body,post_id AS \"postId\",created_at AS \"createdAt\",read_at AS \"readAt\" FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",[req.session.uid]);
  res.json({notifications:r.rows});
});
app.post("/api/notifications/read",login,async(req,res)=>{
  if(useDB)await pool.query("UPDATE notifications SET read_at=NOW() WHERE user_id=$1 AND read_at IS NULL",[req.session.uid]);
  res.json({ok:true});
});
app.post("/api/posts/:id/history",login,async(req,res)=>{
  if(useDB)await pool.query("INSERT INTO watch_history(user_id,post_id) VALUES($1,$2) ON CONFLICT(user_id,post_id) DO UPDATE SET watched_at=NOW()",[req.session.uid,req.params.id]);
  res.json({ok:true});
});
app.get("/api/history",login,async(req,res)=>{
  if(!useDB)return res.json({posts:[]});
  const r=await pool.query("SELECT p.id,p.title,p.type,p.author,p.thumbnail_url AS \"thumbnailUrl\",p.views_count AS \"viewsCount\",h.watched_at AS \"watchedAt\" FROM watch_history h JOIN posts p ON p.id=h.post_id WHERE h.user_id=$1 ORDER BY h.watched_at DESC LIMIT 100",[req.session.uid]);
  res.json({posts:r.rows});
});
app.delete("/api/history",login,async(req,res)=>{
  if(useDB)await pool.query("DELETE FROM watch_history WHERE user_id=$1",[req.session.uid]);
  res.json({ok:true});
});


app.get("/api/playlists",login,async(req,res)=>{
  if(!useDB)return res.json({playlists:[]});
  const r=await pool.query("SELECT id,name,is_public AS \"isPublic\",created_at AS \"createdAt\" FROM playlists WHERE user_id=$1 ORDER BY created_at DESC",[req.session.uid]);res.json({playlists:r.rows});
});
app.put("/api/playlists/:id",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const name=String(req.body.name||"").trim().slice(0,80);
  if(!name)return res.status(400).json({error:"プレイリスト名を入力してください"});
  const r=await pool.query("UPDATE playlists SET name=$1 WHERE id=$2 AND user_id=$3 RETURNING id,name,is_public AS \"isPublic\"",[name,req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(404).json({error:"プレイリストがありません"});
  res.json({playlist:r.rows[0]});
});
app.delete("/api/playlists/:id",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const r=await pool.query("DELETE FROM playlists WHERE id=$1 AND user_id=$2 RETURNING id",[req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(404).json({error:"プレイリストがありません"});
  res.json({ok:true});
});
app.post("/api/playlists/:id/items",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const own=await pool.query("SELECT 1 FROM playlists WHERE id=$1 AND user_id=$2",[req.params.id,req.session.uid]);if(!own.rowCount)return res.status(404).json({error:"プレイリストがありません"});
  await pool.query("INSERT INTO playlist_items(playlist_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[req.params.id,req.body.postId]);res.json({ok:true});
});
app.delete("/api/playlists/:id/items/:postId",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const own=await pool.query("SELECT 1 FROM playlists WHERE id=$1 AND user_id=$2",[req.params.id,req.session.uid]);
  if(!own.rowCount)return res.status(404).json({error:"プレイリストがありません"});
  await pool.query("DELETE FROM playlist_items WHERE playlist_id=$1 AND post_id=$2",[req.params.id,req.params.postId]);
  res.json({ok:true});
});
app.get("/api/playlists/:id",login,async(req,res)=>{
  if(!useDB)return res.json({posts:[]});
  const own=await pool.query("SELECT 1 FROM playlists WHERE id=$1 AND user_id=$2",[req.params.id,req.session.uid]);if(!own.rowCount)return res.status(404).json({error:"プレイリストがありません"});
  const r=await pool.query("SELECT p.* FROM playlist_items i JOIN posts p ON p.id=i.post_id WHERE i.playlist_id=$1 ORDER BY i.position,i.created_at",[req.params.id]);res.json({posts:r.rows});
});
app.post("/api/posts/:id/not-interested",login,async(req,res)=>{
  if(useDB)await pool.query("INSERT INTO not_interested(user_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[req.session.uid,req.params.id]);
  res.json({ok:true});
});
app.get("/api/channel/:username",login,async(req,res)=>{
  const u=(await getUsers()).find(x=>x.username.toLowerCase()===String(req.params.username).toLowerCase());if(!u)return res.status(404).json({error:"ユーザーが見つかりません"});
  const profile=useDB?(await pool.query("SELECT avatar_url AS \"avatarUrl\",bio FROM profiles WHERE user_id=$1",[u.id])).rows[0]||{}:{};
  const ps=(await getPosts()).filter(p=>String(p.authorId)===String(u.id));
  const sub=useDB?(await pool.query("SELECT 1 FROM subscriptions WHERE subscriber_id=$1 AND channel_id=$2",[req.session.uid,u.id])).rowCount>0:false;
  const count=useDB?(await pool.query("SELECT COUNT(*)::int n FROM subscriptions WHERE channel_id=$1",[u.id])).rows[0].n:0;
  res.json({channel:{id:u.id,username:u.username,avatarUrl:profile.avatarUrl||null,bio:profile.bio||"",subscribed:sub,subscriberCount:count,posts:ps}});
});
app.post("/api/posts/:id/comment-reply",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const p=(await getPosts()).find(x=>x.id===req.params.id);if(!p||p.commentsEnabled===false)return res.status(404).json({error:"コメントできません"});
  const parent=String(req.body.parentId||"");const body=String(req.body.body||"").trim().slice(0,1000);if(!parent||!body)return res.status(400).json({error:"返信を入力してください"});
  const u=(await getUsers()).find(x=>x.id===req.session.uid);const r=await pool.query("INSERT INTO comments(id,post_id,user_id,username,body,parent_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,username,body,parent_id AS \"parentId\",created_at AS \"createdAt\"",[id(),p.id,u.id,u.username,body,parent]);res.json({comment:r.rows[0]});
});
app.post("/api/comments/:id/pin",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const c=(await pool.query("SELECT c.post_id,p.author_id FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=$1",[req.params.id])).rows[0];if(!c||String(c.author_id)!==String(req.session.uid))return res.status(403).json({error:"投稿者のみ固定できます"});
  await pool.query("UPDATE comments SET pinned=false WHERE post_id=$1",[c.post_id]);await pool.query("UPDATE comments SET pinned=true WHERE id=$1",[req.params.id]);res.json({ok:true});
});


app.post("/api/posts/:id/publish-settings",creator,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const v=["public","private","unlisted"].includes(req.body.visibility)?req.body.visibility:"public";
  const scheduled=req.body.scheduledAt?new Date(req.body.scheduledAt):null;
  const r=await pool.query("UPDATE posts SET visibility=$1,scheduled_at=$2 WHERE id=$3 AND author_id=$4 RETURNING visibility,scheduled_at AS \"scheduledAt\"",[v,scheduled,req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(404).json({error:"作品が見つかりません"});res.json({settings:r.rows[0]});
});
app.post("/api/posts/:id/metadata",creator,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const chapters=Array.isArray(req.body.chapters)?JSON.stringify(req.body.chapters):null;
  const r=await pool.query("UPDATE posts SET chapters=$1,subtitle_url=$2,transcript=$3 WHERE id=$4 AND author_id=$5 RETURNING chapters,subtitle_url AS \"subtitleUrl\",transcript",[chapters,req.body.subtitleUrl||null,String(req.body.transcript||""),req.params.id,req.session.uid]);
  if(!r.rowCount)return res.status(404).json({error:"作品が見つかりません"});res.json({metadata:r.rows[0]});
});
app.post("/api/community",login,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const body=String(req.body.body||"").trim().slice(0,2000),poll=Array.isArray(req.body.options)?req.body.options.map(x=>String(x).slice(0,100)).filter(Boolean):[];
  if(!body)return res.status(400).json({error:"本文を入力してください"});
  await pool.query("CREATE TABLE IF NOT EXISTS community_posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,options TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  const r=await pool.query("INSERT INTO community_posts(id,user_id,body,options) VALUES($1,$2,$3,$4) RETURNING id,body,options,created_at AS \"createdAt\"",[id(),req.session.uid,body,JSON.stringify(poll)]);
  res.json({post:r.rows[0]});
});
app.get("/api/community",login,async(req,res)=>{
  if(!useDB)return res.json({posts:[]});
  await pool.query("CREATE TABLE IF NOT EXISTS community_posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,options TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  const r=await pool.query("SELECT c.id,c.body,c.options,c.created_at AS \"createdAt\",u.username FROM community_posts c JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC LIMIT 100");res.json({posts:r.rows});
});
app.get("/api/live/config",login,async(req,res)=>{
  const urls=String(process.env.LIVE_TURN_URL||"").split(",").map(x=>x.trim()).filter(Boolean);
  const username=String(process.env.LIVE_TURN_USERNAME||"").trim();
  const credential=String(process.env.LIVE_TURN_CREDENTIAL||"").trim();
  const servers=[
    {urls:"stun:stun.l.google.com:19302"},
    {urls:"stun:stun1.l.google.com:19302"},
    {urls:"stun:stun.cloudflare.com:3478"}
  ];
  if(urls.length&&username&&credential)servers.push({urls,username,credential});
  res.json({iceServers:servers,turnEnabled:urls.length>0&&!!username&&!!credential});
});

app.post("/api/live/start",login,memoryUpload.single("thumbnail"),async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"ライブ配信にはデータベースが必要です"});
  const room=id();const title=String(req.body.title||"NOVA HUB ライブ").trim().slice(0,120);
  const description=String(req.body.description||"").slice(0,2000);
  const postId=id();
  let thumbnailUrl=null;
  if(req.file){
    try{
      const stored=await uploadToStorage(req.file.buffer,req.file.mimetype,"live-thumbnails",req.file.originalname);
      thumbnailUrl=stored.secure_url;
    }catch(e){console.error("live thumbnail upload error:",e);return res.status(500).json({error:"ライブサムネイルを保存できませんでした"});}
  }
  await pool.query("INSERT INTO posts(id,title,description,type,author,author_id,file_url,file_urls,thumbnail_url,comments_enabled,views_count,html_content,created_at,visibility,live_room) SELECT $1,$2,$3,'video',u.username,u.id,NULL,'[]',$4,true,0,NULL,NOW(),'public',$5 FROM users u WHERE u.id=$6",[postId,title,description,thumbnailUrl,room,req.session.uid]);
  res.json({room,postId,thumbnailUrl});
});
app.post("/api/live/end",login,async(req,res)=>{
  const room=String(req.body.room||"");
  if(room){
    const peers=liveRooms.get(room);
    if(peers){
      const payload=JSON.stringify({type:"liveEnded"});
      for(const peer of peers){if(peer.readyState===WebSocket.OPEN)peer.send(payload);}
    }
    liveMeta.delete(room);
  }
  if(!useDB)return res.json({ok:true});
  await pool.query("DELETE FROM posts WHERE live_room=$1 AND author_id=$2",[room,req.session.uid]);res.json({ok:true});
});
app.get("/api/live",login,async(req,res)=>{if(!useDB)return res.json({lives:[]});const active=[];for(const [room,peers] of liveRooms.entries()){let host=false;for(const ws of peers){if(ws.role==="host"&&ws.readyState===WebSocket.OPEN){host=true;break;}}if(!host)continue;const r=await pool.query("SELECT p.id,p.title,p.author,p.live_room AS \"room\",p.description,p.thumbnail_url AS \"thumbnailUrl\",p.views_count AS \"viewsCount\",pr.avatar_url AS \"avatarUrl\" FROM posts p LEFT JOIN profiles pr ON pr.user_id=p.author_id WHERE p.live_room=$1 LIMIT 1",[room]);if(r.rowCount){const x=r.rows[0];x.avatarUrl=x.avatarUrl?"/api/profile/"+encodeURIComponent(x.author)+"/avatar":null;x.thumbnailUrl=x.thumbnailUrl?"/api/posts/"+encodeURIComponent(x.id)+"/thumbnail":null;active.push({...x,viewers:Math.max(0,peers.size-1)});}}res.json({lives:active});});
app.get("/api/live/:room",login,async(req,res)=>{
  if(!useDB)return res.status(404).json({error:"ライブがありません"});
  const r=await pool.query("SELECT p.id,p.title,p.author,p.live_room AS \"room\",p.description,p.thumbnail_url AS \"thumbnailUrl\",p.views_count AS \"viewsCount\",pr.avatar_url AS \"avatarUrl\" FROM posts p LEFT JOIN profiles pr ON pr.user_id=p.author_id WHERE p.live_room=$1",[req.params.room]);
  if(!r.rowCount)return res.status(404).json({error:"ライブは終了しています"});
  const x=r.rows[0];x.avatarUrl=x.avatarUrl?"/api/profile/"+encodeURIComponent(x.author)+"/avatar":null;x.thumbnailUrl=x.thumbnailUrl?"/api/posts/"+encodeURIComponent(x.id)+"/thumbnail":null;
  res.json({live:x});
});

app.get("/game/:id",async(req,res)=>{
  try{
    const ps=await getPosts();
    const p=ps.find(x=>String(x.id)===String(req.params.id));
    if(!p||p.type!=="game")return res.status(404).type("html").send("<!doctype html><html><body style='margin:0;background:#111;color:#fff;font-family:sans-serif;padding:24px'>ゲームが見つかりません。</body></html>");

    let html=null;
    if(useDB){
      const r=await pool.query('SELECT html_content AS "htmlContent",file_url AS "fileUrl" FROM posts WHERE id=$1',[p.id]);
      html=r.rows[0]?.htmlContent||null;
      if(!html&&r.rows[0]?.fileUrl) p.fileUrl=r.rows[0].fileUrl;
    }else{
      html=p.htmlContent||null;
    }

    if(!html&&p.fileUrl&&/^https?:\/\//i.test(p.fileUrl)){
      const remote=await fetch(p.fileUrl,{redirect:"follow"});
      if(!remote.ok)throw new Error("保存されたゲームファイルを取得できませんでした");
      html=await remote.text();
      if(useDB)await pool.query("UPDATE posts SET html_content=$1 WHERE id=$2",[html,p.id]);
    }

    if(!html)return res.status(404).type("html").send("<!doctype html><html><body style='margin:0;background:#111;color:#fff;font-family:sans-serif;padding:24px'>ゲームHTMLが保存されていません。</body></html>");

    // ゲームHTMLは元ファイルをそのまま返す。
    // Content-Security-Policyや強制baseは入れず、ゲーム自身の参照先を壊さない。
    res.status(200);
    res.type("html");
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("Content-Disposition","inline");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");
    return res.send(html);
  }catch(e){
    console.error("game route error:",e);
    res.status(500).type("html").send("<!doctype html><html><body style='margin:0;background:#111;color:#fff;font-family:sans-serif;padding:24px'><h2>ゲームを読み込めません</h2><p>"+String(e.message||e).replace(/[&<>]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[m]))+"</p></body></html>");
  }
});

app.get("/api/posts/:id/thumbnail",login,async(req,res)=>{
  try{
    const p=(await getPosts()).find(x=>x.id===req.params.id);
    if(!p)return res.status(404).send("作品がありません");

    const candidates=[];
    // 明示的に設定したサムネイルを最優先で表示する。
    // サムネイルが壊れている場合だけ、画像作品の元画像をフォールバックにする。
    if(p.thumbnailUrl)candidates.push(p.thumbnailUrl);
    if(p.type==="image"){
      if(Array.isArray(p.fileUrls))p.fileUrls.forEach(x=>candidates.push(x));
      if(p.fileUrl)candidates.push(p.fileUrl);
    }

    for(const source of candidates){
      if(!source)continue;
      if(!/^https?:\/\//i.test(source)){
        return res.redirect(source);
      }
      try{
        const remote=await fetch(source,{redirect:"follow"});
        if(!remote.ok)continue;
        const contentType=(remote.headers.get("content-type")||"image/jpeg").split(";")[0];
        if(!contentType.startsWith("image/"))continue;
        const buffer=Buffer.from(await remote.arrayBuffer());
        res.status(200);
        res.setHeader("Content-Type",contentType);
        res.setHeader("Content-Disposition","inline");
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("Cache-Control","no-store, no-transform");
        res.setHeader("Content-Length",String(buffer.length));
        return res.end(buffer);
      }catch(e){
        console.warn("thumbnail candidate failed:",e.message||e);
      }
    }
    return res.status(404).send("画像が見つかりません");
  }catch(e){
    console.error("thumbnail proxy error:",e);
    return res.status(502).send("サムネイルの読み込みに失敗しました");
  }
});

app.get("/api/profile/:username/avatar",login,async(req,res)=>{
  try{
    const u=(await getUsers()).find(x=>x.username.toLowerCase()===String(req.params.username).toLowerCase());
    if(!u)return res.status(404).send("ユーザーが見つかりません");
    if(!useDB)return res.status(404).send("アイコンがありません");
    const r=await pool.query("SELECT avatar_url AS \"avatarUrl\" FROM profiles WHERE user_id=$1",[u.id]);
    const avatarUrl=r.rows[0]?.avatarUrl;
    if(!avatarUrl)return res.status(404).send("アイコンがありません");
    if(!/^https?:\/\//i.test(avatarUrl))return res.redirect(avatarUrl);
    const remote=await fetch(avatarUrl,{redirect:"follow"});
    if(!remote.ok)return res.status(502).send("アイコンを取得できません");
    const contentType=remote.headers.get("content-type")||"image/jpeg";
    const buffer=Buffer.from(await remote.arrayBuffer());
    res.status(200);
    res.setHeader("Content-Type",contentType.split(";")[0]);
    res.setHeader("Content-Disposition","inline");
    res.setHeader("Cache-Control","public, max-age=3600");
    return res.send(buffer);
  }catch(e){
    console.error("avatar proxy error:",e);
    return res.status(502).send("アイコンの読み込みに失敗しました");
  }
});

app.get("/api/posts/:id/file",login,async(req,res)=>{
  // 複数画像・漫画ページは ?page=N で指定されたファイルを配信する。
  const requestedPage=Math.max(0,Number.parseInt(req.query.page||"0",10)||0);
  const ps=await getPosts();
  const p=ps.find(x=>x.id===req.params.id);
  if(!p||(!p.fileUrl&&!p.htmlContent&&!p.fileUrls?.length))return res.status(404).send("作品ファイルがありません");
  if(p.fileUrls?.length&&p.type!=="game"){
    const pageUrl=p.fileUrls[requestedPage]||p.fileUrls[0];
    p.fileUrl=pageUrl;
  }

  // HTMLゲームはCloudinaryのraw配信を使わず、NOVA HUB自身からHTMLとして返す。
  // これにより「HTMLファイルをダウンロード」ではなく、その場でゲームを表示できる。
  let gameHtml=p.htmlContent||null;
  if(p.type==="game"&&useDB){
    const hr=await pool.query("SELECT html_content AS \"htmlContent\" FROM posts WHERE id=$1",[p.id]);
    gameHtml=hr.rows[0]?.htmlContent||null;
  }
  if(p.type==="game"&&gameHtml){
    res.status(200);
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Cache-Control","no-store");
    return res.send(gameHtml);
  }

  // Cloudinary等の外部保存先は、そのままリダイレクトすると
  // HTMLゲームが「ダウンロード」扱いになることがあるため、ゲームだけサーバー経由で表示する。
  if(/^https?:\/\//i.test(p.fileUrl)){
    // Cloudinary画像はNOVA HUB側で再取得せず、元の配信URLをそのまま返す。
    // サーバー側fetchの失敗やContent-Type判定で画像が消えるのを防ぐ。
    if(p.type==="image" && /^https?:\/\//i.test(p.fileUrl)){
      res.redirect(302,p.fileUrl);
      return;
    }
    if(p.type==="game"){
      try{
        const remote=await fetch(p.fileUrl,{redirect:"follow"});
        if(!remote.ok)return res.status(502).send("ゲームファイルを読み込めませんでした");
        let body=await remote.text();

        // Cloudinaryのraw配信はダウンロード用ヘッダーになる場合があるため、
        // NOVA HUB側でHTMLとして再配信する。相対パスの画像・JS・CSSも動くようbaseを追加。
        if(!/<html[\s>]/i.test(body) && !/<body[\s>]/i.test(body)){
          return res.status(415).send("ゲームのHTMLファイルを読み込めませんでした");
        }
        const baseUrl=p.fileUrl.substring(0,p.fileUrl.lastIndexOf("/")+1);
        if(!/<base[\s>]/i.test(body)){
          if(/<head[\s>]/i.test(body)){
            body=body.replace(/<head([^>]*)>/i,'<head$1><base href="'+baseUrl.replace(/"/g,"&quot;")+'">');
          }else{
            body='<head><base href="'+baseUrl.replace(/"/g,"&quot;")+'"></head>'+body;
          }
        }

        // 既存のCloudinary保存ゲームも、最初に正常取得できた時点で
        // PostgreSQLへHTML本体を移し、次回からはCloudinaryを経由せず表示する。
        if(useDB&&p.type==="game"){
          await pool.query("UPDATE posts SET html_content=$1 WHERE id=$2 AND html_content IS NULL",[body,p.id]);
        }

        res.status(200);
        res.setHeader("Content-Type","text/html; charset=utf-8");
        res.setHeader("Content-Disposition","inline");
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("Cache-Control","no-store");
        return res.send(body);
      }catch(e){
        console.error("game proxy error:",e);
        return res.status(502).send("ゲームファイルの読み込みに失敗しました");
      }
    }
    // 外部保存先へ直接リダイレクトせず、NOVA HUB側で取得してインライン表示する。
    try{
      // 動画はSafari/iPadが必要とするRangeリクエストをそのままCloudinaryへ中継する。
      // ファイル全体を一度Buffer化せずストリーミングすることで、ダウンロード扱いを避けて再生する。
      const headers={};
      if(req.headers.range)headers.Range=req.headers.range;
      // Cloudinaryの元動画がHEVC/H.265やMOVでも、iPad/Safariで確実に再生できる
      // H.264 + MP4の派生動画を配信する。既存投稿にもそのまま効く。
      const sourceUrl=p.fileUrl;
      const remote=await fetch(sourceUrl,{redirect:"follow",headers});
      if(!remote.ok&&remote.status!==206)return res.status(502).send("作品ファイルを取得できませんでした");

      let contentType;
      const remoteType=(remote.headers.get("content-type")||"").split(";")[0].toLowerCase();
      if(p.type==="video") contentType="video/mp4";
      else if(p.type==="image") contentType=remoteType.startsWith("image/")?remoteType:"image/jpeg";
      else if(p.type==="manga") contentType=remoteType==="application/pdf"||/\.pdf(?:[?#]|$)/i.test(p.fileUrl||"")?"application/pdf":remoteType||"application/octet-stream";
      else contentType=remoteType||"application/octet-stream";

      res.status(remote.status===206?206:200);
      res.setHeader("Content-Type",contentType);
      res.setHeader("Content-Disposition","inline");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Cache-Control","no-store, no-transform");
      res.setHeader("Accept-Ranges","bytes");
      for(const h of ["content-length","content-range","etag","last-modified"]){
        const v=remote.headers.get(h);
        if(v)res.setHeader(h,v);
      }
      if(p.type==="image"||p.type==="manga"){
        const buffer=Buffer.from(await remote.arrayBuffer());
        // 既存の漫画画像は、アップロード時にapplication/octet-streamとして
        // 保存されている場合があるため、画像の先頭バイトからMIMEを補正する。
        if(p.type==="manga"){
          // Supabase Storage側のMIMEが誤っていても、実データの先頭バイトを優先して判定する。
          // これにより、既存投稿・新規投稿のどちらでも漫画ページを確実にインライン表示できる。
          if(buffer.length>=8 && buffer[0]===0x89 && buffer[1]===0x50 && buffer[2]===0x4e && buffer[3]===0x47) contentType="image/png";
          else if(buffer.length>=3 && buffer[0]===0xff && buffer[1]===0xd8 && buffer[2]===0xff) contentType="image/jpeg";
          else if(buffer.length>=6 && buffer.subarray(0,6).toString("ascii").match(/^GIF8[79]a$/)) contentType="image/gif";
          else if(buffer.length>=12 && buffer.subarray(0,4).toString("ascii")==="RIFF" && buffer.subarray(8,12).toString("ascii")==="WEBP") contentType="image/webp";
          else if(buffer.length>=4 && buffer.subarray(0,4).toString("ascii")==="%PDF") contentType="application/pdf";
          else if(!contentType || contentType==="application/octet-stream" || contentType==="text/plain") contentType="application/octet-stream";
        }
        res.setHeader("Content-Type",contentType);
        res.setHeader("Content-Length",String(buffer.length));
        return res.end(buffer);
      }
      if(remote.body){
        const {Readable}=require("stream");
        const stream=Readable.fromWeb(remote.body);
        stream.on("error",e=>{console.error("media stream error:",e);if(!res.headersSent)res.status(502);else res.destroy(e);});
        return stream.pipe(res);
      }
      return res.end();
    }catch(e){
      console.error("media proxy error:",e);
      return res.status(502).send("作品ファイルの読み込みに失敗しました");
    }
  }

  const filePath=path.join(__dirname,p.fileUrl.replace(/^\/uploads\//,""));
  if(!fs.existsSync(filePath))return res.status(404).send("作品ファイルが見つかりません");
  const ext=path.extname(filePath).toLowerCase();
  const mimeByExt={
    ".html":"text/html; charset=utf-8",".htm":"text/html; charset=utf-8",
    ".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",
    ".json":"application/json; charset=utf-8",
    ".pdf":"application/pdf",
    ".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",".svg":"image/svg+xml",
    ".mp4":"video/mp4",".webm":"video/webm",".mov":"video/quicktime",
    ".mp3":"audio/mpeg",".wav":"audio/wav",".ogg":"audio/ogg",
    ".zip":"application/zip"
  };
  let type=mimeByExt[ext];
  if(p.type==="game"){
    type="text/html; charset=utf-8";
  }else if(p.type==="image" && !type){
    type="image/*";
  }else if(p.type==="video" && !type){
    type="video/mp4";
  }else if(p.type==="manga" && !type){
    type="application/pdf";
  }
  if(!type)type="application/octet-stream";
  res.setHeader("Content-Type",type);
  res.setHeader("Content-Disposition","inline");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.sendFile(filePath);
});

app.get("/view/:id",login,async(req,res)=>{
  const ps=await getPosts();
  const p=ps.find(x=>x.id===req.params.id);
  if(!p||!p.fileUrl)return res.status(404).send("作品が見つかりません");
  const title=String(p.title).replace(/[&<>"]/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
  const file="/api/posts/"+encodeURIComponent(p.id)+"/file";
  let body="";
  if(p.type==="image") body='<img class="media image" src="'+file+'" alt="">';
  else if(p.type==="video") body='<video class="media" src="'+file+'" controls autoplay></video>';
  else if(p.type==="game") body='<iframe class="frame game" src="'+file+'" sandbox="allow-scripts allow-forms allow-pointer-lock allow-popups"></iframe>';
  else body='<iframe class="frame" src="'+file+'"></iframe>';
  res.type("html").send('<!doctype html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' - NOVA HUB</title><style>body{margin:0;background:#070a12;color:#eef2ff;font-family:system-ui,sans-serif;min-height:100vh}header{height:64px;display:flex;align-items:center;padding:0 18px;border-bottom:1px solid #20283a;box-sizing:border-box}main{height:calc(100vh - 64px);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}.media,.frame{width:100%;height:100%;max-width:1400px;max-height:100%;border:1px solid #20283a;border-radius:14px;background:#0b101b}.image{object-fit:contain}.game{border:0}h1{font-size:18px;margin:0}</style></head><body><header><h1>'+title+'</h1></header><main>'+body+'</main></body></html>');
});

app.post("/api/posts",creator,(useCloudinary?memoryUpload:upload).fields([{name:"file",maxCount:500},{name:"thumbnail",maxCount:1}]),async(req,res)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  const reqFiles=req.files?.file||[];
  const reqFile=reqFiles[0];
  const thumbFile=useCloudinary?req.files?.thumbnail?.[0]:req.files?.thumbnail?.[0];
  const type=String(req.body.type||"");
  const title=String(req.body.title||"").trim();
  if(title.length<1||title.length>120||!["manga","game","video","image"].includes(type)){
    if(reqFile&&!useCloudinary&&reqFile.path)fs.unlinkSync(reqFile.path);
    return res.status(400).json({error:"タイトルと正しい種類が必要です"});
  }
  let fileUrl=null;
  let fileUrls=[];
  let publicId=null;
  let htmlContent=null;
  const originalName=String(reqFile?.originalname||"").toLowerCase();
  const mimeType=String(reqFile?.mimetype||"").toLowerCase();
  const isHtmlGame=type==="game" && reqFile && (/\.(html?|xhtml)$/.test(originalName)||mimeType.includes("html"));
  if(reqFiles.length && !isHtmlGame){
    if(useCloudinary){
      for(const f of reqFiles){
        const resourceType=type==="video"?"video":(type==="image"?"image":(type==="manga"&&String(f.mimetype||"").toLowerCase().startsWith("image/")?"image":"raw"));
        const uploadResult=await new Promise((resolve,reject)=>{
          const st=cloudinary.uploader.upload_stream({folder:"nova-hub",resource_type:resourceType,content_type:f.mimetype||"application/octet-stream"},(err,result)=>err?reject(err):resolve(result));
          streamifier.createReadStream(f.buffer).pipe(st);
        });
        // Cloudinaryのsecure_urlをそのままDBへ保存する。
        // Render側からの追加検証は行わない（CloudinaryのURL検証が失敗して投稿自体を止めるのを防ぐ）。
        fileUrls.push(uploadResult.secure_url);
        if(!fileUrl)fileUrl=uploadResult.secure_url;
        if(!publicId)publicId=uploadResult.public_id;
      }
    }else{
      fileUrls=reqFiles.map(f=>"/uploads/"+f.filename);
      fileUrl=fileUrls[0]||null;
    }
  }
  if(isHtmlGame){
    htmlContent=reqFile.buffer.toString("utf8");
    fileUrl=null;
    publicId=null;
  }
  let thumbnailUrl=null;
  if(thumbFile){
    if(useCloudinary){
      const tr=await new Promise((resolve,reject)=>{
        const st=cloudinary.uploader.upload_stream({folder:"nova-hub/thumbnails",resource_type:"image",content_type:thumbFile.mimetype},(err,result)=>err?reject(err):resolve(result));
        streamifier.createReadStream(thumbFile.buffer).pipe(st);
      });
      thumbnailUrl=tr.secure_url;
    }else{
      thumbnailUrl="/uploads/"+thumbFile.filename;
    }
  }
  const commentsEnabled=String(req.body.commentsEnabled||"true")!=="false";
  const visibility=["public","private","unlisted"].includes(String(req.body.visibility||"public"))?String(req.body.visibility):"public";
  const scheduledAt=req.body.scheduledAt?new Date(req.body.scheduledAt):null;
  const subtitleUrl=String(req.body.subtitleUrl||"").trim().slice(0,2000)||null;
  const transcript=String(req.body.transcript||"").slice(0,20000);
  const isShort=String(req.body.isShort||"false")==="true";
  let chapters=null;
  if(req.body.chapters){try{const parsed=typeof req.body.chapters==="string"?JSON.parse(req.body.chapters):req.body.chapters;if(Array.isArray(parsed))chapters=JSON.stringify(parsed);}catch(e){}}
  if(!fileUrls.length&&fileUrl)fileUrls=[fileUrl];
  if(reqFiles.length&&!isHtmlGame&&!useCloudinary)return res.status(503).json({error:"画像・動画の保存先が未設定です。Supabase Storageを設定してください"});
  const p={id:id(),title,description:String(req.body.description||"").slice(0,2000),type,author:u.username,authorId:u.id,fileUrl,fileUrls,thumbnailUrl,htmlContent,commentsEnabled,viewsCount:0,publicId,createdAt:new Date().toISOString(),visibility,scheduledAt:scheduledAt?scheduledAt.toISOString():null,chapters,subtitleUrl,transcript,isShort};
  if(useDB)await pool.query(
    "INSERT INTO posts(id,title,description,type,author,author_id,file_url,file_urls,thumbnail_url,comments_enabled,views_count,html_content,created_at,visibility,scheduled_at,chapters,subtitle_url,transcript,is_short) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)",
    [p.id,p.title,p.description,p.type,p.author,p.authorId,p.fileUrl,JSON.stringify(p.fileUrls),p.thumbnailUrl,p.commentsEnabled,p.viewsCount,p.htmlContent,p.createdAt,p.visibility,p.scheduledAt,p.chapters,p.subtitleUrl,p.transcript,p.isShort]
  );
  else{posts.push(p);save("posts.json",posts)}
  res.json({post:p});
});

app.post("/api/profile",login,(useCloudinary?memoryUpload:upload).single("avatar"),async(req,res)=>{
  const bio=String(req.body.bio||"").slice(0,500);
  let avatarUrl=null;
  if(req.file){
    if(useCloudinary){
      const r=await new Promise((resolve,reject)=>{
        const st=cloudinary.uploader.upload_stream({folder:"nova-hub/avatars",resource_type:"image",content_type:req.file.mimetype},(err,result)=>err?reject(err):resolve(result));
        streamifier.createReadStream(req.file.buffer).pipe(st);
      });
      avatarUrl=r.secure_url;
    }else avatarUrl="/uploads/"+req.file.filename;
  }
  if(useDB){
    await pool.query("INSERT INTO profiles(user_id,avatar_url,bio) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET avatar_url=COALESCE(EXCLUDED.avatar_url,profiles.avatar_url),bio=EXCLUDED.bio",[req.session.uid,avatarUrl,bio]);
  }
  res.json({ok:true,avatarUrl,bio});
});
app.get("/api/admin/posts",admin,async(req,res)=>{
  // 管理センター専用。公開/非公開/限定公開を含む全作品を返す。
  // 一般公開用 /api/posts は従来どおり変更しない。
  if(useDB){
    const r=await pool.query(`SELECT p.id,p.title,p.description,p.type,p.author,p.author_id AS "authorId",p.file_url AS "fileUrl",p.file_urls AS "fileUrls",p.thumbnail_url AS "thumbnailUrl",p.comments_enabled AS "commentsEnabled",p.views_count AS "viewsCount",p.created_at AS "createdAt",p.visibility AS "visibility",p.scheduled_at AS "scheduledAt",p.chapters AS "chapters",p.subtitle_url AS "subtitleUrl",p.transcript AS "transcript",p.live_room AS "liveRoom",p.is_short AS "isShort",pr.avatar_url AS "avatarUrl" FROM posts p LEFT JOIN profiles pr ON pr.user_id=p.author_id ORDER BY p.created_at DESC`);
    return res.json({posts:r.rows.map(x=>({...x,fileUrls:(()=>{try{const a=JSON.parse(x.fileUrls||"");if(Array.isArray(a)&&a.length)return a;}catch(e){}return x.fileUrl?[x.fileUrl]:[];})(),createdAt:new Date(x.createdAt).toISOString(),scheduledAt:x.scheduledAt?new Date(x.scheduledAt).toISOString():null,commentsEnabled:x.commentsEnabled!==false,viewsCount:Number(x.viewsCount||0),isShort:!!x.isShort}))});
  }
  res.json({posts:[...posts].sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")))});
});
app.post("/api/bug-reports",memoryUpload.single("screenshot"),async(req,res)=>{
  const title=String(req.body?.title||"").trim().slice(0,120);
  const description=String(req.body?.description||"").trim().slice(0,5000);
  const pageUrl=String(req.body?.pageUrl||"").slice(0,1000);
  const pageName=String(req.body?.pageName||"").slice(0,200);
  const device=String(req.body?.device||"").slice(0,300);
  const browser=String(req.body?.browser||"").slice(0,500);
  if(!title||!description)return res.status(400).json({error:"件名と不具合の内容を入力してください"});
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  const username=u?.username||"ゲスト";
  const userId=u?.id||null;
  let screenshotUrl=null;
  if(req.file){
    try{
      if(!useCloudinary)throw new Error("画像保存先が設定されていません");
      const stored=await uploadToStorage(req.file.buffer,req.file.mimetype,"bug-reports",req.file.originalname);
      screenshotUrl=stored.secure_url;
    }catch(e){return res.status(500).json({error:"スクリーンショットを保存できませんでした"});}
  }
  const report={id:id(),userId,username,title,description,pageUrl,pageName,device,browser,screenshotUrl,status:"open",createdAt:new Date().toISOString()};
  if(useDB){
    await pool.query(
      "INSERT INTO bug_reports(id,user_id,username,title,description,page_url,page_name,device,browser,screenshot_url,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [report.id,userId,username,title,description,pageUrl,pageName,device,browser,screenshotUrl,"open"]
    );
  }else{
    const reports=read("bug_reports.json",[]);
    reports.unshift(report);
    save("bug_reports.json",reports);
  }
  res.json({ok:true,report:{id:report.id,status:report.status}});
});

app.get("/api/bug-reports",admin,async(req,res)=>{
  if(useDB){
    const r=await pool.query('SELECT id,user_id AS "userId",username,title,description,page_url AS "pageUrl",page_name AS "pageName",device,browser,screenshot_url AS "screenshotUrl",status,created_at AS "createdAt" FROM bug_reports ORDER BY created_at DESC');
    return res.json({reports:r.rows.map(x=>({...x,createdAt:new Date(x.createdAt).toISOString()}))});
  }
  const reports=read("bug_reports.json",[]);
  res.json({reports:[...reports].sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")))});
});

app.delete("/api/bug-reports/:id",admin,async(req,res)=>{
  if(useDB){
    const r=await pool.query("DELETE FROM bug_reports WHERE id=$1 RETURNING id",[req.params.id]);
    if(!r.rowCount)return res.status(404).json({error:"報告が見つかりません"});
    return res.json({ok:true});
  }
  const reports=read("bug_reports.json",[]);
  const next=reports.filter(x=>String(x.id)!==String(req.params.id));
  if(next.length===reports.length)return res.status(404).json({error:"報告が見つかりません"});
  save("bug_reports.json",next);
  res.json({ok:true});
});

app.put("/api/bug-reports/:id",admin,async(req,res)=>{
  const status=["open","checking","resolved"].includes(String(req.body?.status||""))?String(req.body.status):"open";
  if(useDB){
    const r=await pool.query("UPDATE bug_reports SET status=$1 WHERE id=$2 RETURNING id,status",[status,req.params.id]);
    if(!r.rowCount)return res.status(404).json({error:"報告が見つかりません"});
    return res.json({ok:true,report:r.rows[0]});
  }
  const reports=read("bug_reports.json",[]);
  const item=reports.find(x=>String(x.id)===String(req.params.id));
  if(!item)return res.status(404).json({error:"報告が見つかりません"});
  item.status=status;save("bug_reports.json",reports);
  res.json({ok:true,report:{id:item.id,status:item.status}});
});

app.get("/api/admin/stats",admin,async(req,res)=>{
  const p=await getPosts();
  const u=await getUsers();
  let reports=0;
  if(useDB){
    const rr=await pool.query("SELECT COUNT(*)::int AS n FROM bug_reports");
    reports=Number(rr.rows[0]?.n||0);
  }else{
    reports=read("bug_reports.json",[]).length;
  }
  res.json({users:u.length,posts:p.length,manga:p.filter(x=>x.type==="manga").length,games:p.filter(x=>x.type==="game").length,videos:p.filter(x=>x.type==="video").length,images:p.filter(x=>x.type==="image").length,reports});
});
app.get("/api/admin/users",admin,async(req,res)=>{
  const currentUsers=await getUsers();
  if(!useDB)return res.json({users:currentUsers.map(safe)});
  const profiles=await pool.query("SELECT user_id AS \"userId\",avatar_url AS \"avatarUrl\" FROM profiles");
  const avatarByUser=new Map(profiles.rows.map(x=>[String(x.userId),x.avatarUrl||null]));
  res.json({users:currentUsers.map(function(user){
    const item=safe(user);
    item.avatarUrl=avatarByUser.get(String(user.id))||null;
    return item;
  })});
});

app.get("/api/admin/storage",admin,async(req,res)=>{
  if(!useDB)return res.status(503).json({error:"データベースが必要です"});
  const quotaGb=Math.max(0.01,Number(process.env.SUPABASE_STORAGE_QUOTA_GB||1));
  const bucket=String(process.env.SUPABASE_STORAGE_BUCKET||"nova-hub").trim();
  try{
    let usedBytes=0;
    let files=0;

    // StorageのSQLビューが利用できる環境ではDBから高速に集計。
    try{
      const r=await pool.query(
        "SELECT COALESCE(SUM(CASE WHEN (metadata->>'size') ~ '^[0-9]+$' THEN (metadata->>'size')::bigint ELSE 0 END),0) AS bytes, COUNT(*)::bigint AS files FROM storage.objects WHERE bucket_id=$1",
        [bucket]
      );
      usedBytes=Number(r.rows[0]?.bytes||0);
      files=Number(r.rows[0]?.files||0);
    }catch(sqlError){
      // DB側のStorageスキーマにアクセスできない場合は、Supabase Storage APIへフォールバック。
      const base=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
      const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
      if(!base||!key)throw sqlError;

      const prefixes=[""];
      const seen=new Set([""]);
      while(prefixes.length){
        const prefix=prefixes.shift();
        const response=await fetch(base+"/storage/v1/object/list/"+encodeURIComponent(bucket),{
          method:"POST",
          headers:{Authorization:"Bearer "+key,apikey:key,"Content-Type":"application/json"},
          body:JSON.stringify({prefix,limit:1000,offset:0,sortBy:{column:"name",order:"asc"}})
        });
        if(!response.ok)throw new Error("Storage API "+response.status);
        const items=await response.json();
        for(const item of Array.isArray(items)?items:[]){
          const name=String(item.name||"");
          if(!name)continue;
          const full=prefix?prefix.replace(/\/$/,"")+"/"+name:name;
          if(item.metadata&&item.metadata.size!=null){
            usedBytes+=Number(item.metadata.size)||0;
            files++;
          }else if(!item.metadata && !seen.has(full+"/")){
            const child=full.replace(/\/$/,"")+"/";
            seen.add(child);
            prefixes.push(child);
          }
        }
      }
    }

    const quotaBytes=quotaGb*1024*1024*1024;
    const remainingBytes=Math.max(0,quotaBytes-usedBytes);
    const usedPercent=Math.min(100,(usedBytes/quotaBytes)*100);
    res.json({
      bucket,
      quotaBytes,
      usedBytes,
      remainingBytes,
      usedPercent,
      files
    });
  }catch(e){
    console.error("admin storage error:",e);
    res.status(500).json({error:"ストレージ容量を取得できませんでした"});
  }
});

app.put("/api/admin/users/:id/role",admin,async(req,res)=>{
  const targetId=String(req.params.id);
  const actorId=String(req.session.uid);
  const requested=normalizeRole(req.body.role);
  const currentUsers=await getUsers();
  const currentActor=currentUsers.find(x=>String(x.id)===actorId);
  if(targetId===actorId && currentActor?.role==="superadmin" && requested!=="superadmin")return res.status(400).json({error:"SUPER ADMIN自身の権限は変更できません"});
  if(useDB){
    const r=await pool.query("UPDATE users SET role=$1,permissions=$2 WHERE id=$3 RETURNING id,username,role,permissions,banned,ban_reason AS \"banReason\"",[requested,JSON.stringify([roleLabel(requested)]),targetId]);
    if(!r.rowCount)return res.status(404).json({error:"ユーザーが見つかりません"});
    return res.json({user:safe(r.rows[0])});
  }
  const u=users.find(x=>String(x.id)===targetId);
  if(!u)return res.status(404).json({error:"ユーザーが見つかりません"});
  u.role=requested;u.permissions=JSON.stringify([roleLabel(requested)]);u.banned=!!u.banned;u.banReason=u.banReason||"";save("users.json",users);
  res.json({user:safe(u)});
});

app.post("/api/admin/users/:id/ban",admin,async(req,res)=>{
  const targetId=String(req.params.id),actorId=String(req.session.uid);
  if(targetId===actorId)return res.status(400).json({error:"自分自身はBANできません"});
  const reason=String(req.body.reason||"").trim().slice(0,500);
  if(useDB){
    const target=(await pool.query("SELECT id,role FROM users WHERE id=$1",[targetId])).rows[0];
    if(!target)return res.status(404).json({error:"ユーザーが見つかりません"});
    await pool.query("UPDATE users SET banned=TRUE,ban_reason=$1 WHERE id=$2",[reason,targetId]);
  }else{
    const u=users.find(x=>String(x.id)===targetId);if(!u)return res.status(404).json({error:"ユーザーが見つかりません"});
    u.banned=true;u.banReason=reason;save("users.json",users);
  }
  res.json({ok:true});
});

app.post("/api/admin/users/:id/unban",admin,async(req,res)=>{
  const targetId=String(req.params.id);
  if(useDB){
    const r=await pool.query("UPDATE users SET banned=FALSE,ban_reason='' WHERE id=$1 RETURNING id",[targetId]);
    if(!r.rowCount)return res.status(404).json({error:"ユーザーが見つかりません"});
  }else{
    const u=users.find(x=>String(x.id)===targetId);if(!u)return res.status(404).json({error:"ユーザーが見つかりません"});
    u.banned=false;u.banReason="";save("users.json",users);
  }
  res.json({ok:true});
});
app.put("/api/admin/posts/:id",admin,async(req,res)=>{
  const postId=String(req.params.id);
  const title=String(req.body.title||"").trim();
  const description=String(req.body.description||"").slice(0,2000);
  const visibility=["public","private","unlisted"].includes(String(req.body.visibility||"public"))?String(req.body.visibility):"public";
  const commentsEnabled=String(req.body.commentsEnabled||"true")!=="false";
  const scheduledAt=req.body.scheduledAt?new Date(req.body.scheduledAt):null;
  if(!title||title.length>120)return res.status(400).json({error:"タイトルは1〜120文字で入力してください"});
  if(useDB){
    const r=await pool.query("UPDATE posts SET title=$1,description=$2,visibility=$3,comments_enabled=$4,scheduled_at=$5 WHERE id=$6 RETURNING id,title,description,type,author,author_id,file_url AS \"fileUrl\",file_urls AS \"fileUrls\",thumbnail_url AS \"thumbnailUrl\",comments_enabled AS \"commentsEnabled\",views_count AS \"viewsCount\",created_at AS \"createdAt\",visibility,scheduled_at AS \"scheduledAt\",chapters,subtitle_url AS \"subtitleUrl\",transcript,is_short AS \"isShort\"",[title,description,visibility,commentsEnabled,scheduledAt,postId]);
    if(!r.rowCount)return res.status(404).json({error:"作品が見つかりません"});
    return res.json({post:r.rows[0]});
  }
  const p=posts.find(x=>String(x.id)===postId);
  if(!p)return res.status(404).json({error:"作品が見つかりません"});
  p.title=title;p.description=description;p.visibility=visibility;p.commentsEnabled=commentsEnabled;p.scheduledAt=scheduledAt?scheduledAt.toISOString():null;save("posts.json",posts);
  res.json({post:p});
});

app.delete("/api/admin/posts/:id",admin,async(req,res)=>{
  if(useDB){
    const r=await pool.query("DELETE FROM posts WHERE id=$1 RETURNING file_url",[req.params.id]);
    if(r.rows[0]?.file_url){const f=path.join(__dirname,r.rows[0].file_url.replace(/^\/uploads\//,""));if(fs.existsSync(f))fs.unlinkSync(f)}
  }else{
    const old=posts.find(p=>p.id===req.params.id);
    if(old?.fileUrl){const f=path.join(__dirname,old.fileUrl.replace(/^\/uploads\//,""));if(fs.existsSync(f))fs.unlinkSync(f)}
    posts=posts.filter(p=>p.id!==req.params.id);save("posts.json",posts);
  }
  res.json({ok:true});
});

const server=http.createServer(app);
const liveWss=new WebSocket.Server({noServer:true});
const liveRooms=new Map();
server.on("upgrade",(req,socket,head)=>{
  const m=req.url.match(/^\/ws\/live\/([^?]+)/);
  if(!m)return socket.destroy();
  liveWss.handleUpgrade(req,socket,head,ws=>{ws.room=m[1];ws.id=id();ws.role="viewer";liveWss.emit("connection",ws,req);});
});
const liveChatHistory=new Map();
const liveMeta=new Map();
const liveHostDisconnectTimers=new Map();
function broadcastLiveViewerCount(room){
  const peers=liveRooms.get(room);
  if(!peers)return;
  let count=0;
  for(const peer of peers){
    if(peer.role==="viewer"&&peer.readyState===WebSocket.OPEN)count++;
  }
  const payload=JSON.stringify({type:"viewerCount",count});
  for(const peer of peers){
    if(peer.readyState===WebSocket.OPEN)peer.send(payload);
  }
}
liveWss.on("connection",(ws)=>{
  const room=ws.room;
  if(!liveRooms.has(room))liveRooms.set(room,new Set());
  if(!liveChatHistory.has(room))liveChatHistory.set(room,[]);
  if(!liveMeta.has(room))liveMeta.set(room,{commentsEnabled:true,bannedUsers:new Set(),hostUserId:""});
  const meta=liveMeta.get(room);
  const peers=liveRooms.get(room);peers.add(ws);
  broadcastLiveViewerCount(room);

  const history=liveChatHistory.get(room)||[];
  if(history.length&&ws.readyState===WebSocket.OPEN){
    ws.send(JSON.stringify({type:"chatHistory",messages:history}));
  }
  if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"commentsState",enabled:meta.commentsEnabled}));

  ws.on("message",raw=>{
    let msg;try{msg=JSON.parse(raw.toString())}catch{return}
    const userKey=String(msg.userId||msg.user||"").trim().toLowerCase();
    if(msg.type==="host"){
      ws.role="host";
      meta.hostUserId=String(msg.userId||"");
      const pending=liveHostDisconnectTimers.get(room);if(pending){clearTimeout(pending);liveHostDisconnectTimers.delete(room);}
      broadcastLiveViewerCount(room);
    }
    if(msg.type==="commentToggle"&&ws.role==="host"){
      meta.commentsEnabled=msg.enabled!==false;
      for(const peer of peers){if(peer.readyState===WebSocket.OPEN)peer.send(JSON.stringify({type:"commentsState",enabled:meta.commentsEnabled}));}
    }
    if(msg.type==="commentDelete"&&ws.role==="host"){
      const cid=String(msg.id||"");
      const history=liveChatHistory.get(room)||[];
      const next=history.filter(x=>String(x.id)!==cid);
      liveChatHistory.set(room,next);
      for(const peer of peers){if(peer.readyState===WebSocket.OPEN)peer.send(JSON.stringify({type:"commentDelete",id:cid}));}
    }
    if(msg.type==="commentBan"&&ws.role==="host"){
      const target=String(msg.userId||msg.user||"").trim().toLowerCase();
      if(target)meta.bannedUsers.add(target);
      for(const peer of peers){if(peer.readyState===WebSocket.OPEN)peer.send(JSON.stringify({type:"commentBan",userId:target}));}
    }
    if(msg.type==="commentUnban"&&ws.role==="host"){
      const target=String(msg.userId||msg.user||"").trim().toLowerCase();
      if(target)meta.bannedUsers.delete(target);
    }
    if(msg.type==="chat"){
      if(!meta.commentsEnabled){
        if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"chatError",reason:"commentsOff"}));
        return;
      }
      if(meta.bannedUsers.has(userKey)){
        if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"chatError",reason:"banned"}));
        return;
      }
      const history=liveChatHistory.get(room)||[];
      const item={
        id:id(),
        user:String(msg.user||"user").slice(0,100),
        userId:String(msg.userId||"").slice(0,100),
        avatarUrl:String(msg.avatarUrl||"").slice(0,500),
        text:String(msg.text||"").slice(0,200)
      };
      history.push(item);
      if(history.length>200)history.splice(0,history.length-200);
      liveChatHistory.set(room,history);
      if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:"chatAck",id:item.id,user:item.user,userId:item.userId,avatarUrl:item.avatarUrl,text:item.text}));
      for(const peer of peers){
        if(peer===ws||peer.readyState!==WebSocket.OPEN)continue;
        if(msg.to&&msg.to!==peer.id)continue;
        peer.send(JSON.stringify({...msg,id:item.id,userId:item.userId,from:ws.id}));
      }
      return;
    }
    for(const peer of peers){
      if(peer===ws||peer.readyState!==WebSocket.OPEN)continue;
      if(msg.to&&msg.to!==peer.id)continue;
      peer.send(JSON.stringify({...msg,from:ws.id}));
    }
  });
  ws.on("close",async()=>{
    peers.delete(ws);
    if(ws.role==="host"){
      // 一時的なWi-Fi切断・バックグラウンド化などでWebSocketが切れても、
      // 20秒以内の再接続ならライブを維持する。
      const oldTimer=liveHostDisconnectTimers.get(room);if(oldTimer)clearTimeout(oldTimer);
      const timer=setTimeout(async()=>{
        liveHostDisconnectTimers.delete(room);
        const currentPeers=liveRooms.get(room);
        const hasHost=currentPeers&&Array.from(currentPeers).some(x=>x.role==="host"&&x.readyState===WebSocket.OPEN);
        if(hasHost)return;
        try{
          const peersNow=liveRooms.get(room);
          const payload=JSON.stringify({type:"liveEnded"});
          if(peersNow)for(const peer of peersNow){if(peer.readyState===WebSocket.OPEN)peer.send(payload);}
          if(useDB)await pool.query("DELETE FROM posts WHERE live_room=$1",[room]);
        }catch(e){console.error("live host delayed cleanup error:",e);}
        if(!liveRooms.get(room)||liveRooms.get(room).size===0){
          liveRooms.delete(room);liveChatHistory.delete(room);liveMeta.delete(room);
        }
      },20000);
      liveHostDisconnectTimers.set(room,timer);
    }
    if(!peers.size){
      // ホストが一時的に切断している間は、遅延クリーンアップに任せる。
      if(!liveHostDisconnectTimers.has(room)){
        liveRooms.delete(room);
        liveChatHistory.delete(room);
        liveMeta.delete(room);
      }
    }else{
      broadcastLiveViewerCount(room);
    }
  });
});
async function cleanupStaleLivePosts(){
  if(!useDB)return;
  try{
    // ライブ作品は配信中だけ一時的に作るもの。
    // Render再起動などでWebSocketが消えた場合にDBへ残らないよう、起動時に残存分を整理する。
    const r=await pool.query("DELETE FROM posts WHERE live_room IS NOT NULL AND live_room <> ''");
    if(r.rowCount)console.log("Cleaned up stale live posts:",r.rowCount);
  }catch(e){console.error("stale live cleanup error:",e);}
}
initDB().then(async()=>{
  await cleanupStaleLivePosts();
  server.listen(PORT,()=>console.log("NOVA HUB listening on "+PORT));
}).catch(err=>{console.error(err);process.exit(1)});
