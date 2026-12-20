import {Router,type Request,type Response} from "express";
import fs from "node:fs";
import path from "node:path";
import {randomUUID} from "node:crypto";

type Appointment={id:string;customerName:string;phone:string;email:string;company:string;note:string;serviceId:string;serviceName:string;date:string;time:string;duration:number;status:"new"|"confirmed"|"cancelled";createdAt:string};
const root=path.resolve(process.env.IREM_DATA_DIR||(process.env.NODE_ENV==="production"?"/var/lib/irem-comfort":path.join(process.cwd(),".irem-data")));
const dir=path.join(root,"appointments");fs.mkdirSync(dir,{recursive:true,mode:0o700});
const file=path.join(dir,"appointments.json");
const read=():Appointment[]=>{try{const x=JSON.parse(fs.readFileSync(file,"utf8"));return Array.isArray(x)?x:[]}catch{return []}};
const write=(x:Appointment[])=>{const tmp=file+".tmp";fs.writeFileSync(tmp,JSON.stringify(x,null,2),{mode:0o600});fs.renameSync(tmp,file)};
const services:Record<string,{name:string;duration:number}>={showroom:{name:"Showroom / Koleksiyon Görüşmesi",duration:45},wholesale:{name:"Toptan Satış Görüşmesi",duration:30},models:{name:"Model & Numara Görüşmesi",duration:30},custom:{name:"Özel Görüşme",duration:30}};
const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+"T12:00:00"));
const isWorkingDay=(s:string)=>{const d=new Date(s+"T12:00:00").getDay();return d>=1&&d<=6};
const makeSlots=(date:string,serviceId:string,items:Appointment[])=>{
 const service=services[serviceId];if(!service||!validDate(date)||!isWorkingDay(date))return [];
 const now=new Date(),today=now.toLocaleDateString("en-CA",{timeZone:"Europe/Istanbul"});
 const result:string[]=[];
 for(let mins=8*60+30;mins+service.duration<=19*60;mins+=30){
  const h=String(Math.floor(mins/60)).padStart(2,"0"),m=String(mins%60).padStart(2,"0"),time=h+":"+m;
  if(date<today||(date===today&&mins<=now.getHours()*60+now.getMinutes()+30))continue;
  const start=mins,end=mins+service.duration;
  const busy=items.some(a=>a.date===date&&a.status!=="cancelled"&&start<(Number(a.time.slice(0,2))*60+Number(a.time.slice(3,5))+a.duration)&&end>Number(a.time.slice(0,2))*60+Number(a.time.slice(3,5)));
  if(!busy)result.push(time);
 }
 return result;
};
export default function appointmentsRouter(isAdmin:(req:Request)=>boolean){
 const router=Router();
 router.get("/api/appointments",(req,res)=>{if(req.query.action==="slots"){const date=String(req.query.date||""),service=String(req.query.service||"showroom");return res.setHeader("Cache-Control","no-store"),res.json({success:true,slots:makeSlots(date,service,read())})}if(!isAdmin(req))return res.status(401).json({success:false,error:"Yönetici oturumu gerekli."});return res.json({success:true,appointments:read()})});
 router.post("/api/appointments",(req,res)=>{try{
  const b=req.body||{},service=services[String(b.serviceId||"")],date=String(b.date||""),time=String(b.time||"");
  const customerName=String(b.customerName||"").trim().slice(0,140),phone=String(b.phone||"").trim().slice(0,40),email=String(b.email||"").trim().slice(0,180);
  if(!service||!validDate(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!customerName||!phone)return res.status(400).json({success:false,error:"Lütfen zorunlu alanları ve randevu bilgilerini kontrol edin."});
  const items=read();if(!makeSlots(date,String(b.serviceId),items).includes(time))return res.status(409).json({success:false,error:"Bu saat artık uygun değil. Lütfen başka bir saat seçin."});
  const appointment:Appointment={id:randomUUID(),customerName,phone,email,company:String(b.company||"").trim().slice(0,180),note:String(b.note||"").trim().slice(0,3000),serviceId:String(b.serviceId),serviceName:service.name,date,time,duration:service.duration,status:"new",createdAt:new Date().toISOString()};
  items.unshift(appointment);write(items);return res.status(201).json({success:true,appointment});
 }catch(e){console.error("Appointment save failed",e);return res.status(500).json({success:false,error:"Randevu talebi sunucuya kaydedilemedi. Lütfen tekrar deneyin."})}});
 router.patch("/api/appointments/:id",(req,res)=>{if(!isAdmin(req))return res.status(401).json({success:false,error:"Yönetici oturumu gerekli."});const items=read(),i=items.findIndex(a=>a.id===req.params.id);if(i<0)return res.sendStatus(404);const status=String(req.body?.status||"");if(!["new","confirmed","cancelled"].includes(status))return res.status(400).json({success:false,error:"Randevu durumu geçersiz."});items[i]={...items[i],status:status as Appointment["status"]};write(items);res.json({success:true,appointment:items[i]})});
 return router;
}
