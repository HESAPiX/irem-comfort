export type PdfLibraryItem = { id:string; name:string; filename:string; path:string; rawUrl:string; size:number; createdAt:number; updatedAt:number; };
const API='/api';
const token=()=>typeof window==='undefined'?'':sessionStorage.getItem('ic_catalog_admin_token')||'';
async function readJson(r:Response){const text=await r.text();try{return text?JSON.parse(text):{}}catch{return{error:text.slice(0,500)}}}
function bytesToBase64(bytes:Uint8Array){let binary='';const chunk=0x8000;for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));return btoa(binary)}
async function request(path:string,init:RequestInit={}){const r=await fetch(API+path,{...init,cache:'no-store',headers:{Authorization:`Bearer ${token()}`,...(init.headers||{})}});const d=await readJson(r);if(!r.ok||d?.success===false)throw new Error(d?.error||`İşlem başarısız (HTTP ${r.status}).`);return d}
export async function listPdfLibrary():Promise<PdfLibraryItem[]>{const d=await request('/pdf-library/admin/list');return Array.isArray(d?.files)?d.files:[]}
export async function uploadPdfToLibrary(file:File):Promise<PdfLibraryItem>{
 if(file.type!=='application/pdf'&&!file.name.toLowerCase().endsWith('.pdf'))throw new Error('Yalnızca PDF dosyası yükleyebilirsiniz.');
 if(file.size>100*1024*1024)throw new Error('PDF dosyası en fazla 100 MB olabilir.');
 const data=`data:application/pdf;base64,${bytesToBase64(new Uint8Array(await file.arrayBuffer()))}`;
 const d=await request('/pdf-library/upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filename:file.name,name:file.name,data})});
 if(!d.file)throw new Error('PDF yüklendi ancak dosya bilgisi alınamadı.');
 return d.file;
}
export async function deletePdfFromLibrary(id:string):Promise<void>{await request('/pdf-library/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})})}
