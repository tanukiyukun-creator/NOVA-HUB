const express=require("express");
const session=require("express-session");
const pgSession=require("connect-pg-simple")(session);
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const multer=require("multer");
const fs=require("fs");
const path=require("path");
const {v2:cloudinary}=require("cloudinary");
const streamifier=require("streamifier");

const app=express();
app.set("trust proxy",1);
const PORT=process.env.PORT||10000;
const useDB=!!process.env.DATABASE_URL;
const useCloudinary=!!process.env.CLOUDINARY_URL;
if(useCloudinary)cloudinary.config({secure:true});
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
      role TEXT NOT NULL DEFAULT 'user',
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
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const r=await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE role='superadmin'");
  if(!r.rows[0].n){
    const username=process.env.SUPERADMIN_USERNAME||"admin";
    const password=process.env.SUPERADMIN_PASSWORD;
    if(!password)throw new Error("SUPERADMIN_PASSWORD is required when DATABASE_URL is set");
    await pool.query(
      "INSERT INTO users(id,username,password_hash,role) VALUES($1,$2,$3,'superadmin')",
      [id(),username,bcrypt.hashSync(password,10)]
    );
  }
}
async function getUsers(){
  if(useDB){
    const r=await pool.query("SELECT id,username,password_hash AS \"passwordHash\",role FROM users ORDER BY created_at");
    return r.rows;
  }
  return users;
}
async function getPosts(){
  if(useDB){
    const r=await pool.query("SELECT id,title,description,type,author,author_id AS \"authorId\",file_url AS \"fileUrl\",created_at AS \"createdAt\" FROM posts ORDER BY created_at DESC");
    return r.rows.map(x=>({...x,createdAt:new Date(x.createdAt).toISOString()}));
  }
  return [...posts].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
const safe=u=>({id:u.id,username:u.username,role:u.role});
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
app.use(express.static(path.join(__dirname,"public")));

const login=async(req,res,next)=>{
  if(!req.session.uid)return res.status(401).json({error:"ログインが必要です"});
  const us=await getUsers();
  if(!us.some(u=>u.id===req.session.uid)){req.session.destroy(()=>{});return res.status(401).json({error:"セッションが無効です。再ログインしてください"});}
  next();
};
const admin=async(req,res,next)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  if(!u||u.role!=="superadmin")return res.status(403).json({error:"スーパーAdmin権限が必要です"});
  next();
};

app.get("/api/health",(req,res)=>res.json({ok:true,database:useDB}));

app.get("/api/me",async(req,res)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  res.json({user:u?safe(u):null});
});

app.post("/api/register",async(req,res)=>{
  const username=String(req.body.username||"").trim();
  const password=String(req.body.password||"");
  if(username.length<2||username.length>24||password.length<6)return res.status(400).json({error:"ユーザー名は2〜24文字、パスワードは6文字以上"});
  const us=await getUsers();
  if(us.some(u=>u.username.toLowerCase()===username.toLowerCase()))return res.status(409).json({error:"そのユーザー名は使用されています"});
  const u={id:id(),username,passwordHash:bcrypt.hashSync(password,10),role:"user"};
  if(useDB)await pool.query("INSERT INTO users(id,username,password_hash,role) VALUES($1,$2,$3,$4)",[u.id,u.username,u.passwordHash,u.role]);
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
  req.session.uid=u.id;
  res.json({user:safe(u)});
});

app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));

app.get("/api/posts",login,async(req,res)=>res.json({posts:await getPosts()}));
app.get("/api/posts/:id/file",login,async(req,res)=>{
  const ps=await getPosts();
  const p=ps.find(x=>x.id===req.params.id);
  if(!p||!p.fileUrl)return res.status(404).send("作品ファイルがありません");
  if(/^https?:\/\//i.test(p.fileUrl))return res.redirect(p.fileUrl);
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

app.post("/api/posts",login,(useCloudinary?memoryUpload:upload).single("file"),async(req,res)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  const type=String(req.body.type||"");
  const title=String(req.body.title||"").trim();
  if(title.length<1||title.length>120||!["manga","game","video","image"].includes(type)){
    if(req.file)fs.unlinkSync(req.file.path);
    return res.status(400).json({error:"タイトルと正しい種類が必要です"});
  }
  let fileUrl=null;
  let publicId=null;
  if(req.file){
    if(useCloudinary){
      const resourceType=type==="video"?"video":"auto";
      const uploadResult=await new Promise((resolve,reject)=>{
        const st=cloudinary.uploader.upload_stream({folder:"nova-hub",resource_type:resourceType},(err,result)=>err?reject(err):resolve(result));
        streamifier.createReadStream(req.file.buffer).pipe(st);
      });
      fileUrl=uploadResult.secure_url;
      publicId=uploadResult.public_id;
    }else{
      fileUrl="/uploads/"+req.file.filename;
    }
  }
  const p={id:id(),title,description:String(req.body.description||"").slice(0,2000),type,author:u.username,authorId:u.id,fileUrl,publicId,createdAt:new Date().toISOString()};
  if(useDB)await pool.query(
    "INSERT INTO posts(id,title,description,type,author,author_id,file_url,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [p.id,p.title,p.description,p.type,p.author,p.authorId,p.fileUrl,p.createdAt]
  );
  else{posts.push(p);save("posts.json",posts)}
  res.json({post:p});
});

app.get("/api/admin/stats",admin,async(req,res)=>{
  const p=await getPosts();
  const u=await getUsers();
  res.json({users:u.length,posts:p.length,manga:p.filter(x=>x.type==="manga").length,games:p.filter(x=>x.type==="game").length,videos:p.filter(x=>x.type==="video").length,images:p.filter(x=>x.type==="image").length});
});
app.get("/api/admin/users",admin,async(req,res)=>res.json({users:(await getUsers()).map(safe)}));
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

initDB().then(()=>app.listen(PORT,()=>console.log("NOVA HUB listening on "+PORT))).catch(err=>{console.error(err);process.exit(1)});
