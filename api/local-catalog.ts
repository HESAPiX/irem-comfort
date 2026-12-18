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
 return router;
}
