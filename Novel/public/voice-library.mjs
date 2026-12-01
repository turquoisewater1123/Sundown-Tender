import { sampleFile,sampleFrames } from './mandarin-index.mjs';
import { scenes,voices,voiceProviders } from './voice-scenes.mjs';
import { prepareSamples,localSample } from './voice-samples.mjs';

function node(tag,text,cls) {
    const el=document.createElement(tag);
    if(text) el.textContent=text;
    if(cls) el.className=cls;
    return el;
}
function button(text,cls,run) {
    const el=node('button',text,cls);
    el.type='button'; el.onclick=run;
    return el;
}
function dropdown(label,entries,value,change) {
    const field=node('label',null,'voice-select');
    const select=node('select');
    for(const [id,name] of entries) select.add(new Option(name,id));
    select.value=value;
    select.onchange=()=>change(select.value);
    field.append(node('span',label),select);
    return field;
}

export function createVoiceLibrary({api,feedback,stopSpeech,unlockAudio,getContext,onChoiceSaved}) {
    const dialog=document.getElementById('voices');
    let content,status;
    let revision=0,session=null,preview=null;
    function stopPreview() {
        if(!preview) return;
        const current=preview;
        preview=null;
        if(current.source) {
            current.source.onended=null;
            current.source.stop();
            current.source.disconnect();
        }
        current.button.textContent='试听';
        current.button.setAttribute('aria-pressed','false');
        status.textContent='';
    }
    dialog.addEventListener('close',()=>{
        if(dialog.open || !session?.message) return;
        revision++;session=null;stopPreview();
    });
    window.addEventListener('pagehide',stopPreview);

    async function listen(s,voice,trigger) {
        const toggleOff=preview?.button===trigger;
        stopPreview();
        if(toggleOff) return;
        const current={button:trigger};
        preview=current;
        trigger.textContent='停止';
        trigger.setAttribute('aria-pressed','true');
        status.textContent='正在准备试听…';
        try {
            await unlockAudio();
            if(preview!==current) return;
            const context=getContext();
            const audio=localSample(context,s.scene,voice.id);
            const source=context.createBufferSource();
            current.source=source;
            source.buffer=audio;
            source.connect(context.destination);
            source.onended=()=>{
                if(preview!==current) return;
                source.disconnect();preview=null;
                trigger.textContent='试听';trigger.setAttribute('aria-pressed','false');status.textContent='';
            };
            source.start();
            status.textContent='正在试听'+voice.name;
        } catch(error) {
            if(preview===current){stopPreview();status.textContent=error.message || '试听暂时不可用。';}
        }
    }
    async function save(s,reset=false) {
        if(s.saving) return;
        stopPreview();
        s.saving=true;
        render(s);
        try {
            const choice=reset?null:s.choice;
            const payload={choice,position:s.message.position};
            const reply=await (await api('voice-choice/'+s.branch,payload,undefined,'PATCH')).json();
            s.message.voiceChoice=reply.choice;
            onChoiceSaved(s.branch,s.message.position);
            if(session!==s) return;
            dialog.close();
            feedback(reset?'已恢复这条回复的原配音':'已保存这条回复的配音');
        } catch(error) {
            if(session===s){s.saving=false;render(s);status.textContent=error.message;}
        }
    }
    function sceneTabs(s) {
        const tabs=node('div',null,'voice-scenes');
        tabs.setAttribute('aria-label','试听场景');
        for(const item of s.catalog.scenes) {
            const tab=button(item.name,'',()=>{s.scene=item.id;render(s);});
            tab.setAttribute('aria-pressed',String(item.id===s.scene));
            tabs.append(tab);
        }
        return tabs;
    }
    function voiceRow(s,provider,v,selected,choose) {
        const row=node('div',null,'voice-row');
        const label=choose?button('','voice-pick',()=>choose(v.id)):node('div',null,'voice-pick');
        if(choose) {
            label.setAttribute('aria-pressed',String(selected===v.id));
            label.setAttribute('aria-label','选择'+v.name);
            label.append(node('i',null,'voice-mark'));
        }
        label.append(node('strong',v.name),node('small',v.gender));
        const sample=button('试听','voice-listen',()=>void listen(s,v,sample));
        sample.setAttribute('aria-label','试听'+v.name);
        sample.setAttribute('aria-pressed','false');
        sample.disabled=!s.samplesReady;
        row.append(label);
        if(provider.sampleBank===sampleFile && sampleFrames[s.scene]?.[v.id]) row.append(sample);
        return row;
    }
    function render(s) {
        stopPreview();
        if(s.samplesReady || !s.loadingSamples) status.textContent='';
        const catalog=s.catalog;
        if(!catalog.providers.length){content.replaceChildren(node('p','当前没有可选配音服务。'));return;}
        const scene=catalog.scenes.find(item=>item.id===s.scene);
        const tabs=sceneTabs(s);
        const quote=node('blockquote',scene.line,'voice-quote');
        if(!s.message) {
            content.replaceChildren(tabs,quote);
            for(const provider of catalog.providers) {
                const group=node('section',null,'voice-group');
                group.setAttribute('aria-label',provider.name);
                group.append(node('h3',provider.name),node('p',provider.note,'voice-provider-note'));
                const recommended=provider.voices.filter(v=>scene.suggested.includes(v.id));
                const samples=s.all || !recommended.length?provider.voices:recommended;
                for(const voice of samples) group.append(voiceRow(s,provider,voice));
                content.append(group);
            }
            content.append(button(s.all?'只看场景推荐':'全部音色','voice-reset',()=>{s.all=!s.all;render(s);}));
            return;
        }
        const provider=catalog.providers.find(p=>p.id===s.choice.provider);
        const controls=node('div',null,'voice-controls');
        if(s.speakers.length>1) controls.append(dropdown('应用给',[['','本条全部对白'],...s.speakers.map(n=>[n,n])],s.target,name=>{
            s.target=name;render(s);
        }));
        const selected=s.target ? s.choice.overrides.find(([name])=>name===s.target)?.[1] || 'auto' : s.choice.voice;
        const choose=id=>{
            if(s.target) {
                s.choice.overrides=s.choice.overrides.filter(([name])=>name!==s.target);
                if(id!=='auto') s.choice.overrides.push([s.target,id]);
            } else {
                s.choice.voice=id;
                s.choice.overrides=[];
            }
            render(s);
        };
        const list=node('div',null,'voice-list');
        for(const voice of provider.voices) list.append(voiceRow(s,provider,voice,selected,choose));
        const options=node('div',null,'voice-options');
        const auto=button(s.target?'跟随本条设置':'按角色自动分配','',()=>choose('auto'));
        auto.setAttribute('aria-pressed',String(selected==='auto'));
        options.append(auto);
        const actions=node('div',null,'voice-save');
        const apply=button(s.saving?'保存中…':'用于这条回复','voice-apply',()=>void save(s));
        apply.disabled=s.saving || !provider.ready;
        actions.append(apply);
        if(s.original) actions.append(button('恢复本条原配音','voice-reset',()=>void save(s,true)));
        const providerNote=node('p',provider.name+' · '+(provider.ready?provider.note:'配音服务待启用'),'voice-provider-note');
        content.replaceChildren(...(controls.childElementCount?[controls]:[]),providerNote,tabs,quote,options,list,actions);
        content.inert=s.saving;
    }
    function loadSamples(s) {
        if(!s.catalog.providers.some(provider=>provider.sampleBank===sampleFile)) return;
        s.loadingSamples=true;
        status.textContent='正在载入本地样音…';
        prepareSamples().then(()=>{
            if(session!==s) return;
            s.loadingSamples=false;s.samplesReady=true;
            for(const el of content.querySelectorAll('.voice-listen')) el.disabled=false;
            status.textContent='';
        }).catch(()=>{
            if(session!==s) return;
            status.replaceChildren(node('span','本地样音未就绪。'),button('重新载入','voice-reset',()=>loadSamples(s)));
        });
    }
    function leavePage() {
        if(!session || session.message) return;
        stopPreview();revision++;session=null;
    }
    function showPage(menu) {
        stopSpeech();stopPreview();revision++;
        content=node('section',null,'voice-page');
        status=node('p',null,'voice-page-status');
        status.setAttribute('role','status');
        menu.replaceChildren(content,status);
        const providers=voiceProviders.map(p=>({...p,sampleBank:sampleFile,voices:voices.filter(v=>v.provider===p.id)}));
        session={catalog:{scenes,providers},scene:scenes[0].id,all:false};
        render(session);
        loadSamples(session);
    }
    async function show(branch,message) {
        stopSpeech();stopPreview();
        const version=++revision;
        content=document.getElementById('voice-content');
        status=document.getElementById('voice-status');
        session=null;content.inert=false;
        content.replaceChildren();status.textContent='正在载入音色…';
        if(!dialog.open) dialog.showModal();
        try {
            const catalog=await (await api('voices')).json();
            if(version!==revision || !dialog.open) return;
            const original=catalog.providers.some(p=>p.id===message?.voiceChoice?.provider) ? message.voiceChoice : null;
            const saved=original || catalog.defaultChoice;
            const provider=catalog.providers.find(p=>p.id===saved?.provider) || catalog.providers.find(p=>p.ready) || catalog.providers[0];
            const choice={provider:provider?.id,voice:saved?.voice || 'auto',overrides:(saved?.overrides || []).map(pair=>[...pair])};
            const speakers=[...new Set((message?.segments || []).filter(s=>s.type==='dialogue' && s.speaker).map(s=>s.speaker))];
            session={branch,message,catalog,speakers,original,choice,target:'',scene:catalog.scenes[0].id,all:false,saving:false};
            render(session);
            loadSamples(session);
        } catch(error) {
            if(version===revision){status.textContent=error.message;content.replaceChildren(button('重试','',()=>void show(branch,message)));}
        }
    }
    return {show,showPage,leavePage};
}
