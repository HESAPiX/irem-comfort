import { Router, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

type Catalog = Record<string, any> & { id:string; title:string; pdfUrl?:string; cover?:string; published?:boolean };
type PdfFile = { id:string; name:string; filename:string; rawUrl:string; size:number; createdAt:number };
const root=path.resolve(process.env.IREM_DATA_DIR || (process.env.NODE_ENV==="production"?"/var/lib/irem-comfort":path.join(process.cwd(),".irem-data")));
const pdfDir=path.join(root,"pdf-library");
const catalogPdfDir=path.join(root,"catalog-pdfs");
const coverDir=path.join(root,"catalog-covers");
const metaDir=path.join(root,"catalog-metadata");
for(const dir of [pdfDir,catalogPdfDir,coverDir,metaDir])fs.mkdirSync(dir,{recursive:true,mode:0o700});
const safe=(s:string)=>path.basename(String(s||"file").replace(/[^\w.\-ğüşöçıİĞÜŞÖÇ ]/gi,"_")).slice(0,160)||"file";
const json=(file:string,fallback:any)=>{try{return JSON.parse(fs.readFileSync(file,"utf8"))}catch{return fallback}};
const write=(file:string,value:any)=>{const tmp=file+".tmp";fs.writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600});fs.renameSync(tmp,file)};
const pdfPath=(id:string)=>path.join(catalogPdfDir,id+".pdf");
const pdfLibraryPath=(id:string)=>path.join(pdfDir,id+".pdf");
const catalogPath=(id:string)=>path.join(metaDir,id+".json");
const router=Router();
export default function localCatalogRouter(isAdmin:(req:Request)=>boolean){
 const guard=(req:Request,res:Response)=>{if(isAdmin(req))return true;res.status(401).json({success:false,error:"Yönetici oturumu gerekli."});return false};
 const decode=(data:string)=>{const m=String(data||"").match(/^data:(application\/pdf|image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);if(!m)throw new Error("Geçersiz dosya verisi.");const buffer=Buffer.from(m[2],"base64");if(m[1]==="application/pdf"&&buffer.subarray(0,5).toString()!=="%PDF-")throw new Error("Dosya geçerli bir PDF değil.");return {buffer,mime:m[1]}};
 router.get("/api/health/local-catalog",(_q,res)=>res.json({success:true,storage:"local-disk"}));
 router.get("/api/pdf-library/admin/list",(req,res)=>{if(!guard(req,res))return;const files=fs.readdirSync(pdfDir).filter(x=>x.endsWith(".json")).map(x=>json(path.join(pdfDir,x),null)).filter(Boolean).map((x:any)=>({...x,rawUrl:`/api/pdf-library/${x.id}/file`}));res.json({success:true,files})});
 router.post("/api/pdf-library/upload",(req,res)=>{if(!guard(req,res))return;try{const id="pdf-"+randomUUID();const decoded=decode(req.body?.data);if(decoded.mime!=="application/pdf")throw new Error("PDF dosyası gerekli.");const b=decoded.buffer;fs.writeFileSync(pdfLibraryPath(id),b,{mode:0o600});const item={id,name:safe(req.body?.name||req.body?.filename),filename:safe(req.body?.filename),size:b.length,createdAt:Date.now()};write(path.join(pdfDir,id+".json"),item);res.json({success:true,file:{...item,rawUrl:`/api/pdf-library/${id}/file`}})}catch(e:any){res.status(400).json({success:false,error:e.message||"PDF yüklenemedi."})}});
 router.get("/api/pdf-library/:id/file",(req,res)=>{const id=String(req.params.id);if(!/^pdf-[a-f0-9-]{36}$/i.test(id))return res.sendStatus(404);const file=pdfLibraryPath(id);if(!fs.existsSync(file))return res.sendStatus(404);res.type("application/pdf");res.setHeader("Content-Disposition","inline");fs.createReadStream(file).pipe(res)});
 router.post("/api/pdf-library/delete",(req,res)=>{if(!guard(req,res))return;const id=String(req.body?.id||"");for(const f of [pdfLibraryPath(id),path.join(pdfDir,id+".json")])if(fs.existsSync(f))fs.unlinkSync(f);res.json({success:true})});
 router.get("/api/catalogs/admin/list",(req,res)=>{if(!guard(req,res))return;res.json({success:true,catalogs:fs.readdirSync(metaDir).filter(x=>x.endsWith(".json")).map(x=>json(path.join(metaDir,x),null)).filter(Boolean)})});
 router.get("/api/catalogs",(req,res)=>{const catalogs=fs.readdirSync(metaDir).filter(x=>x.endsWith(".json")).map(x=>json(path.join(metaDir,x),null)).filter((x:any)=>x&&x.published);res.json({success:true,catalogs})});
 router.get("/api/catalogs/admin/:id",(req,res)=>{if(!guard(req,res))return;const c=json(catalogPath(String(req.params.id)),null);if(!c)return res.sendStatus(404);res.json({success:true,catalog:c})});
 router.get("/api/catalogs/:id/pdf",(req,res)=>{const file=pdfPath(String(req.params.id));if(!fs.existsSync(file))return res.sendStatus(404);const stat=fs.statSync(file);const range=req.headers.range;if(range){const m=/bytes=(\d*)-(\d*)/.exec(range);if(m){const start=m[1]?Number(m[1]):0,end=Math.min(m[2]?Number(m[2]):stat.size-1,stat.size-1);if(start<=end){res.status(206).set({"Content-Type":"application/pdf","Accept-Ranges":"bytes","Content-Range":`bytes ${start}-${end}/${stat.size}`,"Content-Length":String(end-start+1)});return fs.createReadStream(file,{start,end}).pipe(res)}}}res.set({"Content-Type":"application/pdf","Accept-Ranges":"bytes","Content-Length":String(stat.size)});fs.createReadStream(file).pipe(res)});
 router.get("/api/catalogs/:id",(req,res)=>{const c=json(catalogPath(String(req.params.id)),null);if(!c||!c.published)return res.sendStatus(404);res.json({success:true,catalog:c})});
 router.post("/api/catalogs/upload",(req,res)=>{if(!guard(req,res))return;try{const id=String(req.body?.id||randomUUID());const filename=safe(req.body?.filename||id);const decoded=decode(req.body?.data);const b=decoded.buffer;const isCover=decoded.mime!=="application/pdf";const ext=decoded.mime==="image/png"?"png":decoded.mime==="image/webp"?"webp":"jpg";const target=isCover?path.join(coverDir,id+"."+ext):pdfPath(id);fs.writeFileSync(target,b,{mode:0o600});res.json({success:true,url:isCover?`/api/catalogs/${id}/cover`:`/api/catalogs/${id}/pdf`,rawUrl:isCover?`/api/catalogs/${id}/cover`:`/api/catalogs/${id}/pdf`})}catch(e:any){res.status(400).json({success:false,error:e.message||"Dosya yüklenemedi."})}});
 router.get("/api/catalogs/:id/cover",(req,res)=>{const files=fs.readdirSync(coverDir).filter(x=>x.startsWith(String(req.params.id)+"."));if(!files.length)return res.sendStatus(404);res.sendFile(path.join(coverDir,files[0]))});
 router.post("/api/catalogs/save",(req,res)=>{if(!guard(req,res))return;const c=req.body?.catalog as Catalog;if(!c?.id)return res.status(400).json({success:false,error:"Katalog kimliği eksik."});const file=pdfPath(c.id);if(c.pdfLibraryId&&!fs.existsSync(file)){const source=pdfLibraryPath(String(c.pdfLibraryId));if(fs.existsSync(source))fs.copyFileSync(source,file);}if(c.pdfUrl&&!fs.existsSync(file))return res.status(400).json({success:false,error:"Katalog PDF dosyası sunucuda bulunamadı."});write(catalogPath(c.id),c);res.json({success:true,catalog:c,message:"Katalog yerel sunucuya kaydedildi."})});
 router.post("/api/catalogs/delete",(req,res)=>{if(!guard(req,res))return;const id=String(req.body?.id||"");for(const f of [catalogPath(id),pdfPath(id)])if(fs.existsSync(f))fs.unlinkSync(f);for(const f of fs.readdirSync(coverDir).filter(x=>x.startsWith(id+".")))fs.unlinkSync(path.join(coverDir,f));res.json({success:true})});

 // Private catalog groups: metadata and uploaded PDF files live only on this server.
 const privateDir=path.join(root,"private-catalogs");
 const privateFiles=path.join(privateDir,"files");
 const privateChunks=path.join(privateDir,"chunks");
 for(const dir of [privateDir,privateFiles,privateChunks])fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const groupsFile=path.join(privateDir,"groups.json");
 const readGroups=():any[]=>{const value=json(groupsFile,[]);return Array.isArray(value)?value:[]};
 const saveGroups=(groups:any[])=>write(groupsFile,groups);
 const groupFile=(id:string)=>path.join(privateFiles,id+".pdf");
 const cleanGroupId=(v:any)=>String(v||"").replace(/[^a-zA-Z0-9_-]/g,"");
 router.get("/api/private-catalogs",(req,res)=>{if(!guard(req,res))return;res.setHeader("Cache-Control","no-store");res.json({success:true,groups:readGroups()})});
 router.post("/api/private-catalogs",(req,res)=>{if(!guard(req,res))return;try{
   const body=req.body||{},action=String(body.action||"");let groups=readGroups();
   if(action==="create-group"){
     const name=String(body.name||"").trim();if(!name)return res.status(400).json({success:false,error:"Grup adı gerekli."});
     const group={id:randomUUID(),name,description:String(body.description||""),enabled:true,shareToken:randomUUID().replace(/-/g,""),catalogs:[],createdAt:Date.now()};
     groups.unshift(group);saveGroups(groups);return res.json({success:true,group});
   }
   if(action==="upload-init"){
     const groupId=cleanGroupId(body.groupId),group=groups.find(x=>x.id===groupId);if(!group)return res.status(404).json({success:false,error:"Grup bulunamadı."});
     const filename=safe(String(body.filename||"catalog.pdf"));if(!filename.toLowerCase().endsWith(".pdf"))return res.status(400).json({success:false,error:"Yalnızca PDF yüklenebilir."});
     const fileId=randomUUID(),chunkSize=1024*1024;write(path.join(privateChunks,fileId+".json"),{groupId,filename,size:Number(body.size||0),createdAt:Date.now()});
     return res.json({success:true,fileId,filename,chunkSize});
   }
   if(action==="upload-chunk"){
     const fileId=cleanGroupId(body.fileId),meta=json(path.join(privateChunks,fileId+".json"),null);if(!meta)return res.status(404).json({success:false,error:"Yükleme oturumu bulunamadı."});
     const index=Number(body.index),total=Number(body.total);if(!Number.isInteger(index)||index<0||!Number.isInteger(total)||total<1||total>1000)return res.status(400).json({success:false,error:"Parça bilgisi geçersiz."});
     const chunk=Buffer.from(String(body.chunkBase64||""),"base64");if(!chunk.length||chunk.length>1024*1024+10)return res.status(400).json({success:false,error:"Dosya parçası geçersiz."});
     fs.writeFileSync(path.join(privateChunks,fileId+"-"+index+".part"),chunk,{mode:0o600});return res.json({success:true});
   }
   if(action==="upload-finish"){
     const fileId=cleanGroupId(body.fileId),meta=json(path.join(privateChunks,fileId+".json"),null);if(!meta)return res.status(404).json({success:false,error:"Yükleme oturumu bulunamadı."});
     const total=Number(body.chunks);if(!Number.isInteger(total)||total<1||total>1000)return res.status(400).json({success:false,error:"Parça sayısı geçersiz."});
     const chunks:Buffer[]=[];for(let i=0;i<total;i++){const p=path.join(privateChunks,fileId+"-"+i+".part");if(!fs.existsSync(p))return res.status(400).json({success:false,error:"PDF yüklemesinin bir parçası eksik."});chunks.push(fs.readFileSync(p));}
     const pdf=Buffer.concat(chunks);if(pdf.subarray(0,5).toString()!=="%PDF-")return res.status(400).json({success:false,error:"Dosya geçerli bir PDF değil."});
     const group=groups.find(x=>x.id===meta.groupId);if(!group)return res.status(404).json({success:false,error:"Grup bulunamadı."});
     const id=randomUUID();fs.writeFileSync(groupFile(id),pdf,{mode:0o600});
     const item={id,title:String(meta.filename).replace(/\.pdf$/i,""),filename:meta.filename,size:pdf.length,createdAt:Date.now()};
     group.catalogs=[...(group.catalogs||[]),item];saveGroups(groups);
     for(let i=0;i<total;i++){const p=path.join(privateChunks,fileId+"-"+i+".part");if(fs.existsSync(p))fs.unlinkSync(p);}fs.unlinkSync(path.join(privateChunks,fileId+".json"));
     return res.json({success:true,file:item});
   }
   return res.status(400).json({success:false,error:"Desteklenmeyen işlem."});
 }catch(e:any){return res.status(500).json({success:false,error:e?.message||"Özel katalog işlemi başarısız."})}});
 router.patch("/api/private-catalogs",(req,res)=>{if(!guard(req,res))return;try{
   const {action,groupId}=req.body||{};let groups=readGroups();const index=groups.findIndex(x=>x.id===cleanGroupId(groupId));if(index<0)return res.status(404).json({success:false,error:"Grup bulunamadı."});
   const group=groups[index];
   if(action==="rotate-link")group.shareToken=randomUUID().replace(/-/g,"");
   else if(action==="disable-group")group.enabled=false;
   else if(action==="enable-group")group.enabled=true;
   else if(action==="delete-group"){for(const item of group.catalogs||[]){const p=groupFile(item.id);if(fs.existsSync(p))fs.unlinkSync(p);}groups.splice(index,1);}
   else if(String(action||"").startsWith("remove-pdf:")){const id=String(action).slice(11);const item=(group.catalogs||[]).find((x:any)=>x.id===id);if(item){const p=groupFile(id);if(fs.existsSync(p))fs.unlinkSync(p);}group.catalogs=(group.catalogs||[]).filter((x:any)=>x.id!==id);}
   else return res.status(400).json({success:false,error:"Desteklenmeyen işlem."});
   saveGroups(groups);return res.json({success:true});
 }catch(e:any){return res.status(500).json({success:false,error:e?.message||"Özel katalog işlemi başarısız."})}});
 router.get("/api/private-catalogs/shared/:token",(req,res)=>{const group=readGroups().find(x=>x.shareToken===String(req.params.token)&&x.enabled);if(!group)return res.status(404).json({success:false,error:"Özel katalog bağlantısı geçersiz veya kapatılmış."});res.setHeader("Cache-Control","no-store");res.json({success:true,group:{id:group.id,name:group.name,description:group.description,catalogs:group.catalogs||[]}})});
 router.get("/api/private-catalogs/file/:id",(req,res)=>{const id=cleanGroupId(req.params.id);const exists=readGroups().some(g=>g.enabled&&(g.catalogs||[]).some((p:any)=>p.id===id));if(!exists)return res.sendStatus(404);const file=groupFile(id);if(!fs.existsSync(file))return res.sendStatus(404);res.type("application/pdf").setHeader("Content-Disposition","inline");fs.createReadStream(file).pipe(res)});
 return router;
}
