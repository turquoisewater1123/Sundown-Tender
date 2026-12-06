import { displayStateLabel, displayStateValue, readMeter } from './status.mjs';
import { characterWallpaper } from './character-wallpaper.mjs';

const $ = id => document.getElementById(id);
const reading = $('reading');
const composer = $('composer');
const input = $('input');
const recognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
const nativePhone = navigator.userAgent.includes('NightReadPhone/');
window.novelCallInput = text => { if ($('call').open && !currentTurn()) void send(text); };
window.novelCallError = text => { $('call').close(); sayStatus(text); };
const mediaType = url => /\.(mp4|webm)$/i.test(url || '') ? 'video' : /\.(mp3|wav|ogg)$/i.test(url || '') ? 'audio' : 'img';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const audio = [new Audio(), new Audio()];
for (const track of audio) track.loop = true;
let musicIndex = 0;
let musicUrl = '';
let musicEnabled = false;
let fade;
let effectKey;
let activeEffects = [];
let library;
let catalogTime = 0;
let inboxCache;
let inboxTime = 0;
let branch;
const turns=new Map();
const savedLengths=new Map();
const turnErrors=new Map();
const currentTurn=()=>turns.get(branch?.id);
let selectedCard;
let activePortrait;
let activeMotion;
let animatedCharacter;
let recognition;
let speech;
const dialogueHistory=new Map();
let audioContext;
let callSession=0;
let notice = '';
let opening = false;
let navigationVersion=0;
let pendingPage;
let toastTimer;
let readingReturn = 'chat';
let detailId = null;
let bookReturn;
const selectedBookTags = new Set();
const drafts = new Map();
// A document's blob URL stays readable by same-origin tabs until that document unloads.
const recoveryWindow=URL.createObjectURL(new Blob(['1']));
const draftCopies=new Map();
let recoveryDatabase;
function saveDraftCopy(owner,text) {
    let key=draftCopies.get(owner);
    if (!key && !text) return;
    if (!key) {
        key='nightread:recovered:'+owner+':'+randomRequestId();
        draftCopies.set(owner,key);
    }
    try {
        if (text) {
            localStorage.setItem(key,JSON.stringify({text,window:recoveryWindow}));
            sessionStorage.setItem('nightread:draft-key:'+owner,key);
        }
        else {
            localStorage.removeItem(key);
            sessionStorage.removeItem('nightread:draft-key:'+owner);
            draftCopies.delete(owner);
        }
    } catch { /* The tab also keeps a session copy. */ }
}
function rememberDraft() {
    if (!branch) return;
    const key = 'nightread:draft:'+branch.id;
    saveDraftCopy(branch.id,input.value);
    if (input.value) drafts.set(key,input.value);
    else drafts.delete(key);
    try {
        if (input.value) sessionStorage.setItem(key,input.value);
        else sessionStorage.removeItem(key);
    } catch { /* The in-memory copy remains available in this tab. */ }
}
function discardBranchDrafts(ids) {
    for (const id of ids) {
        drafts.delete('nightread:draft:'+id);
        draftCopies.delete(id);
        try {
            for (const name of ['draft','draft-key','turn']) sessionStorage.removeItem('nightread:'+name+':'+id);
            for (const key of Object.keys(localStorage)) {
                if (key==='nightread:turn:'+id || ['recovered','turn','stop'].some(name=>key.startsWith('nightread:'+name+':'+id+':')))
                    localStorage.removeItem(key);
            }
        } catch {}
        if (branch?.id===id) { input.value=''; resizeInput(); }
    }
}
window.addEventListener('storage',event=>{
    if (event.key==='nightread:discard-drafts' && event.newValue) {
        try {
            const ids=JSON.parse(event.newValue);
            if (!Array.isArray(ids)) return;
            discardBranchDrafts(ids);
            if (ids.includes(branch?.id)) leaveDeletedBranch();
        } catch {}
    }
});
function leaveDeletedBranch() {
    branch=null;
    selectCard(null); renderBranch();
    catalogTime=inboxTime=0;
    void showShelf('chat');
}
window.addEventListener('pagehide',rememberDraft);
window.addEventListener('pagehide',()=>{
    for (const turn of turns.values()) if (turn.authored) rememberTurn(turn,true);
});
window.addEventListener('pageshow',event=>{
    if (event.persisted) for (const turn of turns.values()) if (turn.authored) rememberTurn(turn);
});
window.addEventListener('pagehide',stopSpeech);
const inboxView = {query:'',searchOpen:false,forks:false,top:0};
const sceneJobs = new Map();
const sceneSubmitting = new Set();
const sceneModes = new Map();
let sceneRevision = 0;
let scenePolling = false;

function enlargeImage(media, label, className) {
    const button = element('button','',className);
    button.type = 'button';
    button.setAttribute('aria-label',label);
    button.onclick = () => {
        const full = image(media.currentSrc || media.src);
        full.alt = label;
        $('full-art').replaceChildren(full);
        open($('art-viewer'));
    };
    button.append(media);
    return button;
}

function showTouchArt(card) {
    const options=[card.touchReveal,...(card.touchReveal.variants || [])];
    let active=options[0];
    const dialog = $('art-viewer'), host = $('full-art');
    const frame = element('div','','touch-art');
    const front = image(active.base), under = image(active.layer);
    under.hidden=true;
    const overlay=document.createElement('canvas');
    const ctx=overlay.getContext('2d');
    front.alt = card.name;
    frame.append(front,under,overlay);
    const hint = element('p','正在载入互动图…','touch-hint');
    host.replaceChildren(frame,hint);
    open(dialog);
    let pointer = null;
    function reset() {
        pointer = null;
        frame.classList.remove('touch-active');
        ctx.clearRect(0,0,overlay.width,overlay.height);
    }
    function resize() {
        reset();
        if (!front.naturalWidth) return;
        const scale = Math.min(host.clientWidth/front.naturalWidth,host.clientHeight/front.naturalHeight);
        frame.style.width = front.naturalWidth * scale + 'px';
        frame.style.height = front.naturalHeight * scale + 'px';
        const density=Math.min(devicePixelRatio || 1,3);
        overlay.width=Math.max(1,Math.round(front.naturalWidth*scale*density));
        overlay.height=Math.max(1,Math.round(front.naturalHeight*scale*density));
    }
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    function move(event) {
        if (pointer !== event.pointerId) return;
        const rect = frame.getBoundingClientRect();
        const x = event.clientX-rect.left, y = event.clientY-rect.top;
        frame.classList.toggle('touch-active',x>=0 && x<=rect.width && y>=0 && y<=rect.height);
        ctx.clearRect(0,0,overlay.width,overlay.height);
        if (!frame.classList.contains('touch-active')) return;
        const diameter = overlay.width * active.size;
        ctx.drawImage(brush,x*overlay.width/rect.width-diameter/2,y*overlay.height/rect.height-diameter/2,diameter,diameter);
        ctx.globalCompositeOperation='source-in';
        ctx.drawImage(under,0,0,overlay.width,overlay.height);
        ctx.globalCompositeOperation='source-over';
    }
    frame.onpointerdown = event => {
        if (pointer !== null || event.button !== 0 || !frame.classList.contains('touch-ready')) return;
        pointer = event.pointerId;
        frame.setPointerCapture(pointer);
        move(event);
    };
    frame.onpointermove = move;
    frame.onpointerup = frame.onpointercancel = frame.onlostpointercapture = event => {
        if (event.pointerId === pointer) reset();
    };
    dialog.addEventListener('close',()=>{
        observer.disconnect();
        if (frame.parentElement===host) host.replaceChildren();
    },{once:true});
    const brush = new Image();
    brush.src='art/nightread-xray-brush.png';
    let revision=0;
    async function loadPair(pair) {
        const version=++revision;
        reset();
        frame.classList.remove('touch-ready');
        active=pair;
        front.src=pair.base;
        under.src=pair.layer;
        hint.textContent='正在载入互动图…';
        try {
            await Promise.all([front.decode(),under.decode(),brush.decode()]);
            if (version!==revision || !frame.isConnected) return;
            resize();
            frame.classList.add('touch-ready');
            hint.textContent='按住图片并拖动，松手复原';
        } catch { if(version===revision) hint.textContent='互动图未载入，请关闭后重试'; }
    }
    if (options.length>1) {
        const selector=element('select','','touch-variants');
        selector.setAttribute('aria-label','选择显露画面');
        options.forEach((_,i)=>selector.add(new Option('画面 '+(i+1)+' / '+options.length,String(i))));
        selector.onchange=()=>void loadPair(options[selector.selectedIndex]);
        host.append(selector);
    }
    void loadPair(active);
}

function updateSceneSlot(slot, message, owner) {
    slot.replaceChildren();
    const key=owner+':'+message.position;
    const job=sceneJobs.get(key);
    slot.dataset.signature=JSON.stringify([job,message.media || [],sceneSubmitting.has(key)]);
    const state=message.state||{};
    const stage=selectedCard?.assets?.[message.galleryKey] || message.galleryMode!=='scene' && [state.动作,state.当前动作,state.服装阶段,state.表情,state.当前表情]
        .map(value=>typeof value==='string' && !/^插画\d+$/.test(value) ? selectedCard?.assets?.[value] : null)
        .find(url=>url && mediaType(url)==='img');
    const generated=(message.media||[]).filter(item=>item.type==='image');
    const inline=message.galleryMode!=='scene' && !stage && Object.entries(selectedCard?.embeddedArt||{}).find(([url])=>message.text?.includes(url))?.[1];
    const chosen=stage||inline;
    if(chosen) {
        const media = image(chosen,'attachment',mediaType(chosen)==='video');
        slot.append(media.tagName==='IMG' ? enlargeImage(media,'放大剧情配图','scene-enlarge') : media);
    }
    for(const [index,asset] of generated.entries()){
        const figure=element('div','','scene-figure');
        const label='第 '+(index+1)+' 张实况图';
        const remove=element('button','×','scene-delete');
        remove.type='button';
        remove.setAttribute('aria-label','删除'+label);
        remove.onclick=async()=>{
            if(!window.confirm('删除这张实况图？'))return;
            remove.disabled=true;
            try{
                await api('scene-images/'+owner+'/'+asset.id,undefined,undefined,'DELETE');
                sceneRevision++;
                message.media=message.media.filter(item=>item.id!==asset.id);
                if(slot.isConnected)updateSceneSlot(slot,message,owner);
            }catch(error){remove.disabled=false;sayStatus(error.message)}
        };
        figure.append(enlargeImage(image('media/'+asset.id,'attachment'),'放大'+label,'scene-enlarge'),remove);
        slot.append(figure);
    }
    const controls=element('div','','scene-controls');
    const mode=element('select','','scene-mode');
    mode.setAttribute('aria-label','生图通道');
    mode.add(new Option('慢速 · 免费','free'));
    mode.add(new Option('快速 · WAI（付费）','wai'));
    mode.value=sceneModes.get(key)||'free';
    mode.onchange=()=>{sceneModes.set(key,mode.value);updateSceneSlot(slot,message,owner)};
    const shotId=job?.shots?.[mode.value];
    const again=generated.length || job;
    const labels={queued:'等待准备画面…',preparing:'正在准备画面…',submitting:'正在提交图片…',waiting:'正在排队生成…',rendering:'WAI 正在生成…'};
    const button=element('button',sceneSubmitting.has(key)?'正在提交…':shotId?'原分镜重画':again?'再生成一张':'生成实况图','button scene-generate');
    mode.disabled=button.disabled=sceneSubmitting.has(key);
    const generate=async reuse=>{
        sceneSubmitting.add(key);updateSceneSlot(slot,message,owner);
        try{
            const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
            const result=await request('scene-images/'+owner,{position:message.position,mode:mode.value,requestId,...(reuse?{shotId}:{})});
            sceneRevision++;
            for(const row of result.jobs)sceneJobs.set(owner+':'+row.position,row);
        }catch(error){sceneJobs.set(key,{status:'failed',error:error.message})}
        finally{sceneSubmitting.delete(key);if(slot.isConnected)updateSceneSlot(slot,message,owner)}
    };
    button.onclick=()=>generate(!!shotId);
    button.prepend(icon('photo'));
    controls.append(mode,button);
    if(shotId){
        const change=element('button','换分镜生成','button scene-generate-new');
        change.disabled=button.disabled;
        change.onclick=()=>generate(false);
        controls.append(change);
    }
    slot.append(controls);
    for(const task of job?.tasks || (job?[job]:[])){
        const label=task.mode==='wai'?'WAI':'免费';
        const status=task.status==='failed'?'失败 · '+(task.error||'请重试。'):task.status==='queued' && task.error?task.error:labels[task.status];
        if(status)slot.append(element('small',label+' · '+status+(task.status==='waiting' && task.wait>0?' 预计 '+Math.ceil(task.wait/60)+' 分钟':''),'scene-feedback'));
    }
}

async function pollSceneImages() {
    if(!branch||scenePolling||document.hidden)return;
    scenePolling=true;
    const owner=branch.id;
    const revision=sceneRevision;
    try{
        const result=await request('scene-images/'+owner);
        if(branch?.id!==owner || revision!==sceneRevision)return;
        for(const row of result.jobs)sceneJobs.set(owner+':'+row.position,row);
        const images = new Map();
        for (const asset of result.media) {
            if (!images.has(asset.position)) images.set(asset.position,[]);
            images.get(asset.position).push(asset);
        }
        const slots = new Map(Array.from($('messages').querySelectorAll('[data-scene-position]'),slot=>[Number(slot.dataset.scenePosition),slot]));
        for(const message of branch.messages){
            const slot=slots.get(message.position);
            if(!slot)continue;
            const old=(message.media||[]).filter(m=>m.type!=='image');
            message.media=[...old,...(images.get(message.position)||[])];
            const key=owner+':'+message.position;
            const signature=JSON.stringify([sceneJobs.get(key),message.media,sceneSubmitting.has(key)]);
            if(slot.dataset.signature!==signature)updateSceneSlot(slot,message,owner);
        }
    }catch{/* Keep chat usable while image status is temporarily unavailable. */}
    finally{scenePolling=false}
}
setInterval(()=>{if(document.body.dataset.view==='reading')void pollSceneImages();},5000);

function element(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
}

const strokes = {
    back:'m14 5-7 7 7 7', next:'m9 5 7 7-7 7',
    enter:'M4 12h15m-6-6 6 6-6 6',
    add:'M12 5v14M5 12h14', trash:'M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6',
    chat:'M20 11a8 8 0 0 1-8 8H8l-5 2 1-5a8 8 0 1 1 16-5ZM8 11h1m3 0h1m3 0h.1',
    photo:'M3 5h18v14H3zM4 17l6-6 4 4 3-3 4 4m-5-8h.1',
    fork:'M7 4v16m0-8c6 0 10-2 10-8m-3 3 3-3 3 3',
    state:'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
    sound:'M3 9h4l5-4v14l-5-4H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    play:'M8 5.5 19 12 8 18.5Z', replay:'M4 10a8 8 0 1 1 1 7M4 4v6h6',
    video:'M3 6h12v12H3zm12 4 6-3v10l-6-3', download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    search:'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 5 6 6', close:'m6 6 12 12M18 6 6 18',
    history:'M3 10a9 9 0 1 1 2 8M3 4v6h6m3-4v6l4 2',
};
function icon(name) {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.classList.add('glyph');
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',strokes[name]);
    svg.append(path);
    return svg;
}
function actionButton(label, name, className='') {
    const button=element('button','','action '+className);
    button.type='button';
    button.append(icon(name),element('span',label));
    return button;
}
// Opening a dialog can move focus before the user has touched a control.
// Keep the keyboard indicator tied to keyboard navigation across all views.
const root=document.documentElement;
root.dataset.keyboard='false';
window.addEventListener('keydown',event=>{
    if(event.key==='Tab' || event.key.startsWith('Arrow')) root.dataset.keyboard='true';
},true);
window.addEventListener('pointerdown',()=>{root.dataset.keyboard='false';},true);
for(const close of document.querySelectorAll('.sheet-close')) close.replaceChildren(icon('close'));

async function api(path, data, signal, method = data === undefined ? 'GET' : 'POST') {
    const reply = await fetch('api/' + path, {
        method,
        headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data), signal,
    });
    if (!reply.ok) {
        const details = await reply.json().catch(() => ({}));
        throw Object.assign(new Error(details.error || (reply.status===401 ? '登录已过期，请重新登录夜读。' : '夜读服务暂时没有响应，请在本页重试。')),{status:reply.status});
    }
    return reply;
}
const request = async (path, data) => (await api(path, data)).json();
async function* utf8Chunks(body) {
    const reader=body.getReader();
    const decoder=new TextDecoder();
    try {
        for (;;) {
            const {done,value}=await reader.read();
            if (done) break;
            yield decoder.decode(value,{stream:true});
        }
        yield decoder.decode();
    } finally { reader.releaseLock(); }
}
let voiceLibrary;
async function loadVoiceLibrary() {
    const {createVoiceLibrary}=await import('./voice-library.mjs');
    return voiceLibrary ??= createVoiceLibrary({api,feedback,stopSpeech,unlockAudio,getContext:()=>audioContext,
        onChoiceSaved(id,position) {
            if(branch?.id===id) { dialogueHistory.delete(position); refreshPlayButton(position); }
        }});
}
async function showVoiceSettings(id,message) {
    try { await (await loadVoiceLibrary()).show(id,message); }
    catch { feedback('配音设置暂时无法载入。'); }
}

function sayStatus(text = '') {
    if ($('call').open) {
        $('call-status').textContent = text || '通话中';
        return;
    }
    notice = text;
    $('notice').textContent = text;
}

function feedback(text) {
    let toast = $('feedback');
    if (!toast) {
        toast = element('p', '', 'feedback');
        toast.id = 'feedback';
        toast.setAttribute('role', 'status');
        document.body.append(toast);
    }
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function open(dialog) {
    if (!dialog.open) dialog.showModal();
}

function image(url, className = '', attachment = false) {
    const node = element(attachment ? 'video' : mediaType(url), '', className);
    if (node.tagName === 'VIDEO') {
        node.playsInline = true;
        node.muted = !attachment;
        node.loop = !attachment;
        node.autoplay = !attachment;
        node.preload = attachment ? 'metadata' : 'auto';
        node.controls = attachment;
    } else {
        node.alt = className === 'attachment' ? '剧情配图' : '';
        node.decoding = 'async';
        node.loading = ['attachment','shelf-cover'].includes(className) ? 'lazy' : 'eager';
    }
    node.src = url;
    return node;
}

function bookCoverUrl(card) {
    return card?.coverArt?.url || card?.portrait || card?.gallery?.find(url => mediaType(url) === 'img');
}

function bookCover(card, className) {
    const cover = card.coverArt;
    const node = image(bookCoverUrl(card), className);
    if (cover) node.style.objectPosition = cover.x + '% ' + cover.y + '%';
    return node;
}

const visibleBanners = new Set();
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const bannerObserver = new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
        if (isIntersecting && target.isConnected) visibleBanners.add(target);
        else visibleBanners.delete(target);
        target.sync();
    }
});
customElements.define('nightread-motion',class extends HTMLElement {
    connectedCallback() { bannerObserver.observe(this); }
    disconnectedCallback() {
        bannerObserver.unobserve(this);
        visibleBanners.delete(this);
        this.sync();
    }
    sync() {
        const current=this.firstElementChild;
        if (!visibleBanners.has(this) || document.hidden || motionPreference.matches) {
            this.character?.dispose();
            this.character=null;
            if (current?.tagName==='VIDEO') {
                current.pause();
                current.removeAttribute('src');
                current.load();
                current.remove();
            }
            return;
        }
        if (this.dataset.still) {
            if (!this.character) {
                this.character=characterWallpaper(this,this.previousElementSibling,this.dataset.still,{keepFaceVisible:this.hasAttribute('data-auto-frame')});
                this.character.setPlaying(true);
            }
            return;
        }
        if (current) return;
        const video=document.createElement('video');
        video.loop=true;
        video.muted=true;
        video.playsInline=true;
        video.addEventListener('playing',()=>video.classList.add('playing'));
        video.addEventListener('error',()=>video.classList.remove('playing'));
        this.append(video);
        video.src=this.dataset.src;
        void video.play().catch(()=>{});
    }
});
function refreshBannerMotion(){for(const banner of visibleBanners) banner.sync();}
document.addEventListener('visibilitychange',refreshBannerMotion);
motionPreference.addEventListener('change',refreshBannerMotion);

function appendStoryCover(node,card,coverClass,isBanner=false) {
    const still=bookCoverUrl(card);
    if (!still || mediaType(still)!=='img') return;
    const cover=bookCover(card,coverClass);
    if (isBanner) {
        cover.loading='lazy';
        cover.classList.add('banner-art');
    }
    node.append(cover);
    const scene=Object.entries(card.scenePosters || {}).find(([key,url])=>
        url===still && mediaType(card.assets[key])==='video');
    const motion=scene ? card.assets[scene[0]] : (!card.coverArt || still===card.portrait) && (card.openingMotion || card.motion);
    if (!motion && card.touchReveal && [card.touchReveal,...(card.touchReveal.variants || [])]
        .some(reveal=>reveal.base===still || reveal.layer===still)) return;
    const player=document.createElement('nightread-motion');
    player.className=isBanner ? 'banner-art' : coverClass;
    player.setAttribute('aria-hidden','true');
    if (motion && mediaType(motion)==='video') player.dataset.src=motion;
    else player.dataset.still=still;
    if (isBanner && !card.coverArt) player.dataset.autoFrame='';
    if (!isBanner) cover.style.objectPosition='center';
    player.style.objectPosition=cover.style.objectPosition;
    node.append(player);
}

function storyBanner(node,card,title,meta,lastLine,coverClass) {
    node.classList.add('story-banner');
    appendStoryCover(node,card,coverClass,true);
    const copy=element('span','','banner-copy');
    copy.append(element('strong',title,'banner-title'));
    if (meta) copy.append(element('small',meta,'banner-meta'));
    if (lastLine) copy.append(element('small',lastLine,'banner-last'));
    node.append(copy);
}

function storyStats(card,saves) {
    const forks=saves.filter(row=>row.parent).length, mains=saves.length-forks;
    const meta=[];
    if (card?.title && card.title!==card.name) meta.push(card.name);
    if (mains) meta.push(mains+' 条主线');
    if (forks) meta.push(forks+' 个分支');
    if (card?.imports?.length) meta.push(card.imports.length+' 份旧记录');
    const latest=Math.max(0,...saves.map(row=>Number(new Date(row.lastActivity ?? row.created))||0));
    return {meta:meta.join(' · '),last:latest?'上次阅读 · '+dateLabel(new Date(latest)):''};
}

function avatar(card, label, className = '') {
    const face = element('span', '', 'avatar ' + className);
    face.setAttribute('aria-hidden', 'true');
    face.append(element('span', Array.from(label || '角色')[0], 'initial'));
    const sources = [...new Set([card?.face, card?.portrait].filter(url => url && mediaType(url) === 'img'))];
    if (sources.length) {
        const picture = document.createElement('img');
        picture.alt = '';
        picture.onload = () => { picture.hidden = false; };
        picture.onerror = () => {
            picture.hidden = true;
            if (sources.length) picture.src = sources.shift();
        };
        picture.hidden = true;
        picture.src = sources.shift();
        face.append(picture);
    }
    return face;
}
function readerAvatar() {
    const change = element('button','','change-face message-avatar');
    change.type = 'button';
    change.setAttribute('aria-label','更换我的头像');
    change.onclick = () => $('reader-photo').click();
    change.append(avatar({face:library?.readerFace},'我'));
    return change;
}
$('reader-photo').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    let bitmap;
    try {
        bitmap = await createImageBitmap(file);
        const side = Math.min(bitmap.width,bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 240;
        const context = canvas.getContext('2d');
        context.fillStyle = 'white';
        context.fillRect(0,0,240,240);
        context.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,240,240);
        const blob = await new Promise(done => canvas.toBlob(done,'image/jpeg',.88));
        const res = await fetch('api/reader-avatar',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:blob});
        if (!res.ok) throw new Error();
        library.readerFace = (await res.json()).face;
        for (const button of $('messages').querySelectorAll('.change-face')) button.replaceWith(readerAvatar());
        sayStatus();
    } catch { sayStatus('头像保存失败，请重新选择照片。'); }
    finally { bitmap?.close(); event.target.value = ''; }
};

const latestState = () => branch?.messages.findLast(message => message.state)?.state;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function syncWallpaper() {
    const visible = !document.hidden && document.body.dataset.view === 'reading' && !reducedMotion.matches;
    animatedCharacter?.setPlaying(visible);
    const video = $('portrait').querySelector('video.ambient-video');
    if (!video) return;
    if (!visible) video.pause();
    else if (video.paused) void video.play().catch(()=>{}); // The still stays visible until playback starts.
}
document.addEventListener('visibilitychange',syncWallpaper);
reading.addEventListener('pointerdown',syncWallpaper,{passive:true});
reducedMotion.addEventListener('change',drawPortrait);

function viewBackground(on) {
    document.body.classList.toggle('view-background',on);
    const button=$('view-background');
    button.setAttribute('aria-pressed',String(on));
    button.title=on ? '返回剧情' : '查看完整背景';
    button.setAttribute('aria-label',button.title);
}
$('view-background').onclick=()=>viewBackground(!document.body.classList.contains('view-background'));
document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && document.body.classList.contains('view-background')) viewBackground(false);
});

function drawPortrait() {
    const assets = selectedCard?.assets || {};
    const state = latestState() || {};
    const modelSelectedScene=branch?.messages.findLast(row=>row.role==='assistant')?.galleryMode==='scene';
    const variant = !modelSelectedScene && [state.动作, state.当前动作, state.着装, state.服装阶段, state.表情, state.当前表情]
        .map(key => typeof key === 'string' && Object.hasOwn(assets, key) ? assets[key] : null)
        .find(url => url && mediaType(url) !== 'audio');
    const latestScene = branch?.messages.findLast(row=>row.role==='assistant' && assets[row.galleryKey])?.galleryKey;
    const scene = variant || assets[latestScene];
    const portrait = (mediaType(scene)==='img' && scene) || selectedCard?.scenePosters?.[latestScene] || selectedCard?.portrait || selectedCard?.face;
    const sceneMotion = mediaType(scene)==='video' ? scene : null;
    const defaultMotion = !scene || latestScene==='主线开场' ? selectedCard?.openingMotion || selectedCard?.motion : null;
    const motion = reducedMotion.matches ? null : sceneMotion || defaultMotion || null;
    const animateStill = Boolean(portrait && !motion && !reducedMotion.matches);
    $('view-background').hidden=!(portrait || motion);
    if ($('view-background').hidden && document.body.classList.contains('view-background')) viewBackground(false);
    if (portrait !== activePortrait || motion !== activeMotion || animateStill !== Boolean(animatedCharacter)) {
        activePortrait = portrait;
        activeMotion = motion;
        const stage = $('portrait');
        animatedCharacter?.dispose();
        animatedCharacter = null;
        stage.querySelector('video.ambient-video')?.pause();
        for (const visual of stage.querySelectorAll(':scope > .ambient-still,:scope > .ambient-video')) visual.remove();
        const still=portrait ? image(portrait,'ambient-still') : null;
        if (still) stage.append(still);
        if (animateStill) {
            animatedCharacter=characterWallpaper(stage,still,portrait);
            syncWallpaper();
        }
        if (motion) {
            const video = image(motion,'ambient-video');
            video.autoplay = false;
            video.addEventListener('playing',()=>video.classList.add('playing'));
            for (const event of ['pause','error','emptied']) {
                video.addEventListener(event,()=>video.classList.remove('playing'));
            }
            stage.append(video);
            syncWallpaper();
        }
    }
    const sources = Object.values(assets).filter(url => mediaType(url) === 'audio');
    $('music').hidden = !sources.length;
    const ambient = typeof state.氛围 === 'string' && Object.hasOwn(assets, state.氛围) ? assets[state.氛围] : null;
    const source = mediaType(ambient) === 'audio' ? ambient : sources[0];
    if (musicEnabled && source !== musicUrl) playMusic(source);
    const effects = (Array.isArray(state.音效) ? state.音效 : [state.音效])
        .map(key => typeof key === 'string' && Object.hasOwn(assets, key) ? assets[key] : null)
        .filter(url => url && mediaType(url) === 'audio').slice(0, 3);
    const cue = musicEnabled && effects.length ? branch.id + ':' + branch.messages.length + ':' + effects.join(',') : '';
    if (effectKey !== cue) {
        effectKey = cue;
        activeEffects.forEach(effect => effect.pause());
        activeEffects = cue ? effects.map(url => {
            const effect = new Audio(url);
            effect.volume = 0.45;
            void effect.play().catch(() => {});
            return effect;
        }) : [];
    }
}

function playMusic(url) {
    clearInterval(fade);
    const previous = audio[musicIndex];
    const nextIndex = 1 - musicIndex;
    const next = audio[nextIndex];
    const previousVolume = previous.volume;
    next.pause();
    if (url) {
        next.src = url;
        next.volume = 0;
        next.play().catch(() => { if (musicUrl === url) sayStatus('点一下背景音按钮启用播放。'); });
    }
    musicUrl = url;
    musicIndex = nextIndex;
    let step = 0;
    fade = setInterval(() => {
        step += 1;
        previous.volume = Math.max(0, previousVolume * (1 - step / 10));
        next.volume = step / 10 * 0.33;
        if (step === 10) {
            previous.pause();
            clearInterval(fade);
        }
    }, 55);
}

function selectCard(card) {
    if (selectedCard?.id === card?.id) return;
    selectedCard = card;
    $('touch-art-open').hidden = !card?.touchReveal;
    $('header-face').replaceChildren(...(card ? [avatar(card,card.name)] : []));
    input.placeholder = card ? '回复' + card.name + '…' : '回复…';
    applyCardColor(card,h => document.documentElement.style.setProperty('--story-hue',String(Math.round(h))),()=>selectedCard===card);
}

function applyCardColor(card,applyTheme,isCurrent,source=card?.portrait) {
    const key = card?.id || '';
    const hue = Array.from(key).reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0)%360;
    applyTheme(hue);
    if (source) {
        const cover = new Image();
        cover.onload = () => {
            if (!isCurrent()) return;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 16;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(cover,0,0,16,16);
            const pixels = ctx.getImageData(0,0,16,16).data;
            let x=0,y=0;
            for (let i=0;i<pixels.length;i+=4) {
                const [r,g,b]=pixels.subarray(i,i+3);
                if (!pixels[i+3] || Math.max(r,g,b)-Math.min(r,g,b)<24) continue;
                x+=2*r-g-b; y+=Math.sqrt(3)*(g-b);
            }
            if (Math.hypot(x,y)>0) applyTheme((Math.atan2(y,x)*180/Math.PI+360)%360);
        };
        cover.src=source;
    }

}

function jump() { reading.scrollTop = reading.scrollHeight; }
function revealLatestProse() {
    const prose=$('messages').lastElementChild?.querySelector('.prose');
    if (!prose || currentTurn()?.reply.isConnected) { jump(); return; }
    // 给最后一句留出阅读空间，后面的状态、配图仍可向下翻看。
    reading.scrollTop += prose.getBoundingClientRect().bottom - reading.getBoundingClientRect().top - reading.clientHeight * 0.65;
}
const nearBottom = () => reading.scrollHeight - reading.scrollTop - reading.clientHeight < 104;
let lastReadingHeight = reading.clientHeight;
new ResizeObserver(() => {
    const height = reading.clientHeight;
    const wasAtEnd = reading.scrollHeight - reading.scrollTop - lastReadingHeight <= 3;
    if (height < lastReadingHeight && wasAtEnd && document.body.dataset.view === 'reading') jump();
    lastReadingHeight = height;
    $('jump').hidden = nearBottom();
}).observe(reading);
function fitKeyboard() {
    const viewport = window.visualViewport;
    const shell = document.querySelector('.shell');
    if (document.activeElement === input && viewport && viewport.scale === 1 && innerHeight - viewport.height > 80)
        shell.style.height = viewport.height+'px';
    else shell.style.removeProperty('height');
}
window.visualViewport?.addEventListener('resize',fitKeyboard);
input.addEventListener('focus',fitKeyboard);
input.addEventListener('blur',()=>document.querySelector('.shell').style.removeProperty('height'));
reading.addEventListener('scroll', () => { $('jump').hidden = nearBottom(); });
$('jump').onclick = jump;

function renderHeader() {
    $('route').textContent = branch?.customTitle ? branch.title : savedTitle(branch?.title || '夜读');
    $('character').textContent = selectedCard?.name || '互动小说';
    $('welcome-name').textContent = '';
    $('begin').textContent = selectedCard ? '开始阅读' : '选择角色';
    $('inspect').disabled = !latestState();
    $('phone').disabled = !branch;
    $('welcome').hidden = Boolean(branch);
    $('footer').hidden = !branch;
    $('messages').hidden = !branch;
    drawPortrait();
}

const guestInks = ['teal','indigo','umber','moss','plum','slate'];
const storyInks = new Map();

function speakerInk(card, name) {
    if (name === card?.name) return 'lead';
    const key = 'nightread:speaker-inks:' + (card?.id || '');
    if (!storyInks.has(key)) {
        let saved = [];
        try { saved = JSON.parse(localStorage.getItem(key)) || []; } catch {}
        storyInks.set(key, new Map(Array.isArray(saved) ? saved.filter(pair =>
            Array.isArray(pair) && typeof pair[0] === 'string' && guestInks.includes(pair[1])) : []));
    }
    const cast = storyInks.get(key);
    if (!cast.has(name)) {
        const hash = Array.from(name).reduce((n,c) => (n*31+c.codePointAt(0))>>>0,0);
        const start = hash % guestInks.length;
        const used = new Set(cast.values());
        const ink = guestInks.slice(start).concat(guestInks.slice(0,start)).find(value=>!used.has(value)) || guestInks[start];
        cast.set(name,ink);
        try { localStorage.setItem(key,JSON.stringify([...cast])); } catch {}
    }
    return cast.get(name);
}

function renderProse(prose, message, card) {
    const clean = text => card?.embeddedArt && text.includes('<img')
        ? text.replace(/(?:<div\b[^>]*>\s*)?<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>(?:\s*<\/div>)?/gi,'').trim()
        : text;
    if (!message.segments?.length) {
        prose.textContent = clean(message.text);
        return;
    }
    if (!prose.firstElementChild?.classList.contains('prose-run')) prose.replaceChildren();
    message.segments.forEach((segment,index) => {
        let run = prose.children[index];
        if (!run) {
            run = element('span','','prose-run');
            prose.append(run);
        }
        const speaker = segment.type==='dialogue' && segment.speaker || '';
        if (speaker !== (run.title || '')) {
            run.title = speaker;
            if (speaker) run.dataset.ink = speakerInk(card,speaker);
            else delete run.dataset.ink;
        }
        const value = (index ? '\n\n' : '') + clean(segment.text);
        if (run.textContent !== value) run.textContent = value;
    });
    while (prose.children.length > message.segments.length) prose.lastElementChild.remove();
}

function messageNode(message, pending = false, previousState) {
    const article = element('article', '', message.role);
    const isUser = message.role === 'user';
    article.append(isUser ? readerAvatar() : avatar(selectedCard, selectedCard?.name, 'message-avatar'));
    const bubble=element('div','','message-bubble');
    article.append(bubble);
    const header = element('div', '', 'message-top');
    header.append(element('span', isUser ? '我' : selectedCard?.name || '角色'));
    if (!pending) {
        const more = element('button', '···', 'more');
        more.setAttribute('aria-label', '打开这条消息的操作');
        more.onclick = () => messageActions(message);
        header.append(more);
        let hold;
        let x;
        let y;
        function clearHold() { clearTimeout(hold); }
        article.addEventListener('pointerdown', event => {
            if (event.target.closest('button,video') || !event.isPrimary || event.button !== 0) return;
            [x, y] = [event.clientX, event.clientY];
            hold = setTimeout(() => messageActions(message), 550);
        });
        article.addEventListener('pointermove', event => {
            if (Math.hypot(event.clientX - x, event.clientY - y) > 10) clearHold();
        });
        for (const name of ['pointerup', 'pointercancel', 'pointerleave']) article.addEventListener(name, clearHold);
    }
    const prose = element('div', '', 'prose');
    if (isUser) prose.textContent = message.text;
    else renderProse(prose,message,selectedCard);
    bubble.append(header, prose);
    if (!pending && message.role === 'assistant') {
        if (message.state && (Object.keys(message.state).length || message.stateDiagnostics)) {
            const panel = element('details', '', 'turn-state');
            const previous=previousState === undefined ? branch?.messages.findLast(row=>row.position<message.position && row.role==='assistant' && row.state)?.state : previousState;
            const changes=message.stateChanges || (previous?Object.keys(message.state).filter(key=>JSON.stringify(message.state[key])!==JSON.stringify(previous[key])):[]);
            const ordered=Object.fromEntries([...changes,...Object.keys(message.state)].map(key=>[key,message.state[key]]));
            const rows=fieldList(ordered,0,previous);
            const heading=message.stateStatus==='carried'?'本轮状态 · 未取得更新，沿用上轮':message.stateStatus==='unchanged'?'本轮状态 · 无变化':'本轮状态';
            panel.append(element('summary', heading), rows);
            if(message.stateDiagnostics?.initial && message.stateStatus==='carried')
                panel.append(element('small',message.stateDiagnostics.initial+'；补全结果：'+message.stateDiagnostics.repair,'meter-note'));
            bubble.append(panel);
            if (changes.length) {
                const preview=fieldList(Object.fromEntries(changes.filter(key=>Object.hasOwn(message.state,key)).map(key=>[key,message.state[key]])),0,previous);
                preview.classList.add('changed-fields');
                bubble.append(preview);
            }
        }
    }
    for (const media of message.media || []) if(media.type!=='image') bubble.append(image('media/' + media.id, 'attachment', media.type === 'video'));
    if(!pending && message.role==='assistant'){
        const slot=element('div','','scene-images');
        slot.dataset.scenePosition=message.position;
        updateSceneSlot(slot,message,branch.id);
        bubble.append(slot);
        if(hasDialogue(message)) article.append(dialogueControls(message));
    }
    return article;
}

function renderBranch(scroll = true) {
    let previous = null;
    $('messages').replaceChildren(...(branch?.messages || []).map(message => {
        const node = messageNode(message,false,previous);
        if (message.role==='assistant' && message.state) previous=message.state;
        return node;
    }));
    const active=currentTurn();
    if(active && active.position===branch.messages.length)$('messages').append(active.user,active.reply);
    renderHeader();
    if (scroll) revealLatestProse();
}

function remember() {
    try { localStorage.setItem('novel-branch', branch.id); } catch { /* Private browser mode. */ }
}

async function loadBranch(next,version=navigationVersion) {
    if(next.messages.length<(savedLengths.get(next.id)||0))next=await request('branch/'+next.id);
    if (version!==navigationVersion) return;
    rememberReadingPosition();
    if (next.id !== branch?.id) {
        viewBackground(false);
        stopSpeech();
        dialogueHistory.clear();
        rememberDraft();
        const key = 'nightread:draft:'+next.id;
        input.value = drafts.get(key) || '';
        try {
            // A duplicated tab can inherit sessionStorage. Only show its durable draft after claiming it.
            const needsClaim=sessionStorage.getItem('nightread:draft-key:'+next.id) && !draftCopies.has(next.id);
            input.value=needsClaim?'':sessionStorage.getItem(key) ?? input.value;
        } catch {}
        resizeInput();
    }
    branch = next;
    updateControls();
    sayStatus(turnErrors.get(next.id)||'');
    inboxTime = 0;
    if (!library.branches.some(row => row.id === next.id)) {
        const {messages, ...save} = next;
        library.branches.unshift(save);
    }
    selectCard(library.cards.find(item => item.id === branch.card));
    remember();
    const previousPosition = readingPositions.get(next.id);
    renderBranch(previousPosition === undefined);
    if (previousPosition !== undefined) {
        const target = $('messages').children[previousPosition.index];
        if (target) reading.scrollTop += target.getBoundingClientRect().top - reading.getBoundingClientRect().top - previousPosition.offset;
    }
    void pollSceneImages();
    if (!currentTurn()) {
        let pending=next.pendingTurn;
        let recovered=false;
        const records=await rememberedTurns(next);
        if (version!==navigationVersion || branch?.id!==next.id || currentTurn()) return;
        for (const record of records) {
            if (next.messages[record.position]?.requestId===record.requestId) {
                forgetTurn(next.id,record);
            } else if (record.position===next.messages.length && (!pending || pending.requestId===record.requestId)) {
                pending=record;
            } else {
                if (record.authored) { restoreTurnDraft(next.id,record.text); recovered=true; }
                forgetTurn(next.id,record);
            }
        }
        if (pending) void send(pending.text,pending);
        if (recovered) sayStatus('这段对话已更新，未送达的消息已放回草稿。');
    }
}

function option(label, note, action) {
    const button = element('button', '', 'button choice');
    button.append(element('span', label, 'choice-name'), ...(note ? [element('small', note)] : []));
    button.onclick = action;
    return button;
}

async function activate(operation, dialog) {
    if (opening) return;
    const version=++navigationVersion;
    if (dialog === $('shelf') && document.body.dataset.view === 'chat') inboxView.top = dialog.scrollTop;
    rememberHistoryView();
    opening = true;
    dialog?.setAttribute('aria-busy', 'true');

    sayStatus();
    try {
        const next = await operation();
        if (version!==navigationVersion) return;
        await loadBranch(next,version);
        if (version!==navigationVersion) return;
        if (dialog === $('shelf')) {
            readingReturn = ['history','detail'].includes(document.body.dataset.view) ? document.body.dataset.view : 'chat';
        } else if (document.body.dataset.view === 'reading') {
            markPage('reading');
        }
        dialog?.close();
    } catch (error) {
        if (version!==navigationVersion) return;
        if (dialog === $('shelf') && dialog.open) {
            const errorMessage = element('p','这段对话暂时无法打开，请重试。','import-progress');
            errorMessage.setAttribute('role','alert');
            $('shelf-content').querySelector('[role="alert"]')?.remove();
            $('shelf-content').prepend(errorMessage);
            return;
        }
        dialog?.close();
        sayStatus(error.message);
        if (!branch) $('welcome-name').textContent = error.message;
    } finally {
        opening = false;
        dialog?.removeAttribute('aria-busy');
        if ($('feedback')?.textContent === '正在打开…') $('feedback').hidden = true;
        if (pendingPage) { const page = pendingPage; pendingPage = null; void showShelf(page); }
    }
}

function newBranch(card, opening) {
    if (card) void activate(() => request('branches', { card: card.id, opening }), $('shelf'));
}

const readingPositions = new Map();
function rememberReadingPosition() {
    if (!branch || document.body.dataset.view !== 'reading') return;
    if (nearBottom()) { readingPositions.delete(branch.id); return; }
    const top = reading.getBoundingClientRect().top;
    const rows = Array.from($('messages').children);
    const index = rows.findIndex(row=>row.getBoundingClientRect().bottom>top);
    if (index >= 0) readingPositions.set(branch.id,{index,offset:rows[index].getBoundingClientRect().top-top});
}
function markPage(page) {
    if (page!=='reading') viewBackground(false);
    if(page!=='voices') voiceLibrary?.leavePage();
    if (page !== 'reading') rememberReadingPosition();
    document.body.dataset.view = page;
    syncWallpaper();
    const url=new URL(location.href);
    if(page==='detail') url.searchParams.set('story',detailId);
    else url.searchParams.delete('story');
    if(['books','history','voices'].includes(page)) url.searchParams.set('page',page);
    else url.searchParams.delete('page');
    const previous = history.state;
    const route = {page, story:page === 'detail' ? detailId : null, branch:page === 'reading' ? branch?.id : null, returnPage:readingReturn};
    if (page==='reading') {
        const label={history:'返回历史剧本',detail:'返回剧本详情',chat:'返回聊天库'}[readingReturn] || '返回聊天库';
        $('library').setAttribute('aria-label',label);
        $('library').title=label;
    }
    if (page==='history' && previous?.page==='history') route.historyView=previous.historyView;
    if (previous?.nightread && previous.page !== page) {
        history.pushState({...route,nightread:true,hasParent:true},'',url);
    } else {
        history.replaceState({...route,nightread:true,hasParent:previous?.hasParent || false},'',url);
    }
    document.querySelector('.shell').inert = page !== 'reading';
    $('find-chats').hidden = page !== 'chat';
    $('shelf').querySelector('.sheet > header').hidden = ['history','detail'].includes(page);
    $('shelf').setAttribute('aria-label',({detail:'剧本详情',history:'历史剧本',books:'剧本库',chat:'聊天库',voices:'音色馆'})[page] || '夜读');
    for (const button of $('dock').children) button.setAttribute('aria-current',button.dataset.page===page?'page':'false');
}
function returnTo(page) {
    if (history.state?.hasParent) history.back();
    else void showShelf(page);
}
const staleReadingNotice='暂时无法同步，当前显示上次打开的记录。';
let readingSync=0;
async function syncVisibleReading() {
    if (document.hidden || opening || !branch || currentTurn() || document.body.dataset.view!=='reading') return;
    const id=branch.id, version=navigationVersion, sync=++readingSync;
    const stillReading=()=>sync===readingSync && navigationVersion===version && !opening && branch?.id===id &&
        document.body.dataset.view==='reading' && !currentTurn();
    try {
        const latest=await request('branch/'+id);
        if (!stillReading()) return;
        if (latest.messages.length>branch.messages.length || latest.pendingTurn) await loadBranch(latest,version);
        else if (notice===staleReadingNotice) sayStatus();
    } catch (error) {
        if (!stillReading()) return;
        if (error.status===404) { discardBranchDrafts([id]); leaveDeletedBranch(); }
        else if (!notice) sayStatus(staleReadingNotice);
    }
}
window.addEventListener('online',syncVisibleReading);
document.addEventListener('visibilitychange',syncVisibleReading);
window.addEventListener('pageshow',event=>{if(event.persisted) void syncVisibleReading();});
window.addEventListener('popstate', async ({state}) => {
    if (!state?.nightread) return;
    const version=++navigationVersion;
    pendingPage=null;
    for (const dialog of document.querySelectorAll('dialog[open]:not(#shelf)')) dialog.close();
    if (state.page === 'reading' && state.branch) {
        try {
            const saved=await request('branch/'+state.branch);
            if (version!==navigationVersion) return;
            await loadBranch(saved,version);
            if (version!==navigationVersion) return;
            readingReturn=state.returnPage || 'chat';
            if ($('shelf').open) $('shelf').close();
            markPage('reading');
        } catch (error) {
            if (version!==navigationVersion) return;
            if (error.status===404 && branch?.id===state.branch) { discardBranchDrafts([state.branch]); leaveDeletedBranch(); return; }
            if (branch?.id!==state.branch) { void showShelf('chat'); return; }
            if ($('shelf').open) $('shelf').close();
            markPage('reading');
            sayStatus(staleReadingNotice);
        }
        return;
    }
    if (state.page === 'detail') detailId = state.story;
    void showShelf(state.page);
});
$('dock').onclick = event => {
    const page=event.target.closest('button')?.dataset.page;
    if (!page) return;
    if (!opening && $('shelf').open && document.body.dataset.view === page) return;
    void showShelf(page);
};
$('shelf').onclose = () => {
    if ($('shelf').open) return;
    markPage('reading');
    $('reading').focus({ preventScroll:true });
};
window.novelBack = () => {
    if ($('art-viewer').open) { $('art-viewer').close(); return true; }
    if ($('erase-confirm').open) { if (!$('erase-accept').disabled) $('erase-confirm').close(); return true; }
    for (const id of ['voices','rename-route','story-routes','call','actions','status']) {
        if ($(id).open) { $(id).close(); return true; }
    }
    if (opening) { feedback('正在打开，请稍候…'); return true; }
    const search = $('shelf-content').querySelector('.inbox-search');
    if ($('shelf').open && search && !search.hidden) { $('find-chats').click(); return true; }
    if (history.state?.hasParent) { history.back(); return true; }
    if (document.body.dataset.view==='detail') { void showShelf('books'); return true; }
    if (document.body.dataset.view === 'reading') { void showShelf(readingReturn); return true; }
    if (document.body.dataset.view !== 'chat') { void showShelf('chat'); return true; }
    return false;
};

function dateLabel(date) {
    const current = new Date();
    if (current.toDateString() === date.toDateString()) return date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
    current.setDate(current.getDate() - 1);
    if (current.toDateString() === date.toDateString()) return '昨天';
    return date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
}

function savedTitle(title) {
    if (title === '主线') return '初遇';
    const oldFork = /^第 (\d+) 条的分支$/.exec(title);
    if (oldFork) return '另一种可能 · '+oldFork[1];
    const stamp = /(?:^| - )(\d{4})-(\d{2})-(\d{2})@(\d{2})h(\d{2})m\d{2}s\d*ms$/.exec(title);
    return stamp ? `${Number(stamp[2])}月${Number(stamp[3])}日 ${stamp[4]}:${stamp[5]} 的对话` : title;
}

function renderInbox(menu, entries) {
    const search = element('input', '', 'book-search inbox-search');
    search.type = 'search';
    search.hidden = !inboxView.searchOpen;
    search.value = inboxView.query;
    search.placeholder = '搜索角色、剧本或消息';
    search.setAttribute('aria-label', search.placeholder);
    const find = $('find-chats');
    find.setAttribute('aria-expanded',String(!search.hidden));
    find.onclick = () => {
        search.hidden = !search.hidden;
        inboxView.searchOpen = !search.hidden;
        find.setAttribute('aria-expanded', String(!search.hidden));
        if (search.hidden) { search.value = ''; filter(); }
        else search.focus();
    };
    const tabs = element('div', '', 'inbox-tabs');
    const list = element('section', '', 'inbox');
    const empty = element('p', '', 'empty');
    const discover = option('去剧本库', '', () => showShelf('books'));
    discover.classList.add('discover');
    const forks = new Set(library.branches.filter(b => b.parent).map(b => b.card));
    let onlyForks = inboxView.forks;
    for (const [label, forksOnly] of [['全部',false],['有分支',true]]) {
        const tab = element('button', label);
        tab.type = 'button';
        tab.setAttribute('aria-pressed', String(forksOnly === onlyForks));
        tab.onclick = () => {
            onlyForks = forksOnly;
            inboxView.forks = forksOnly;
            for (const other of tabs.children) other.setAttribute('aria-pressed',String(other === tab));
            filter();
        };
        tabs.append(tab);
    }
    for (const entry of entries) {
        const story = library.cards.find(card => card.id === entry.card);
        const name = story?.name || entry.title;
        const preview = (entry.preview || '').replace(/<[^>]*(?:>|$)/g,'').replace(/\*+/g,'').replace(/\s+/g,' ').trim();
        const row = element('button', '', 'inbox-row');
        row.type = 'button';
        row.dataset.branch=entry.id;
        row.dataset.forked = String(forks.has(entry.card));
        row.dataset.search = [name, story?.title, preview].filter(Boolean).join(' ').replace(/\s+/g,' ').toLocaleLowerCase();
        row.onclick = () => {
            if (currentTurn() && branch?.id === entry.id) {
                readingReturn='chat';
                $('library').setAttribute('aria-label','返回聊天库');
                $('shelf').close();
                return;
            }
            void activate(() => request('branch/' + entry.id), $('shelf'));
        };
        const saved = library.branches.find(b => b.id === entry.id);
        const date = new Date(saved?.lastActivity ?? saved?.created);
        const meta=[savedTitle(entry.title),Number.isFinite(date.getTime()) && dateLabel(date)].filter(Boolean).join(' · ');
        storyBanner(row,story,story?.title || name,meta,preview || '继续对话','inbox-jacket');
        const lineWrap=element('div','','inbox-entry');
        lineWrap.append(row,removeButton('branch',entry.id,(story?.title || name)+' · '+savedTitle(entry.title)));
        list.append(lineWrap);
    }
    function filter() {
        inboxView.query = search.value;
        const term = search.value.trim().replace(/\s+/g,' ').toLocaleLowerCase();
        let visible = 0;
        for (const wrap of list.children) {
            const row=wrap.firstElementChild;
            wrap.hidden = !row.dataset.search.includes(term) || (onlyForks && row.dataset.forked !== 'true');
            if (!wrap.hidden) visible++;
        }
        empty.hidden = visible > 0;
        empty.textContent = term ? '没有找到相关对话' : onlyForks ? '还没有分支对话' : '还没有聊过的剧本';
        discover.hidden = entries.length > 0;
    }
    search.oninput = filter;
    filter();
    menu.replaceChildren(search,tabs,list,empty,discover);
}

async function showShelf(page='books') {
    if (opening) { pendingPage = page; return; }
    rememberHistoryView();
    const version=++navigationVersion;
    stopSpeech();
    if ($('shelf').open && document.body.dataset.view === 'chat') inboxView.top = $('shelf').scrollTop;
    opening = true;
    $('shelf').setAttribute('aria-busy','true');

    try {
        if(page==='voices') {
            const menu=$('shelf-content');
            menu.ondragover=menu.ondrop=null;
            $('shelf').querySelector('h2').textContent='音色馆';
            markPage(page);
            const voices=await loadVoiceLibrary();
            if (version!==navigationVersion) return;
            voices.showPage(menu);
            if(!$('shelf').open) $('shelf').show();
            $('shelf').scrollTop=0;
            return;
        }
        const now = Date.now();
        const needCatalog = !library || now - catalogTime > 60000;
        const needInbox = page === 'chat' && (!inboxCache || now - inboxTime > 15000);
        const [catalog, inbox, saves] = await Promise.all([
            needCatalog ? request('library') : null,
            needInbox ? request('inbox') : null,
            !needCatalog && (page === 'history' || needInbox) ? request('branches') : null,
        ]);
        if (version!==navigationVersion) return;
        if (catalog) { library = catalog; catalogTime = now; }
        if (saves) library.branches = saves;
        if (inbox) { inboxCache = inbox; inboxTime = now; }
        const menu = $('shelf-content');
        menu.ondragover = menu.ondrop = null;
        if (page==='detail') {
            const card=library.cards.find(item=>item.id===detailId);
            if(card){renderDetail(card); if (!$('shelf').open) $('shelf').show(); return;}
            page='books';
        }
        if (page==='chat') {
            const entries=inboxCache;
            $('shelf').querySelector('h2').textContent='聊天库';
            renderInbox(menu, entries);
            markPage('chat');
            if (!$('shelf').open) $('shelf').show();
            $('shelf').scrollTop=inboxView.top;
            return;
        }
        const showHistory=page==='history';
        $('shelf').querySelector('h2').textContent=showHistory?'历史剧本':'剧本库';
        markPage(showHistory?'history':'books');
        const historyView=showHistory && history.state?.historyView;
        if (showHistory) renderHistory(menu,historyView);
        else renderLibrary(menu);
        if (!$('shelf').open) $('shelf').show();
        $('shelf').scrollTop=historyView?.top || 0;
        if(page==='books' && bookReturn){
            const {query,top,id}=bookReturn;
            bookReturn=null;
            const search=menu.querySelector('.book-search');
            search.value=query;
            search.oninput();
            $('shelf').scrollTop=top;
            [...menu.querySelectorAll('.book-card')].find(row=>row.dataset.id===id)?.focus({preventScroll:true});
        }
    } catch (error) {
        if (version!==navigationVersion) return;
        const retry = option('重新加载', '', () => showShelf(page));
        retry.classList.add('discover');
        $('shelf-content').replaceChildren(element('p','暂时无法加载，请检查电脑端连接。','empty'),retry);
        $('shelf').querySelector('h2').textContent = {chat:'聊天库',history:'历史剧本',books:'剧本库',voices:'音色馆'}[page];
        markPage(page);
        $('find-chats').hidden = true;
        if (!$('shelf').open) $('shelf').show();
    } finally {
        opening = false;
        $('shelf').removeAttribute('aria-busy');
        if ($('feedback')?.textContent === '正在加载…') $('feedback').hidden = true;
        if (pendingPage) { const next = pendingPage; pendingPage = null; void showShelf(next); }
    }
}

function renderLibrary(menu) {
    const books = element('section');
    menu.replaceChildren(books);
    const chooser = element('input');
    chooser.type = 'file';
    chooser.accept = '.json,.png';
    chooser.hidden = true;
    const importButton = actionButton('导入剧本','add','import-story');
    importButton.onclick=()=>chooser.click();
    const search = element('input','','book-search');
    search.type='search';
    search.placeholder='搜索剧名、角色或标签';
    search.setAttribute('aria-label',search.placeholder);
    const progress = element('p','','import-progress');
    progress.setAttribute('role','status');
    async function importFile(file) {
        if (!file || importButton.disabled) return;
        importButton.disabled = true;
        progress.textContent = '正在导入原稿…';
        try {
            const response = await fetch('api/import-card',{method:'POST',body:file});
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || '导入失败');
            catalogTime = inboxTime = 0;
            await showShelf();
        } catch { progress.textContent = '无法导入这张剧本卡，请检查文件后重试。'; }
        finally { importButton.disabled = false; chooser.value = ''; }
    }
    chooser.onchange = () => importFile(chooser.files[0]);
    menu.ondragover = event => event.preventDefault();
    menu.ondrop = event => { event.preventDefault(); void importFile(event.dataTransfer.files[0]); };
    const browse = element('div','','book-tools');
    const searchLabel=element('label','','search-field');
    searchLabel.append(icon('search'),search);
    browse.append(searchLabel,importButton,chooser);
    books.append(browse,progress);
    const filters=element('details','','shelf-filters');
    const filterTitle=element('summary','按标签筛选');
    const reset=element('button','清除筛选','shelf-tag');
    reset.type='button';
    reset.onclick=()=>{selectedBookTags.clear(); search.oninput();};
    filters.append(filterTitle);
    const used=new Set(library.cards.flatMap(card=>card.tags || []));
    const tagControls=new Map(),keywords=new Map();
    for(const [category,group] of Object.entries(library.tagGroups || {})){
        const row=element('div','','tag-category');
        row.append(element('strong',category));
        const chips=element('div','','tag-chips');
        for(const [tag,aliases] of Object.entries(group)){
            if(!used.has(tag)) continue;
            keywords.set(tag,[tag,...aliases].join(' '));
            const button=element('button',tag,'shelf-tag');
            button.type='button';
            button.onclick=()=>{
                if(selectedBookTags.has(tag)) selectedBookTags.delete(tag);
                else selectedBookTags.add(tag);
                search.oninput();
            };
            chips.append(button);
            tagControls.set(tag,button);
        }
        if(chips.childElementCount){row.append(chips); filters.append(row);}
    }
    for(const tag of selectedBookTags) if(!used.has(tag)) selectedBookTags.delete(tag);
    const filterInfo=element('div','','filter-info');
    const matches=element('span');
    matches.setAttribute('role','status');
    filterInfo.append(matches,reset);
    if(tagControls.size) books.append(filters,filterInfo);
    const noResults=element('p','','empty');
    noResults.hidden=library.cards.length>0;
    noResults.textContent='剧本库还是空的，可以导入第一部剧本。';
    books.append(noResults);
    search.oninput=()=>{
        const query=search.value.trim().toLocaleLowerCase();
        let count=0;
        for(const item of books.querySelectorAll('.book-card')){
            const tags=item.dataset.tags.split(' ');
            item.hidden=![...selectedBookTags].every(tag=>tags.includes(tag)) || !item.dataset.search.includes(query);
            if(!item.hidden) count++;
        }
        for(const [tag,button] of tagControls) button.setAttribute('aria-pressed',String(selectedBookTags.has(tag)));
        const active=[...selectedBookTags];
        filterTitle.textContent=active.length?'已选标签 · '+active.join('、'):'按标签筛选';
        filterInfo.hidden=!active.length && !query;
        matches.textContent='找到 '+count+' 部剧本';
        reset.hidden=!active.length;
        noResults.hidden=count>0;
        noResults.textContent=query || active.length?'没有符合这些条件的剧本。':'剧本库还是空的，可以导入第一部剧本。';
    };
    for (const card of library.cards) {
        const label = card.title ? `${card.title} · ${card.name}` : card.name;
        const item = element('button','','book-card');
        item.type='button';
        item.dataset.id=card.id;
        const tags=card.tags || [];
        item.dataset.tags=tags.join(' ');
        item.dataset.search=[card.title,card.name,...(card.aliases || []),card.description,card.background,
            card.touchReveal && '触摸显露 触摸去衣 X-Ray',...tags.map(tag=>keywords.get(tag) || tag)].filter(Boolean).join(' ').toLocaleLowerCase();
        item.setAttribute('aria-label',label+' 剧本详情');
        item.onclick=()=>{
            bookReturn={query:search.value,top:$('shelf').scrollTop,id:card.id};
            if (opening) { detailId=card.id; pendingPage='detail'; return; }
            renderDetail(card);
        };
        const stats=storyStats(card,library.branches.filter(row=>row.card===card.id));
        const teaser=(card.description || card.background || '').trim().split('\n')[0];
        storyBanner(item,card,card.title || card.name,stats.meta,stats.last || teaser,'shelf-cover');
        const chips=element('span','','book-tags');
        for(const tag of tags.slice(0,3)) chips.append(element('span',tag));
        if(chips.childElementCount) item.querySelector('.banner-copy').append(chips);
        books.append(item);

    }
    search.oninput();
}

function renderDetail(card) {
    detailId=card.id;
    markPage('detail');
    const menu=$('shelf-content');
    menu.ondrop=menu.ondragover=null;
    $('shelf').querySelector('h2').textContent='剧本详情';
    const story=element('article','','story-detail');
    const back=actionButton('返回','back','detail-back compact-action');
    back.onclick=()=>returnTo('books');
    const heading=element('header','','detail-heading');
    heading.append(element('h1',card.title || card.name));
    heading.firstChild.tabIndex=-1;
    if(card.title && card.title!==card.name) heading.append(element('p',card.name));
    const recent = library.branches.filter(row=>row.card===card.id)
        .sort((a,b)=>(b.lastActivity ?? b.created)-(a.lastActivity ?? a.created))[0];
    const start=actionButton(recent ? '从此开场另起故事' : '开始聊天','enter','start-story');
    let selectedOpening;
    start.onclick=()=>newBranch(card,selectedOpening);
    const nav=element('nav','','detail-nav');
    const remove=removeButton('story',card.id,card.title || card.name);
    const more=element('details','','detail-more');
    const moreLabel=element('summary','•••');
    moreLabel.setAttribute('aria-label','更多剧本操作');
    more.append(moreLabel,remove);
    nav.append(back,more);
    story.append(nav);
    const hero=element('div','','story-cover');
    appendStoryCover(hero,card,'detail-hero');
    hero.append(heading);
    story.append(hero);
    const detailTags=element('div','','tag-chips detail-tags');
    for(const tag of card.tags || []){
        const button=element('button',tag,'shelf-tag');
        button.type='button';
        button.setAttribute('aria-label','查看带有「'+tag+'」标签的剧本');
        button.onclick=()=>{selectedBookTags.clear();selectedBookTags.add(tag);bookReturn=null;void showShelf('books');};
        detailTags.append(button);
    }
    if(detailTags.childElementCount) story.append(detailTags);
    if (card.touchReveal) {
        const reveal=element('button','触摸显露','reveal-button');
        reveal.type='button';
        reveal.onclick=()=>showTouchArt(card);
        story.append(reveal);
    }
    applyCardColor(card,h=>story.style.setProperty('--cover-hue',String(Math.round(h))),()=>story.isConnected,bookCoverUrl(card));
    const controls=element('div','','story-controls');
    if (recent) {
        const resume = actionButton('继续阅读','chat','resume-story');
        resume.onclick = ()=>activate(()=>request('branch/'+recent.id),$('shelf'));
        controls.append(resume);
    }
    else controls.append(start);
    nav.insertBefore(controls,more);
    const section=(label,value)=>{
        if(value) story.append(element('h3',label),element('p',value,'detail-prose'));
    };
    const desc=card.description?.trim(), bg=card.background?.trim();
    if (desc && !bg?.includes(desc)) section(card.descriptionLabel || '故事简介',desc);
    section('故事背景',bg);
    section('你的角色',card.guide?.role);
    section('你可以怎么开始',card.guide?.play);
    section('故事主题',card.guide?.themes);
    const openingArea=element('section','','detail-openings');
    story.append(openingArea);
    if (card.authorCopy) {
        const original=element('details','','author-copy');
        original.append(element('summary','查看作者资料'));
        for (const value of new Set([card.authorCopy.description,card.authorCopy.background].filter(Boolean)))
            original.append(element('p',value,'detail-prose'));
        story.append(original);
    }
    const gallery=element('div','','detail-gallery');
    for(const url of new Set([...(card.gallery || []),card.motion].filter(url=>url && url!==card.portrait))) {
        const media=image(url,'',mediaType(url)==='video');
        if(media.tagName==='IMG') {
            media.loading='lazy';
            gallery.append(enlargeImage(media,'放大剧照 '+(gallery.childElementCount+1),'gallery-image'));
        } else {
            media.preload = 'none';
            const scene = Object.keys(card.assets || {}).find(key => card.assets[key] === url);
            if (card.scenePosters?.[scene]) media.poster = card.scenePosters[scene];
            gallery.append(media);
        }
    }
    if(gallery.childElementCount) {
        const bar=element('div','','gallery-heading');
        bar.append(element('h3','剧本图集'));
        if(gallery.childElementCount>1) {
            for(const [direction,name,label] of [[-1,'back','上一张图'],[1,'next','下一张图']]) {
                const step=actionButton(label,name,'compact-action');
                step.onclick=()=>{
                    const frames=[...gallery.children];
                    const left=gallery.getBoundingClientRect().left;
                    const next=direction>0 ? frames.find(frame=>frame.getBoundingClientRect().left>left+2) : frames.reverse().find(frame=>frame.getBoundingClientRect().left<left-2);
                    if(next) gallery.scrollBy({left:next.getBoundingClientRect().left-left,behavior:'instant'});
                };
                bar.append(step);
            }
            const update=()=>{
                bar.children[1].disabled=gallery.scrollLeft<=1;
                bar.children[2].disabled=gallery.scrollLeft+gallery.clientWidth>=gallery.scrollWidth-1;
            };
            gallery.onscroll=update;
            gallery.addEventListener('load',update,true);
            requestAnimationFrame(update);
        }
        story.append(bar,gallery);
    }
    const choices=card.openingChoices || [];
    if (choices.length>1) {
        const group=element('fieldset','','opening-list');
        group.append(element('legend','选择故事开场'));
        for (const [i,choice] of choices.entries()) {
            const label=element('label','','opening-choice');
            const radio=element('input');
            radio.type='radio'; radio.name='story-opening'; radio.checked=i===0;
            radio.onchange=()=>{if(radio.checked) selectedOpening=choice.index ?? undefined;};
            const copy=element('span');
            const sceneTitle=element('strong',choice.label);
            if(!i) sceneTitle.append(element('em','默认','opening-default'));
            copy.append(sceneTitle);
            if(choice.preview && choice.preview!==choice.label) copy.append(element('small',choice.preview));
            label.append(radio,copy); group.append(label);
            if(i>=3 && choices.length>4) label.hidden=true;
        }
        if(choices.length>4){
            const more=element('button','查看其余 '+(choices.length-3)+' 个开场','shelf-tag more-openings');
            more.type='button';
            more.onclick=()=>{
                for(const label of group.querySelectorAll('.opening-choice[hidden]')) label.hidden=false;
                more.remove();
            };
            group.append(more);
        }
        openingArea.append(group);
    } else if (choices[0]) {
        openingArea.append(element('h3','故事从这里开始'),element('strong',choices[0].label),element('p',choices[0].preview,'detail-prose'));
    }
    if (recent) openingArea.append(start);
    if(card.guide?.excerpt && card.guide.excerpt.trim()!==choices[0]?.preview) section('剧情试读',card.guide.excerpt);
    // Give the detail its own opaque scroll surface, independent of the long book list.
    let edge;
    story.addEventListener('touchstart',e=>{
        const t=e.touches[0];
        edge=e.touches.length===1 && !e.target.closest('button,label,.detail-gallery,video') &&
            (t.clientX<=32 || t.clientX>=innerWidth-32) ? {x:t.clientX,y:t.clientY}:null;
    },{passive:true});
    story.addEventListener('touchcancel',()=>{edge=null;});
    story.addEventListener('touchend',e=>{
        if (!edge) return;
        const t=e.changedTouches[0],dx=t.clientX-edge.x,dy=t.clientY-edge.y;
        const inward=edge.x<=32 ? dx : -dx;
        edge=null;
        if(inward>76 && Math.abs(dy)<inward*.4 && !document.querySelector('dialog[open]:not(#shelf)')) returnTo('books');
    },{passive:true});
    menu.replaceChildren(story);
    $('shelf').scrollTop=0;
    requestAnimationFrame(()=>{if(heading.isConnected)heading.firstChild.focus({preventScroll:true});});
}

function removeButton(kind,id,label,oldTitle) {
    const story=kind==='story';
    const text=story?'删除剧本':'删除聊天';
    const trigger=actionButton(text,'trash','remove-link'+(story?'':' compact-action'));
    trigger.title=text;
    trigger.setAttribute('aria-label',text+' · '+label);
    trigger.onclick=()=>{
        const dialog=$('erase-confirm'), yes=$('erase-accept'), cancel=$('erase-cancel');
        $('erase-title').textContent=text;
        $('erase-note').textContent=story ? '永久删除《'+label+'》、全部聊天分支、旧酒馆记录和关联图片？' : '永久删除「'+label+'」的这份聊天记录？剧本和其他独立存档仍可打开。';
        $('erase-error').textContent='';
        cancel.onclick=()=>dialog.close();
        dialog.oncancel=e=>{if(yes.disabled)e.preventDefault();};
        yes.onclick=async()=>{
            yes.disabled=cancel.disabled=true;
            yes.textContent='正在删除…';
            try {
                const res=await fetch('api/'+kind+'/'+encodeURIComponent(id),{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:oldTitle})});
                if(!res.ok && res.status!==404) throw new Error((await res.json()).error);
                const removed=kind==='branch'?[id]:story?library.branches.filter(row=>row.card===id).map(row=>row.id):[];
                if (removed.length) {
                    discardBranchDrafts(removed);
                    try {
                        localStorage.setItem('nightread:discard-drafts',JSON.stringify(removed));
                        localStorage.removeItem('nightread:discard-drafts');
                    } catch {}
                }
                if(branch && (story ? branch.card===id : kind==='branch' && branch.id===id)) {
                    input.value=''; rememberDraft();
                    branch=null;selectCard(null);renderBranch();localStorage.removeItem('novel-branch');
                }
                dialog.close();
                catalogTime = inboxTime = 0;
                await showShelf(story?'books':document.body.dataset.view==='history'?'history':'chat');
            } catch(e) { $('erase-error').textContent=e.message || '删除未完成，请重试。'; }
            finally {yes.disabled=cancel.disabled=false; yes.textContent='永久删除';}
        };
        open(dialog);
    };
    return trigger;
}

// 把搜索、展开项及滚动位置保存在该条浏览器历史中，刷新阅读页后返回仍可还原。
function rememberHistoryView() {
    if (document.body.dataset.view!=='history' || history.state?.page!=='history') return;
    const search=$('shelf-content').querySelector('.book-search');
    if (!search) return;
    const expanded=Array.from($('shelf-content').querySelectorAll('.story-history[open]'),el=>el.dataset.card);
    history.replaceState({...history.state,historyView:{query:search.value,expanded,top:$('shelf').scrollTop}},'');
}
window.addEventListener('pagehide',rememberHistoryView);

function renderHistory(menu,savedView) {
    const list = element('section');
    const search = element('input','','book-search');
    search.type = 'search';
    search.placeholder = '搜索剧本、角色或故事线';
    search.value=savedView?.query || '';
    search.setAttribute('aria-label',search.placeholder);
    const empty = element('p','没有找到相关记录','empty');
    empty.hidden = true;
    search.oninput = () => {
        const term = search.value.trim().toLocaleLowerCase();
        const groups = Array.from(list.querySelectorAll('.story-history'));
        for (const group of groups) group.hidden = !group.textContent.toLocaleLowerCase().includes(term);
        empty.hidden = !term || groups.some(group=>!group.hidden);
    };
    menu.replaceChildren(search,list,empty);
    const order = [...library.branches].sort((a,b) => (b.lastActivity ?? b.created) - (a.lastActivity ?? a.created));
    const ids = new Set([...order.map(row => row.card), ...library.cards.filter(card => card.imports.length).map(card => card.id)]);
    search.hidden = !ids.size;
    if (!ids.size) list.append(element('p', '读过的剧本会出现在这里。','empty'));
    const stamp = new Intl.DateTimeFormat('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
    for (const id of ids) {
        const story = library.cards.find(card => card.id === id);
        const name = story?.name || '角色';
        const saves = order.filter(row => row.card === id);
        const older = story?.imports || [];
        const group = element('details', '', 'story-history');
        const summary = element('summary');
        const stats=storyStats(story,saves);
        storyBanner(summary,story,story?.title || name,stats.meta,stats.last,'recent-cover');
        group.append(summary);
        group.dataset.card=id;
        group.open = savedView ? savedView.expanded.includes(id) : branch?.card === id;
        list.append(group);
        const savedIds = new Set(saves.map(row => row.id));
        const children = new Map();
        for (const saved of saves) {
            const parent = savedIds.has(saved.parent) ? saved.parent : null;
            if (!children.has(parent)) children.set(parent, []);
            children.get(parent).push(saved);
        }
        const pending = (children.get(null) || []).map(saved => [saved,0]).reverse();
        while (pending.length) {
            const [saved,depth] = pending.pop();
            const date = new Date(saved.created);
            const when = Number.isFinite(date.getTime()) ? stamp.format(date) : '';
            const button = option((saved.customTitle ? saved.title : savedTitle(saved.title)),when,() => activate(() => request('branch/' + saved.id),$('shelf')));
            button.setAttribute('aria-label',[(saved.customTitle ? saved.title : savedTitle(saved.title)),name,when].filter(Boolean).join(' · '));
            button.style.setProperty('--depth', Math.min(depth,4));
            button.dataset.branch=saved.id;
            if (saved.id === branch?.id) button.setAttribute('aria-current','true');
            const line=element('div','','saved-line');
            line.append(button,removeButton('branch',saved.id,name+' · '+(saved.customTitle ? saved.title : savedTitle(saved.title))+' '+when));
            group.append(line);
            pending.push(...(children.get(saved.id) || []).map(child => [child,depth + 1]).reverse());
        }
        if (older.length) group.append(element('h3','旧酒馆记录','history-subheading'));
        for (const title of older) {
            const line=element('div','','saved-line');
            line.append(option(savedTitle(title),'导入',() => activate(
                () => request('branches',{card:id,importTitle:title}),$('shelf'))),removeButton('old-chat',id,savedTitle(title),title));
            group.append(line);
        }
    }
    search.oninput();
}

function fieldList(value, level = 0, previous) {
    const list = element('div', '', 'fields');
    if (level > 12) return list;
    for (const [name, entry] of Object.entries(value)) {
        const label = displayStateLabel(name);
        const meter = readMeter(name, entry);
        if (!meter && isObject(entry)) {
            const group = element('fieldset', '', 'field-group');
            group.append(element('legend', label), fieldList(entry, level + 1,previous?.[name]));
            list.append(group);
            continue;
        }
        const row = element('div', '', 'field');
        const content = element('div');
        row.append(element('span', label, 'field-name'), content);
        if (meter) {
            const wrap = element('div', '', 'meter');
            const fill = element('progress');
            fill.max = meter.max;
            fill.value = meter.value;
            fill.setAttribute('aria-label', label);
            const number = meter.max === 100 ? meter.value + '%' : `${meter.value}/${meter.max}`;
            wrap.append(fill, element('span', number));
            const old=readMeter(name,previous?.[name]) || (previous?.[name]===0?{value:0,max:100}:null);
            if(old){
                const delta=Math.round(100*(meter.value/meter.max-old.value/old.max));
                if(delta){
                    wrap.classList.add('meter-changed');
                    const badge=element('small',(delta>0?'↑':'↓')+Math.abs(delta),'meter-delta');
                    badge.title='比上轮'+(delta>0?'上升':'下降')+Math.abs(delta)+'个百分点';
                    wrap.append(badge);
                }
            }
            content.append(wrap);
            if (meter.note) content.append(element('div', meter.note, 'meter-note'));
        } else if (Array.isArray(entry)) {
            content.className = 'tags';
            for (const item of entry) {
                if (item && typeof item === 'object') content.append(fieldList(item, level + 1));
                else content.append(element('span', displayStateValue(item), 'tag'));
            }
            if (!entry.length) content.textContent = '0';
        } else {
            content.textContent = displayStateValue(entry);
        }
        list.append(row);
    }
    return list;
}

function showState(state) {
    $('fields').replaceChildren(fieldList(state));
    open($('status'));
}

function messageActions(message) {
    if (opening || $('actions').open) return;
    const slot = $('message-actions');
    slot.replaceChildren(option('从这里新建分支', '', () => activate(
        () => request('branches', { parent: branch.id, position: message.position }), $('actions'))));
    if (message.state) slot.append(option('查看当时的状态', '', () => {
        $('actions').close();
        showState(message.state);
    }));
    if (hasDialogue(message)) slot.append(option('朗读角色对白', '', () => {
        $('actions').close();
        toggleDialogue(message);
    }));
    if (library.capabilities.image && message.role === 'assistant') slot.append(option('生成剧情配图', '', () => createMedia('image', message)));
    if (library.capabilities.video && message.media.some(item => item.type === 'image')) {
        slot.append(option('用配图生成短视频', '', () => createMedia('video', message)));
    }
    const names={'从这里新建分支':'fork','查看当时的状态':'state','朗读角色对白':'sound','生成剧情配图':'photo','用配图生成短视频':'video'};
    for(const button of slot.children) {
        button.prepend(icon(names[button.textContent]));
        button.append(icon('next'));
    }
    if (message.role==='assistant') {
        const timing=recentTimings.find(item=>item.branch===branch.id && item.position===message.position);
        if (timing) slot.append(element('p',timing.label,'meter-note turn-timing'));
    }
    open($('actions'));
}

async function createMedia(kind, message) {
    if(kind==='image'){
        $('actions').close();
        const mode=$('messages').querySelector('[data-scene-position="'+message.position+'"] .scene-mode');
        mode?.scrollIntoView({block:'center'});
        mode?.focus();
        return;
    }
    if (opening) return;
    $('actions').close();
    sayStatus(kind === 'image' ? '正在生成配图…' : '正在生成视频…');
    await activate(() => request(kind + '/' + branch.id, { position: message.position }));
}

function updateControls() {
    const turn=currentTurn();
    $('send').hidden = Boolean(turn);
    $('stop').hidden = !turn;
    $('dictate').disabled = Boolean(turn);
    $('listen').disabled = Boolean(turn);
}

function restoreTurnDraft(owner,text) {
    const key='nightread:draft:'+owner;
    const visible=branch?.id===owner;
    let draft=visible?input.value:drafts.get(key);
    if (!visible && draft===undefined) { try { draft=sessionStorage.getItem(key); } catch {} }
    const restored=draft && draft!==text ? text+'\n'+draft : text;
    drafts.set(key,restored);
    try { sessionStorage.setItem(key,restored); } catch {}
    saveDraftCopy(owner,restored);
    if (visible) { input.value=restored; resizeInput(); }
}
function randomRequestId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function windowStillOpen(url) {
    if (url===recoveryWindow) return true;
    if (!url?.startsWith('blob:'+location.origin+'/')) return false;
    try { return (await fetch(url)).ok; } catch { return false; }
}
// Serialize the compare-and-claim step even on plain LAN HTTP, where Web Locks can be unavailable.
async function claimRecoveryRecords(apply) {
    recoveryDatabase ??= new Promise((resolve,reject)=>{
        const open=indexedDB.open('nightread-window-recovery',1);
        open.onupgradeneeded=()=>open.result.createObjectStore('claims');
        open.onsuccess=()=>resolve(open.result);
        open.onerror=()=>reject(open.error);
    });
    const db=await recoveryDatabase;
    await new Promise((resolve,reject)=>{
        const tx=db.transaction('claims','readwrite');
        tx.objectStore('claims').get('window').onsuccess=apply;
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error);
    });
}
async function rememberedTurns(next) {
    const key='nightread:turn:'+next.id;
    const draftPrefix='nightread:recovered:'+next.id+':';
    const draftPointer='nightread:draft-key:'+next.id;
    const records=new Map();
    try {
        const own=JSON.parse(sessionStorage.getItem(key));
        const preferred=sessionStorage.getItem(draftPointer);
        const candidates=[];
        for (const item of Object.keys(localStorage)) {
            const draft=item.startsWith(draftPrefix);
            if (!draft && item!==key && !item.startsWith(key+':')) continue;
            const raw=localStorage.getItem(item);
            const record=JSON.parse(raw);
            if (draft && record && typeof record.text==='string') {
                if (!draftCopies.has(next.id) && (item===preferred || (!preferred && !input.value))) candidates.push({item,raw,record,draft});
                continue;
            }
            if (!record || typeof record.text!=='string' || !record.requestId) continue;
            if (record.window || item===key || record.released || record.position<next.messages.length || own?.requestId===record.requestId) {
                candidates.push({item,raw,record,draft});
            }
        }
        const live=new Set();
        await Promise.all([...new Set(candidates.map(c=>c.record.window).filter(Boolean))].map(async url=>{
            if (url!==recoveryWindow && await windowStillOpen(url)) live.add(url);
        }));
        if (candidates.length) await claimRecoveryRecords(()=>{
            if (branch?.id!==next.id || currentTurn()) return;
            for (const {item,raw,record,draft} of candidates) {
                if (localStorage.getItem(item)!==raw || live.has(record.window)) continue;
                if (draft) {
                    if (draftCopies.has(next.id) || (input.value && item!==preferred)) continue;
                    draftCopies.set(next.id,item);
                    sessionStorage.setItem(draftPointer,item);
                    input.value=record.text;
                    rememberDraft(); resizeInput();
                } else {
                    const authored=item!==key || next.pendingTurn?.requestId!==record.requestId;
                    records.set(record.requestId,{...record,authored,window:recoveryWindow});
                    localStorage.setItem(item,JSON.stringify({...record,window:recoveryWindow}));
                }
            }
        });
        if (own && !records.has(own.requestId) && (!own.authored || !candidates.some(c=>c.record.requestId===own.requestId)))
            records.set(own.requestId,own);
    } catch { /* Storage is optional in private browsing. */ }
    return records.values();
}
function forgetTurn(owner,record) {
    const key='nightread:turn:'+owner;
    try {
        if (JSON.parse(sessionStorage.getItem(key))?.requestId===record.requestId) sessionStorage.removeItem(key);
        if (record.authored) localStorage.removeItem(key+':'+record.requestId);
        if (JSON.parse(localStorage.getItem(key))?.requestId===record.requestId) localStorage.removeItem(key);
    } catch { /* The server also tracks accepted turns. */ }
}
function transientTurnError(error) {
    return error instanceof TypeError || ['NetworkError','AbortError','TimeoutError'].includes(error.name)
        || [408,502,503,504].includes(error.status);
}
const waitForRetry=delay=>new Promise(resolve=>setTimeout(resolve,delay));
function rememberTurn(turn,released=false) {
    const {owner,requestId,text,position,stopping,authored}=turn;
    if (!authored && !stopping) return;
    const key='nightread:turn:'+owner;
    const value=JSON.stringify({requestId,text,position,stopping,authored,released,window:recoveryWindow});
    try {
        sessionStorage.setItem(key,value);
        if (authored) localStorage.setItem(key+':'+requestId,value);
    } catch { /* Private mode. */ }
}
async function stopTurn(turn) {
    if (!turn || turn.stopPending) return;
    turn.stopping=true;
    turn.stopPending=true;
    const stopKey='nightread:stop:'+turn.owner+':'+turn.requestId;
    try { localStorage.setItem(stopKey,'1'); } catch {}
    rememberTurn(turn);
    let delay=500;
    try {
        while (turns.get(turn.owner)===turn) {
            try {
                const controller=new AbortController();
                const timeout=setTimeout(()=>controller.abort(),8000);
                try { await api('turn-stop/'+turn.owner,{requestId:turn.requestId},controller.signal); }
                finally { clearTimeout(timeout); }
                try { localStorage.removeItem(stopKey); } catch {}
                return;
            } catch (error) {
                if (turns.get(turn.owner)!==turn) return;
                if (!transientTurnError(error)) {
                    turn.stopping=false;
                    try { localStorage.removeItem(stopKey); } catch {}
                    rememberTurn(turn);
                    if (currentTurn()===turn) sayStatus(error.message);
                    return;
                }
                if (currentTurn()===turn) sayStatus('停止请求暂未送达，正在重试…');
                await waitForRetry(delay);
                delay=Math.min(5000,delay*2);
            }
        }
    } finally { turn.stopPending=false; }
}
window.addEventListener('storage',({key,newValue})=>{
    if (newValue!=='1' || !key?.startsWith('nightread:stop:')) return;
    const [, ,owner,requestId]=key.split(':');
    const turn=turns.get(owner);
    if (turn?.requestId!==requestId) return;
    // The requesting window normally gets an acknowledgement first. Take over if it left.
    setTimeout(()=>{
        if (turns.get(owner)===turn && localStorage.getItem(key)==='1') void stopTurn(turn);
    },2500);
});
async function* turnEvents(turn,payload) {
    let delay=500;
    let gatewayFailures=0;
    const reconnectNotice='连接中断，正在接回本轮回复…';
    if (turn.stopping) await stopTurn(turn);
    for (;;) {
        try {
            const response=await api('turn/'+turn.owner,payload);
            if (currentTurn()===turn && ($('call').open ? $('call-status').textContent : notice)===reconnectNotice) sayStatus();
            gatewayFailures=0;
            let pending='';
            for await (const chunk of utf8Chunks(response.body)) {
                pending+=chunk;
                let index;
                while ((index=pending.indexOf('\n'))!==-1) {
                    const line=pending.slice(0,index);
                    pending=pending.slice(index+1);
                    if (!line) continue;
                    const event=JSON.parse(line);
                    yield event;
                    if (event.done || event.error) return;
                }
            }
        } catch (error) {
            if (!transientTurnError(error) || (error.status && ++gatewayFailures>4)) throw error;
        }
        if (currentTurn()===turn) sayStatus(reconnectNotice);
        await waitForRetry(delay);
        delay=Math.min(5000,delay*2);
    }
}
// 仅在本标签页保留近期耗时。续接中的请求缺少起点，不当作新发送计时。
let recentTimings=[];
try { const previous=JSON.parse(sessionStorage.getItem('nightread:turn-timings')); if(Array.isArray(previous))recentTimings=previous; } catch {}
function recordTurnTiming(branch,position,start,first,last,timing) {
    const sec=ms=>(ms/1000).toFixed(1)+' 秒';
    const parts=['整轮 '+sec(performance.now()-start)];
    if (first!==null) parts.push('发送到首字 '+sec(first-start),'首字到末次正文更新 '+sec(last-first));
    if (timing) parts.push('状态补全 '+sec(timing.stateRepairMs),'存档读写 '+sec(timing.storageMs));
    recentTimings=[{branch,position,label:parts.join(' · ')},...recentTimings.filter(item=>item.branch!==branch || item.position!==position)].slice(0,20);
    try { sessionStorage.setItem('nightread:turn-timings',JSON.stringify(recentTimings)); } catch {}
}

async function send(text,resume=null) {
    if (!text.trim() || !branch || currentTurn() || (opening && !resume)) return;
    if (text.length>4000) { sayStatus('草稿超过 4000 字，请分段发送。'); return; }
    const origin=branch;
    const sendStarted=performance.now();
    let firstShown=null, lastShown=null;
    const storyCard=selectedCard;
    const owner=origin.id;
    const callAtSend=$('call').open ? callSession : null;
    let resumeBrowserCall=false;
    const position=origin.messages.length;
    const visible=()=>branch?.id===owner;
    turnErrors.delete(owner);
    if (!resume && input.value === text) {
        input.value = '';
        rememberDraft();
        resizeInput();
    }
    sayStatus();
    const target = $('messages');
    const user = messageNode({ role: 'user', text }, true);
    const reply = messageNode({ role: 'assistant', text: '…' }, true);
    const requestId=resume?.requestId || randomRequestId();
    const turn={owner,requestId,user,reply,position,text,stopping:!!resume?.stopping,authored:!resume || !!resume.authored};
    if (resume) { try { turn.stopping ||= localStorage.getItem('nightread:stop:'+owner+':'+requestId)==='1'; } catch {} }
    turns.set(owner,turn);
    rememberTurn(turn);
    updateControls();
    target.append(user, reply);
    const prose = reply.querySelector('.prose');
    const waiting = element('span','','typing-indicator');
    waiting.setAttribute('role','status');
    const dots = element('span','','typing-dots');
    dots.setAttribute('aria-hidden','true');
    dots.append(element('i'),element('i'),element('i'));
    const phrases = ['话到了唇边…','心跳漏了一拍…','贴近些，听我说…'];
    waiting.append(dots,element('span',phrases[Math.floor(branch.messages.length/2)%phrases.length],'typing-copy'));
    prose.replaceChildren(waiting);
    jump();
    let otherTurn;
    try {
        let complete;
        for await (const event of turnEvents(turn,{requestId,text,position,resultMode:'append',speakerSegments:true})) {
            if (event.error) throw new Error(event.error);
            if (visible() && event.status && !/正在(?:续写|生成|思考)/.test(event.status)) sayStatus(event.status);
            if (event.segments?.length || (typeof event.text === 'string' && event.text.length)) {
                const follow = nearBottom();
                renderProse(prose,event,storyCard);
                if (visible() && prose.textContent.trim() && prose.textContent.trim()!=='…') {
                    lastShown=performance.now();
                    firstShown??=lastShown;
                }
                if (visible() && follow) jump();
            }
            if (event.done) {
                complete = event;
                break;
            }
        }
        if (!complete) throw new Error('连接中断，请重试。');
        try { localStorage.removeItem('nightread:stop:'+owner+':'+requestId); } catch {}
        inboxTime=0;
        savedLengths.set(owner,complete.fromPosition===undefined?complete.done.messages.length:complete.fromPosition+complete.done.messages.length);
        if(!visible())return;
        const follow = nearBottom();
        // 翻译或重写后的定稿有时只随完成帧到达，首字和末次更新以实际呈现的正文为准。
        const streamedText=prose.textContent;
        if (complete.fromPosition === position && complete.done.messages.length === 2) {
            const [sent, received] = complete.done.messages;
            branch = {...complete.done, messages:branch.messages.slice(0,position).concat(sent, received)};
            user.replaceWith(messageNode(sent));
            reply.replaceWith(messageNode(received));
            renderHeader();
            if (follow) revealLatestProse();
        } else {
            const latest=complete.fromPosition===undefined?complete.done:await request('branch/'+owner);
            if(!visible())return;
            branch=latest;
            renderBranch(follow);
        }
        if (!resume) {
            const finalText=$('messages').lastElementChild?.querySelector('.prose')?.textContent;
            if (finalText && (firstShown===null || finalText!==streamedText)) {
                lastShown=performance.now();
                firstShown??=lastShown;
            }
            recordTurnTiming(owner,position+1,sendStarted,firstShown,lastShown,complete.timing);
        }
        inboxTime = 0;
        sayStatus();
        if ($('call').open && callSession===callAtSend) {
            const last = branch.messages.at(-1);
            if (nativePhone && !library.capabilities.speech) {
                location.href='nightread-call://reply?text='+encodeURIComponent(last.dialogue || '');
            } else {
                const played=!hasDialogue(last) || await readDialogue(last);
                if ($('call').open && callSession===callAtSend && visible()) {
                    if (played && nativePhone) location.href='nightread-call://reply?text=';
                    else if (played) resumeBrowserCall=true;
                    else if(nativePhone) $('listen').hidden=false;
                }
            }
        }
    } catch (error) {
        user.remove();
        reply.remove();
        let saved = false;
        let conflict=false;
        try {
            const latest = await request('branch/' + owner);
            saved=latest.messages[position]?.requestId===requestId;
            otherTurn=latest.pendingTurn?.requestId!==requestId ? latest.pendingTurn : null;
            conflict=error.status===409 && !saved && (latest.messages.length>position || !!otherTurn);
            if (latest.messages.length > position) {
                savedLengths.set(owner,latest.messages.length);
                if(visible()){branch=latest;renderBranch()}
            }
        } catch { /* Keep the draft and branch visible if reconnection fails. */ }
        const reason=conflict?'另一窗口已更新这段对话。你的消息已放回草稿。':error.message;
        if (!saved && turn.authored) {
            restoreTurnDraft(owner,text);
            if (!visible()) turnErrors.set(owner,reason);
        }
        if (!visible()) return;
        sayStatus(saved?'':reason);
        if ($('call').open && nativePhone) $('call').close();
    } finally {
        forgetTurn(owner,turn);
        turns.delete(owner);
        updateControls();
        if (otherTurn && visible() && otherTurn.position===branch.messages.length) {
            void send(otherTurn.text,otherTurn);
            sayStatus('正在接收另一窗口的回复。你的消息已放回草稿。');
        }
        if(resumeBrowserCall && $('call').open && callSession===callAtSend && visible()) startListening(true);
    }
}

function resizeInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight + 2, window.innerHeight * 0.2) + 'px';
}

function hasDialogue(message) {
    if(message?.role!=='assistant') return false;
    if(message.segments?.some(s=>s.type!=='unmarked'))
        return message.segments.some(s=>s.type==='dialogue' && s.text?.trim());
    return Boolean(message.dialogue?.trim() || /【\s*对白\s*[：:][^】]+\s*】/.test(message.text || ''));
}
function dialogueControls(message) {
    const controls=element('div','','dialogue-controls');
    const play=element('button','','dialogue-play');
    play.type='button';
    play.dataset.position=message.position;
    play.onclick=()=>toggleDialogue(message);
    controls.append(play);
    updatePlayButton(play);
    if(library.speechPlaylist) {
        const settings=actionButton('音色','state','dialogue-settings');
        settings.setAttribute('aria-label','设置本条配音');
        settings.onclick=()=>void showVoiceSettings(branch.id,message);
        controls.append(settings);
    }
    return controls;
}
const playLabels={
    idle:['听对白','播放角色对白'], loading:['准备中','取消准备对白'],
    playing:['停止','停止播放'], finished:['重听','重新播放角色对白'], error:['重试','重试播放角色对白'],
};
function updatePlayButton(button) {
    const position=Number(button.dataset.position);
    const active=speech?.branch===branch?.id && speech?.position===position;
    const state=active?speech:dialogueHistory.get(position);
    const phase=state?.phase || 'idle';
    const [caption,action]=playLabels[phase];
    const mark=element('span','','dialogue-mark');
    mark.setAttribute('aria-hidden','true');
    if(phase==='playing') mark.append(...Array.from({length:4},()=>element('i')));
    else if(phase!=='loading') mark.append(icon(phase==='idle'?'play':'replay'));
    let detail='';
    if(active && state.count>1) detail=(state.part+1)+'/'+state.count;
    else if(state?.duration>0 && phase==='finished') {
        const seconds=Math.max(1,Math.round(state.duration));
        detail=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    }
    button.dataset.state=phase;
    button.setAttribute('aria-label',action);
    button.setAttribute('aria-pressed',String(active));
    button.title=action;
    button.replaceChildren(mark,element('span',caption,'dialogue-caption'),element('small',detail,'dialogue-detail'));
}
function refreshPlayButton(position) {
    const button=$('messages').querySelector('.dialogue-play[data-position="'+position+'"]');
    if(button) updatePlayButton(button);
}
function speechPhase(current,phase) {
    if(speech!==current) return;
    current.phase=phase;
    refreshPlayButton(current.position);
    if($('call').open) sayStatus(phase==='loading'?'正在准备角色对白…':'正在播放角色对白');
}
function stopSpeech() {
    if(!speech) return;
    const current=speech;
    speech=null;
    current.abort.abort();
    current.stop?.();
    refreshPlayButton(current.position);
}
function unlockAudio() {
    const Context=window.AudioContext || window.webkitAudioContext;
    if(!Context) throw new Error('当前浏览器无法播放配音。');
    audioContext ??= new Context();
    return audioContext.resume();
}
function toggleDialogue(message) {
    if(speech?.branch===branch.id && speech.position===message.position) {
        stopSpeech();
    } else void readDialogue(message);
}
async function readDialogue(message) {
    stopSpeech();
    const current={branch:branch.id,position:message.position,abort:new AbortController(),part:0,count:0,duration:0};
    speech=current;
    speechPhase(current,'loading');
    const signal=current.abort.signal;
    try {
        if(library.capabilities.speech) {
            await unlockAudio();
            signal.throwIfAborted();
            const endpoint='speech/'+current.branch;
            const position=current.position;
            const playlist=library.speechPlaylist;
            const plan=playlist ? await (await api(endpoint,{position,playlist:true},signal)).json() : {parts:1};
            current.count=plan.parts;
            for(let part=0;part<current.count;part++) {
                current.part=part;
                speechPhase(current,'loading');
                const response=await api(endpoint,playlist?{position,part,selection:plan.selection}:{position},signal);
                const buffer=await audioContext.decodeAudioData(await response.arrayBuffer());
                signal.throwIfAborted();
                const source=audioContext.createBufferSource();
                source.buffer=buffer;
                source.connect(audioContext.destination);
                await new Promise(resolve=>{
                    source.onended=resolve;
                    current.stop=()=>{source.stop();resolve();};
                    source.start();
                    speechPhase(current,'playing');
                });
                source.disconnect();
                current.stop=null;
                signal.throwIfAborted();
                current.duration+=buffer.duration;
            }
        } else if (window.speechSynthesis && message.dialogue) {
            await new Promise((resolve,reject)=>{
                const voice=new SpeechSynthesisUtterance(message.dialogue);
                voice.lang='zh-CN';
                voice.onstart=()=>speechPhase(current,'playing');
                voice.onend=resolve;
                voice.onerror=()=>reject(new Error('无法播放设备语音。'));
                current.stop=()=>{window.speechSynthesis.cancel();resolve();};
                window.speechSynthesis.speak(voice);
            });
        } else throw new Error('当前没有可用的中文语音。');
        if(speech===current) {
            dialogueHistory.set(current.position,{phase:'finished',duration:current.duration});
            if($('call').open) sayStatus();
        }
        return !signal.aborted;
    } catch(error) {
        if(!signal.aborted && speech===current) {
            dialogueHistory.set(current.position,{phase:'error'});
            const reason=error.message || '无法播放语音。';
            if($('call').open) sayStatus(reason);
            else feedback(reason);
        }
        return false;
    } finally {
        if(speech===current) { speech=null; refreshPlayButton(current.position); }
    }
}

function startListening(call = false) {
    if (currentTurn()) return;
    if (recognition) {
        recognition.stop();
        return;
    }
    if (library?.capabilities.transcription && window.MediaRecorder && navigator.mediaDevices?.getUserMedia) {
        void recordVoice(call);
        return;
    }
    if (!recognitionClass || !window.isSecureContext) {
        sayStatus('语音输入需要 HTTPS 和支持语音识别的手机浏览器。');
        return;
    }
    const recognizer = new recognitionClass();
    recognition = recognizer;
    recognizer.lang = 'zh-CN';
    recognizer.continuous = true;
    recognizer.interimResults = false;
    let spoken = '';
    let submitTimer;
    let failed = false;
    recognizer.onresult = event => {
        spoken += Array.from(event.results).slice(event.resultIndex).filter(result => result.isFinal)
            .map(result => result[0].transcript).join('');
        clearTimeout(submitTimer);
        submitTimer = setTimeout(() => recognizer.stop(), 650);
    };
    recognizer.onerror = () => {
        failed = true;
        sayStatus('语音识别失败，请检查麦克风权限或试用文字输入。');
    };
    recognizer.onend = () => {
        clearTimeout(submitTimer);
        if (recognition !== recognizer) return;
        recognition = null;
        $('listen').textContent = '开始说话';
        if (!failed) sayStatus();
        applySpeech(spoken, call);
    };
    try {
        if (call) stopSpeech();
        recognizer.start();
        $('listen').textContent = call ? '说完了' : '结束并发送';
        sayStatus('正在听你说话…');
    } catch {
        recognition = null;
        sayStatus('暂时无法打开语音识别。');
    }
}

function applySpeech(spoken, call) {
    if (!spoken.trim()) return;
    if (call && $('call').open) void send(spoken);
    else if (!call) {
        input.setRangeText(spoken, input.selectionStart, input.selectionEnd, 'end');
        resizeInput();
    }
}

async function recordVoice(call) {
    const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(value => MediaRecorder.isTypeSupported(value));
    if (!type) {
        sayStatus('浏览器不支持可识别的录音格式。');
        return;
    }
    let stream;
    let recorder;
    let released = false;
    let cancelled = false;
    let timer;
    const finish = () => {
        released = true;
        if (recorder?.state === 'recording') recorder.stop();
    };
    const control = {
        stop: finish,
        abort: () => {
            cancelled = true;
            finish();
        },
    };
    recognition = control;
    try {
        if (call) stopSpeech();
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (released) {
            stream.getTracks().forEach(track => track.stop());
            if (recognition === control) recognition = null;
            return;
        }
        const chunks = [];
        recorder = new MediaRecorder(stream, { mimeType: type });
        recorder.ondataavailable = event => chunks.push(event.data);
        recorder.onstop = async () => {
            clearTimeout(timer);
            stream.getTracks().forEach(track => track.stop());
            if (recognition === control) recognition = null;
            $('listen').textContent = '开始说话';
            if (cancelled) return;
            sayStatus('正在转写…');
            try {
                const response = await fetch('api/transcription', { method: 'POST', body: new Blob(chunks, { type }) });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || '语音转写失败。');
                sayStatus();
                applySpeech(result.text, call);
            } catch (error) {
                sayStatus(error.message);
            }
        };
        recorder.start();
        timer = setTimeout(finish, 60000);
        $('listen').textContent = '结束并发送';
        sayStatus('正在录音…');
    } catch {
        stream?.getTracks().forEach(track => track.stop());
        if (recognition === control) recognition = null;
        if (!cancelled) sayStatus('无法录音，请检查麦克风权限。');
    }
}

$('library').onclick = () => returnTo(readingReturn);
function displayRoutes(rows) {
    const list = $('route-list');
    list.replaceChildren();
    for (const row of rows) {
        const line = element('div','','route-row');
        const label = row.customTitle ? row.title : savedTitle(row.title);
        const current = row.id === branch.id;
        const select = option(label,[current && '正在阅读',row.parent ? '分支' : '起点',dateLabel(new Date(row.created))].filter(Boolean).join(' · '),()=>{
            if (current) $('story-routes').close();
            else void activate(()=>request('branch/'+row.id),$('story-routes'));
        });
        select.classList.add('route-select');
        if (current) select.setAttribute('aria-current','true');
        const rename = element('button','改名','route-rename');
        rename.setAttribute('aria-label','重命名'+label);
        rename.onclick = () => {
            const field = $('route-name');
            field.value = label;
            $('route-form').dataset.id = row.id;
            $('route-error').textContent = '';
            open($('rename-route')); field.focus(); field.select();
        };
        line.append(select,rename); list.append(line);
    }
}
let routeVersion = 0;
$('story-history-link').onclick = async () => {
    if (!branch) return;
    const card = branch.card;
    const version = ++routeVersion;
    $('routes-title').textContent = selectedCard.title || selectedCard.name;
    displayRoutes(library.branches.filter(row=>row.card===card));
    open($('story-routes'));
    try {
        const rows = await request('branches?card='+encodeURIComponent(card));
        if (version!==routeVersion || card!==branch.card || !$('story-routes').open) return;
        library.branches = library.branches.filter(row=>row.card!==card).concat(rows);
        displayRoutes(rows);
    } catch (error) { feedback(error.message); }
};
$('rename-cancel').onclick = ()=>$('rename-route').close();
$('route-form').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const field = $('route-name');
    if (!field.value.trim()) { $('route-error').textContent='请输入名称。'; field.focus(); return; }
    const save = form.querySelector('[type=submit]');
    save.disabled = true;
    try {
        const result = await (await api('branch/'+form.dataset.id,{title:field.value.trim()},undefined,'PATCH')).json();
        ++routeVersion;
        if (branch.id===result.id) { Object.assign(branch,result); renderHeader(); }
        Object.assign(library.branches.find(row=>row.id===result.id) || {},result);
        inboxTime = 0;
        displayRoutes(library.branches.filter(row=>row.card===branch.card));
        $('rename-route').close();
    } catch (error) { $('route-error').textContent=error.message; }
    finally { save.disabled=false; }
};
$('begin').onclick = () => selectedCard ? newBranch(selectedCard) : void showShelf();
$('touch-art-open').onclick=()=>{if(selectedCard?.touchReveal) showTouchArt(selectedCard);};
$('inspect').onclick = () => showState(latestState());
$('phone').onclick = () => {
    callSession++;
    stopSpeech();
    if(library?.capabilities.speech) void unlockAudio().catch(()=>{});
    $('call-name').textContent = selectedCard?.name || '角色';
    $('call-face').replaceChildren(avatar(selectedCard,selectedCard?.name));
    open($('call'));
    $('listen').hidden = nativePhone;
    if (nativePhone) {
        sayStatus('通话中，说完后对方会回答。');
        location.href = 'nightread-call://start';
    } else startListening(true);
};
$('call').onclose = () => {
    callSession++;
    if (nativePhone) location.href = 'nightread-call://end';
    const previous = recognition;
    recognition = null;
    previous?.abort();
    stopSpeech();
    $('listen').textContent = '开始说话';
};
$('listen').onclick = () => {
    if (nativePhone) {
        $('listen').hidden=true;
        location.href='nightread-call://reply?text=';
    } else startListening(true);
};
$('stop').onclick = () => void stopTurn(currentTurn());
$('music').onclick = () => {
    musicEnabled = !musicEnabled;
    $('music').setAttribute('aria-pressed', String(musicEnabled));
    $('music').textContent = musicEnabled ? '关闭背景音' : '背景音';
    if (!musicEnabled) playMusic('');
    drawPortrait();
};

let holdMic;
let held = false;
$('dictate').onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    $('dictate').setPointerCapture(event.pointerId);
    held = false;
    holdMic = setTimeout(() => {
        held = true;
        startListening();
    }, 350);
};
function releaseMic() {
    clearTimeout(holdMic);
    if (held) recognition?.stop();
}
$('dictate').onpointerup = releaseMic;
$('dictate').onpointercancel = releaseMic;
$('dictate').onclick = () => {
    if (!held) startListening();
    held = false;
};
input.addEventListener('input', resizeInput);
input.addEventListener('input',rememberDraft);
composer.addEventListener('submit', event => {
    event.preventDefault();
    void send(input.value);
});

const initialRoute=new URLSearchParams(location.search);
detailId=initialRoute.get('story');
const savedPage = history.state;
if (savedPage?.nightread && savedPage.page === 'reading' && savedPage.branch) {
    try {
        const [catalog,saved] = await Promise.all([request('library'),request('branch/'+savedPage.branch)]);
        library = catalog; catalogTime = Date.now();
        readingReturn = savedPage.returnPage || 'chat';
        detailId = saved.card;
        await loadBranch(saved); markPage('reading');
    } catch (error) {
        if (transientTurnError(error)) {
            $('shelf').querySelector('h2').textContent='这段对话暂时无法打开';
            $('shelf-content').replaceChildren(option('重新打开这段对话','',()=>location.reload()),option('返回聊天库','',()=>showShelf('chat')));
            document.body.dataset.view='chat';
            document.querySelector('.shell').inert=true;
            if (!$('shelf').open) $('shelf').show();
        } else {
            history.replaceState(null,'',location.href);
            await showShelf('chat');
        }
    }
} else {
    await showShelf(detailId ? 'detail' : ['history','books','voices'].includes(initialRoute.get('page')) ? initialRoute.get('page') : 'chat');
}
if (window.isSecureContext && navigator.serviceWorker) void navigator.serviceWorker.register('sw.js').catch(() => {});
