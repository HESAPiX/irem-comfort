export type PdfLibraryItem = { id:string; name:string; filename:string; path:string; rawUrl:string; size:number; createdAt:number; updatedAt:number; };
const API='/api';
const token=()=>typeof window==='undefined'?'':sessionStorage.getItem('ic_admin_session_token')||sessionStorage.getItem('ic_catalog_admin_token')||'';
async function readJsonOrText(r:Response){const text=await r.text();if(!text)return {};try{return JSON.parse(text)}catch{return{error:text.slice(0,500)}}}
export async function listPdfLibrary():Promise<PdfLibraryItem[]>{const r=await fetch(`${API}/pdf-library/admin/list`,{cache:'no-store',headers:{Authorization:`Bearer ${token()}`}});const d=await readJsonOrText(r);if(!r.ok)throw new Error(d?.error||`PDF kütüphanesi alınamadı (HTTP ${r.status}).`);return Array.isArray(d?.files)?d.files:[];}
export async function uploadPdfToLibrary(file:File):Promise<PdfLibraryItem>{
 if(file.size>100*1024*1024)throw new Error('PDF dosyası en fazla 100 MB olabilir.');
 const response=await fetch(`${API}/pdf-library/upload`,{method:'POST',headers:{'Content-Type':'application/pdf','X-Filename':encodeURIComponent(file.name),Authorization:`Bearer ${token()}`},body:file});
 const data=await readJsonOrText(response);if(!response.ok||!data?.success)throw new Error(data?.error||`PDF yüklenemedi (HTTP ${response.status}).`);return data.file;
}
export async function deletePdfFromLibrary(id:string):Promise<void>{const r=await fetch(`${API}/pdf-library/delete`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token()}`},body:JSON.stringify({id})});const d=await readJsonOrText(r);if(!r.ok||!d?.success)throw new Error(d?.error||'PDF silinemedi.');}
export function getPdfLibraryAdminToken(){return token();}
