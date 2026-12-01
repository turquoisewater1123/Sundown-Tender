import { createHash } from 'node:crypto';
import { database } from './mongo.mjs';
import { speakerProse } from './speaker-segments.mjs';
import { serviceKey, upstream } from './text-upstream.mjs';
import { readFile } from 'node:fs/promises';
import { requestSpeech,pcmWave } from './mandarin-speech.mjs';
import { voices as catalogue,scenes,voiceProviders } from './public/voice-scenes.mjs';
import { sampleFile,sampleFrames } from './public/mandarin-index.mjs';

const clips = database.collection('dialogue_audio');
await clips.createIndex({branch:1,position:1,digest:1},{unique:true});
const casts = database.collection('dialogue_casts');
const inFlight = new Map();
const profile=database.collection('reader_profile');
function currentChoice(choice) {
    return voiceProviders.some(p=>p.id===choice?.provider) ? choice : null;
}
export const defaultVoiceChoice=async()=>currentChoice((await profile.findOne({_id:'speech'}))?.choice);
function providerConfig(settings,id) {
    if(id==='giggy' && settings.speech?.protocol==='giggy-fast') return settings.speech;
    fail(400,'所选配音厂商不可用。');
}
export async function voiceCatalogue(settings) {
    const providers=settings.speech?.protocol==='giggy-fast'
        ? [{...voiceProviders[0],ready:Boolean(await serviceKey(settings.speech)),sampleBank:sampleFile,voices:catalogue}]
        : [];
    return {providers,voices:catalogue,scenes,defaultChoice:await defaultVoiceChoice()};
}
export function validateChoice(value,settings,speakers=[]) {
    if(value===null) return null;
    if(!value || typeof value!=='object') fail(400,'请选择配音厂商。');
    providerConfig(settings,value.provider);
    const available=new Set(catalogue.map(v=>v.id));
    if(!available.size || (value.voice!=='auto' && !available.has(value.voice))) fail(400,'请选择该厂商提供的音色。');
    const overrides=value.overrides || [];
    if(!Array.isArray(overrides) || overrides.length>speakers.length ||
        !overrides.every(pair=>Array.isArray(pair) && pair.length===2 && speakers.includes(pair[0]) && available.has(pair[1])) ||
        new Set(overrides.map(pair=>pair[0])).size!==overrides.length) fail(400,'角色音色与本条对白不匹配。');
    return {provider:value.provider,voice:value.voice,overrides};
}
export async function saveDefaultVoice(choice) {
    await profile.updateOne({_id:'speech'},{$set:{choice}},{upsert:true});
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fail(status,message) { throw Object.assign(new Error(message),{status}); }
function cleanLine(text) {
    const line=text.split(/(?:^|\n)\s*(?:\x60{3}|scene[-_]state\b|【(?:场景状态|本轮状态|状态卡)】|\{)/iu)[0].trim();
    // Keep only the utterances when a model leaves a speech tag outside the quotes.
    const quotes=[...line.matchAll(/「([^」]+)」|“([^”]+)”|"([^"\n]+)"/gu)];
    if(quotes.length && quotes[0].index===0) return quotes.map(match=>(match[1] || match[2] || match[3]).trim()).join('\n');
    return line;
}

export function spokenLines(row,lead) {
    const segments = row.segments?.length ? row.segments : speakerProse(row.text || '').segments;
    if (!segments.some(s=>s.type==='dialogue' || s.type==='narration')) {
        const text=row.dialogue?.trim();
        return text ? [{speaker:lead,text}] : [];
    }
    return segments.filter(s=>s.type==='dialogue' && typeof s.text==='string').map(s=>({
        speaker:s.speaker?.trim() || lead, text:cleanLine(s.text),
    })).filter(s=>s.text);
}

async function voiceCast(card,provider,names,hints,available) {
    for (;;) {
        const castId={card,provider};
        const saved = await casts.findOne({_id:castId});
        const cast = new Map(saved?.entries || []);
        for (const name of names) {
            const override = Object.hasOwn(hints,name) && hints[name];
            if (available.some(v=>v.id===override)) cast.set(name,override);
            if (available.some(v=>v.id===cast.get(name))) continue;
            const pool=available.map(v=>v.id);
            const usage = [...cast.values()];
            const sorted = [...pool].sort((a,b)=>usage.filter(v=>v===a).length-usage.filter(v=>v===b).length);
            cast.set(name,sorted[0]);
        }
        const entries = [...cast];
        if (saved && JSON.stringify(entries)===JSON.stringify(saved.entries)) return cast;
        if (!saved) {
            try { await casts.insertOne({_id:castId,entries,revision:1}); return cast; }
            catch (error) { if (error.code!==11000) throw error; }
        } else {
            const update = await casts.updateOne({_id:castId,revision:saved.revision},{$set:{entries},$inc:{revision:1}});
            if (update.modifiedCount) return cast;
        }
    }
}

async function cached(scope,identity,produce) {
    const filter = {...scope,digest:hash(identity)};
    const key = hash(filter);
    if (!inFlight.has(key)) {
        const promise = (async()=>{
            const saved = await clips.findOne(filter);
            if (saved) return saved.audio ? Buffer.from(saved.audio.buffer) : saved.lines;
            const value = await produce();
            const field = Buffer.isBuffer(value) ? {audio:value} : {lines:value};
            await clips.updateOne(filter,{$setOnInsert:field},{upsert:true});
            return value;
        })().finally(()=>inFlight.delete(key));
        inFlight.set(key,promise);
    }
    return inFlight.get(key);
}

async function requireSpeechKey(config) {
    if (config.protocol==='giggy-fast' && !await serviceKey(config)) fail(503,'电脑端尚未配置 Giggy 配音密钥。');
}

function needsChinese(text) {
    if (!/[a-z]/i.test(text)) return false;
    if (!/\p{Script=Han}/u.test(text)) return true;
    // A proper name in a Chinese sentence does not need a translation request.
    return /(?:\b[a-z]+[ ,;:!?'.-]+){3}[a-z]+\b/i.test(text);
}

async function chineseLines(lines,scope,settings,speechConfig) {
    const foreign = lines.map((s,i)=>({...s,i})).filter(s=>needsChinese(s.text));
    if (!foreign.length) return lines;
    const config = settings.text;
    const translations = await cached(scope,['zh-v1',config.model,config.url,foreign],async()=>{
        await requireSpeechKey(speechConfig);
        const messages = [
            {role:'system',content:'你是对白译者。把输入数组中每条 text 的原话忠实译成自然的简体中文。保留每个说话者的语气、用词强度、称谓和全部语义，不删节、润饰或续写。只输出 JSON 数组，每项含原整数 i 和译文 text。不要输出姓名、旁白或解释。'},
            {role:'user',content:JSON.stringify(foreign)},
        ];
        const ollama = config.protocol==='ollama';
        const response = await upstream(config,{model:config.model,messages,stream:false,...(ollama?{}:{temperature:0.15})},
            AbortSignal.timeout(90000),{retryBusy:false});
        if (!response.ok) { await response.body?.cancel(); fail(502,'对白翻译服务暂时不可用，请稍后再听。'); }
        const answer = await response.json();
        const content = ollama ? answer.message?.content : answer.choices?.[0]?.message?.content;
        let result;
        try { result=JSON.parse(content?.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); } catch {}
        if (!Array.isArray(result) || result.length!==foreign.length ||
            !foreign.every(({i})=>result.some(s=>s?.i===i && typeof s.text==='string' && /\p{Script=Han}/u.test(s.text))))
            fail(502,'翻译结果缺少对应的中文台词，请重试。');
        return result.map(({i,text})=>({i,text:text.trim()}));
    });
    const translated = new Map(translations.map(s=>[s.i,s.text]));
    return lines.map((s,i)=>({...s,text:translated.get(i) || s.text}));
}

function groupLines(lines,cast) {
    const groups=[];
    for (const {speaker,text} of lines) {
        const previous=groups.at(-1);
        if(previous?.speaker===speaker) previous.text+='\n'+text;
        else groups.push({speaker,voice:cast.get(speaker),text});
    }
    // Keep a single WAV clip comfortably within MongoDB's BSON size limit.
    return groups.flatMap(group=>{
        const chars=Array.from(group.text);
        const parts=[];
        while(chars.length>600) {
            const window=chars.slice(0,600).join('');
            const boundary=window.match(/[\s\S]*[。！？；.!?\n]/u)?.[0];
            const size=boundary ? Array.from(boundary).length : 600;
            parts.push({...group,text:chars.splice(0,size).join('')});
        }
        if(chars.length) parts.push({...group,text:chars.join('')});
        return parts;
    });
}

function waveParts(bytes) {
    const invalid=()=>fail(502,'配音服务返回了无法播放的 WAV 文件。');
    if (bytes.toString('ascii',0,4)!=='RIFF' || bytes.toString('ascii',8,12)!=='WAVE') invalid();
    let fmt,data;
    for(let pos=12;pos+8<=bytes.length;) {
        const name=bytes.toString('ascii',pos,pos+4);
        let size=bytes.readUInt32LE(pos+4);
        pos+=8;
        if(name==='data' && size===0xffffffff) size=bytes.length-pos;
        if(pos+size>bytes.length) invalid();
        if(name==='fmt ') fmt=bytes.subarray(pos,pos+size);
        if(name==='data') data=bytes.subarray(pos,pos+size);
        pos+=size+(size%2);
    }
    if (!fmt || fmt.length<16 || !data?.length || !fmt.readUInt16LE(12) || data.length%fmt.readUInt16LE(12)) invalid();
    return {fmt,data};
}

function joinWaves(parts) {
    if(parts.length===1) return parts[0];
    const waves=parts.map(waveParts);
    const fmt=waves[0].fmt;
    if(!waves.every(w=>w.fmt.equals(fmt))) fail(502,'各段音频的采样格式不一致。');
    const dataLength=waves.reduce((n,w)=>n+w.data.length,0);
    const header=Buffer.alloc(28+fmt.length+fmt.length%2);
    header.write('RIFF'); header.writeUInt32LE(header.length+dataLength+dataLength%2-8,4);
    header.write('WAVEfmt ',8); header.writeUInt32LE(fmt.length,16); fmt.copy(header,20);
    header.write('data',header.length-8); header.writeUInt32LE(dataLength,header.length-4);
    return Buffer.concat([header,...waves.map(w=>w.data),Buffer.alloc(dataLength%2)]);
}

function synthesize(scope,config,part) {
    const speaker=catalogue.find(v=>v.id===part.voice).speaker;
    return cached(scope,['wav-v2',config.protocol,config.url,config.model,speaker,part.text],async()=>{
        const audio=await requestSpeech(config,speaker,part.text,scope);
        waveParts(audio);
        return audio;
    });
}
export async function previewVoice(settings,{provider,voice,scene}) {
    providerConfig(settings,provider);
    const clip=sampleFrames[scene]?.[voice];
    if(!Array.isArray(clip) || !catalogue.some(v=>v.id===voice)) fail(400,'无效的试听场景或音色。');
    const bank=await readFile(new URL('./public/'+sampleFile,import.meta.url));
    const [start,count]=clip;
    return pcmWave(bank.subarray(44+start*2,44+(start+count)*2));
}
export async function dialogueAudio({scope,card,info,row,settings,input,connected}) {
    const lines=spokenLines(row,info.name || '主角');
    if (!lines.length) fail(400,'本轮没有角色对白。');
    const names=[...new Set(lines.map(s=>s.speaker))];
    // 已退役的配音选择按当前默认音色播放，历史消息无需改写。
    const inherited=currentChoice(row.voiceChoice) || await defaultVoiceChoice() || {provider:'giggy',voice:'auto'};
    const choice=validateChoice(input.selection && !['venice','community','qwen'].includes(input.selection.provider) ? input.selection : inherited,settings,names);
    const config=providerConfig(settings,choice.provider);
    const translated=await chineseLines(lines,scope,settings,config);
    const cast=await voiceCast(card,choice.provider,names,info.extensions?.nightread?.voices || {},catalogue);
    if(choice.voice!=='auto') for(const name of names) cast.set(name,choice.voice);
    for(const [name,voice] of choice.overrides) cast.set(name,voice);
    const parts=groupLines(translated,cast);
    const getClip=part=>synthesize(scope,config,part);
    if (input.playlist===true) return {parts:parts.length,selection:choice};
    if (input.part!==undefined) {
        if(!Number.isInteger(input.part) || !parts[input.part]) fail(400,'无效的对白段落。');
        return getClip(parts[input.part]);
    }
    // Older app shells expect the whole reply as a single audio response.
    const audio=[];
    for(const part of parts) {
        if(!connected()) fail(499,'播放已取消。');
        audio.push(await getClip(part));
    }
    return joinWaves(audio);
}
