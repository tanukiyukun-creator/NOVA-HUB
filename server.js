const express=require("express");
const session=require("express-session");
const pgSession=require("connect-pg-simple")(session);
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const multer=require("multer");
const fs=require("fs");
const path=require("path");

const app=express();
app.set("trust proxy",1);
const PORT=process.env.PORT||10000;
const useDB=!!process.env.DATABASE_URL;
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
const upload=multer({dest:uploads,limits:{fileSize:200*1024*1024}});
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

app.post("/api/posts",login,upload.single("file"),async(req,res)=>{
  const us=await getUsers();
  const u=us.find(x=>x.id===req.session.uid);
  const type=String(req.body.type||"");
  const title=String(req.body.title||"").trim();
  if(title.length<1||title.length>120||!["manga","game","video","image"].includes(type)){
    if(req.file)fs.unlinkSync(req.file.path);
    return res.status(400).json({error:"タイトルと正しい種類が必要です"});
  }
  const p={id:id(),title,description:String(req.body.description||"").slice(0,2000),type,author:u.username,authorId:u.id,fileUrl:req.file?"/uploads/"+req.file.filename:null,createdAt:new Date().toISOString()};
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
