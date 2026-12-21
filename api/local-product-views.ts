import {Router} from "express";
import fs from "node:fs";
import path from "node:path";
const root=path.resolve(process.env.IREM_DATA_DIR||(process.env.NODE_ENV==="production"?"/var/lib/irem-comfort":path.join(process.cwd(),".irem-data")));
const dir=path.join(root,"product-views");fs.mkdirSync(dir,{recursive:true,mode:0o700});
const file=path.join(dir,"counts.json");
const read=():Record<string,number>=>{try{const x=JSON.parse(fs.readFileSync(file,"utf8"));return x&&typeof x==="object"&&!Array.isArray(x)?x:{}}catch{return {}}};
const write=(x:Record<string,number>)=>{const tmp=file+".tmp";fs.writeFileSync(tmp,JSON.stringify(x),{mode:0o600});fs.renameSync(tmp,file)};
export default function productViewsRouter(){const router=Router();
 router.get("/api/product-views",(req,res)=>{res.setHeader("Cache-Control","no-store");res.json({success:true,views:read()})});
 router.post("/api/product-views/:id",(req,res)=>{const id=String(req.params.id||"").trim().slice(0,160);if(!/^[a-zA-Z0-9_-]+$/.test(id))return res.status(400).json({success:false});const counts=read();counts[id]=Math.min(100000000,(counts[id]||0)+1);write(counts);res.status(204).end()});
 return router;
}
