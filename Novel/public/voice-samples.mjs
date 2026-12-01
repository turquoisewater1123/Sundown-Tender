import { sampleFile,sampleFrames } from './mandarin-index.mjs';

let ready;
let bank;
async function loadBank() {
    let db;
    try {
        db=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('nightread-voice-samples',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('audio');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
        const stored=await new Promise((resolve,reject)=>{
            const req=db.transaction('audio').objectStore('audio').get('current');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
        if(stored?.file===sampleFile && valid(stored.bytes)) { db.close();return stored.bytes; }
    } catch { /* Storage may be unavailable in private browsing. */ }
    try {
        const response=await fetch(sampleFile,{cache:'force-cache'});
        if(!response.ok) throw Error('样音尚未下载，连接夜读后重试。');
        const bytes=await response.arrayBuffer();
        if(!valid(bytes)) throw Error('本地样音包不完整，请重新载入。');
        if(db) {
            await new Promise((resolve,reject)=>{
                const tx=db.transaction('audio','readwrite');
                tx.objectStore('audio').put({file:sampleFile,bytes},'current');
                tx.oncomplete=resolve;
                tx.onabort=tx.onerror=()=>reject(tx.error);
            }).catch(()=>{});
        }
        return bytes;
    } finally { db?.close(); }
}
function valid(bytes) {
    if(!(bytes instanceof ArrayBuffer) || bytes.byteLength<44) return false;
    const header=new DataView(bytes);
    const frames=Object.values(sampleFrames).flatMap(scene=>Object.values(scene));
    const end=Math.max(...frames.map(([start,count])=>start+count));
    return header.getUint32(0)===0x52494646 && header.getUint32(24,true)===24000 && bytes.byteLength===44+end*2;
}
export function prepareSamples() {
    return ready??=loadBank().then(bytes=>{bank=bytes;}).catch(error=>{ready=null;throw error;});
}
export function localSample(context,scene,voice) {
    const [start,count]=sampleFrames[scene][voice];
    const input=new Int16Array(bank,44+start*2,count);
    const audio=context.createBuffer(1,count,24000);
    const output=audio.getChannelData(0);
    for(let i=0;i<count;i++) output[i]=input[i]/32768;
    return audio;
}
