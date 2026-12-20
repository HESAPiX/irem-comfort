import {Router,type Request,type Response} from "express";
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";
const root=path.resolve(process.env.IREM_DATA_DIR||(process.env.NODE_ENV==="production"?"/var/lib/irem-comfort":path.join(process.cwd(),".irem-data")));
const dir=path.join(root,"international");fs.mkdirSync(dir,{recursive:true,mode:0o700});
const leadsFile=path.join(dir,"leads.json"),contentFile=path.join(dir,"content.json");
const read=(file:string,fallback:any)=>{try{return JSON.parse(fs.readFileSync(file,"utf8"))}catch{return fallback}};
const write=(file:string,data:any)=>{const tmp=file+".tmp";fs.writeFileSync(tmp,JSON.stringify(data,null,2),{mode:0o600});fs.renameSync(tmp,file)};
const clean=(v:any,n=3000)=>String(v??"").trim().slice(0,n);
export default function internationalRouter(isAdmin:(req:Request)=>boolean){
 const router=Router();const guard=(req:Request,res:Response)=>{if(isAdmin(req))return true;res.status(401).json({success:false,error:"Yönetici oturumu gerekli."});return false};
 router.post("/api/international/lead",(req,res)=>{try{
  const b=req.body||{};const name=clean(b.name,140),country=clean(b.country,100),email=clean(b.email,180),phone=clean(b.phone,60),message=clean(b.message,3000),language=["tr","en","ar"].includes(b.language)?b.language:"tr";
  if(!name||!country||(!email&&!phone))return res.status(400).json({success:false,error:"Ad, ülke ve e-posta veya telefon zorunludur."});
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({success:false,error:"E-posta adresi geçersiz."});
  const leads=read(leadsFile,[]);const lead={id:randomUUID(),name,country,email,phone,message,language,source:clean(b.source,500),status:"new",notes:"",createdAt:new Date().toISOString()};leads.unshift(lead);write(leadsFile,leads);res.status(201).json({success:true,id:lead.id});
 }catch(e:any){res.status(500).json({success:false,error:"Başvuru kaydedilemedi."})}});
 router.get("/api/international/admin/leads",(req,res)=>{if(!guard(req,res))return;res.setHeader("Cache-Control","no-store");res.json({success:true,leads:read(leadsFile,[])} )});
 router.patch("/api/international/admin/leads/:id",(req,res)=>{if(!guard(req,res))return;const leads=read(leadsFile,[]),i=leads.findIndex((x:any)=>x.id===req.params.id);if(i<0)return res.sendStatus(404);const status=String(req.body?.status||leads[i].status);if(!["new","reviewing","contacted","quoted","closed"].includes(status))return res.status(400).json({success:false,error:"Durum geçersiz."});leads[i]={...leads[i],status,notes:clean(req.body?.notes,4000),updatedAt:new Date().toISOString()};write(leadsFile,leads);res.json({success:true,lead:leads[i]})});
 router.get("/api/international/content",(_req,res)=>res.json({success:true,content:read(contentFile,{})}));
 router.put("/api/international/admin/content",(req,res)=>{if(!guard(req,res))return;const content=req.body?.content;if(!content||typeof content!=="object"||JSON.stringify(content).length>200000)return res.status(400).json({success:false,error:"İçerik verisi geçersiz veya çok büyük."});write(contentFile,content);res.json({success:true,content})});
 return router;
}
