import { MPEGDecoder } from 'mpg123-decoder';
import { createHash } from 'node:crypto';
import { serviceKey } from './text-upstream.mjs';

export function pcmWave(pcm,rate=24000) {
    const header=Buffer.alloc(44);
    header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8);
    header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
    header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
    header.write('data',36);header.writeUInt32LE(pcm.length,40);
    return Buffer.concat([header,pcm]);
}

function problem(message, status=502) {
    return Object.assign(new Error(message), {status});
}

async function checked(response, provider) {
    if (response.ok) return response;
    await response.body?.cancel();
    const detail={401:'密钥无效',403:'服务拒绝了这次请求',402:'配音额度不足',429:'额度或并发已达上限，请稍后再听'};
    throw problem(provider+'：'+(detail[response.status] || '暂时无法生成语音')+'。');
}

async function bytes(response, limit) {
    const chunks=[];
    let length=0;
    for await(const chunk of response.body) {
        length+=chunk.length;
        if (length>limit) throw problem('配音服务返回的数据过大。');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks,length);
}

export async function requestSpeech(config,speaker,text,operation='sample') {
    const signal=AbortSignal.timeout(180000);
    if(config.protocol!=='giggy-fast') throw problem('此配音服务不可用。',400);
    const key=await serviceKey(config);
    if(!key) throw problem('电脑端尚未配置 Giggy 配音密钥。',503);
    const response=await checked(await fetch(config.url,{method:'POST',redirect:'error',signal,
        headers:{'xi-api-key':key,'Content-Type':'application/json','Idempotency-Key':createHash('sha256').update(JSON.stringify([operation,config.model,speaker,text])).digest('hex')},
        body:JSON.stringify({model_id:config.model,voice_id:speaker,text,mode:'fast',output_format:'mp3_24000_160'})}),'Giggy');
    if(!response.headers.get('content-type')?.startsWith('audio/mpeg')) throw problem('Giggy 没有返回 MP3 音频。');
    const mp3=await bytes(response,8*1024*1024);
    const decoder=new MPEGDecoder();
    await decoder.ready;
    try {
        const {channelData,samplesDecoded,sampleRate,errors}=decoder.decode(mp3);
        if(errors.length || !samplesDecoded || sampleRate!==24000 || !channelData.length) throw problem('Giggy 音频格式异常。');
        const pcm=Buffer.alloc(samplesDecoded*2);
        for(let i=0;i<samplesDecoded;i++) pcm.writeInt16LE(Math.round(Math.max(-1,Math.min(1,channelData[0][i]))*32767),i*2);
        return pcmWave(pcm,sampleRate);
    } finally { decoder.free(); }
}
