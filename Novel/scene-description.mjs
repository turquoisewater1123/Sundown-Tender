export function freshSceneState(row, previous) {
    if(!row || ['carried','unchanged'].includes(row.stateStatus))return {};
    if(!previous?.state)return row.state||{};
    function changed(value,old){
        if(JSON.stringify(value)===JSON.stringify(old))return undefined;
        if(!value || typeof value!=='object' || Array.isArray(value) || Object.hasOwn(value,'value'))return value;
        return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,changed(v,old?.[key])]).filter(([,v])=>v!==undefined));
    }
    return changed(row.state||{},previous.state)||{};
}

export function witnessHistory(rows){
    const observations=[];
    for(const row of rows){
        for(const sentence of (row.text||'').split(/[。！？\n]+/u)){
            if(/窗外|门外|旁观|围观|在看我们|围观者|众人散|旁人离开/u.test(sentence)){
                observations.push((row.role==='user'?'玩家':'角色')+'：'+clip(sentence.trim(),120));
            }
        }
    }
    const counted=observations.findLast(line=>/[一二两三四五六七八九十\d]+(?:个|名|位)?人/u.test(line));
    return observations.filter((line,i)=>i>=observations.length-3 || line===counted).slice(-5).join('\n');
}

export function continuityState(state, fresh){
    const result={};
    for(const [key,value] of Object.entries(state)){
        if(/姿势|体位|动作|表情|衣着|服装|朝向|视线/u.test(key) && !Object.hasOwn(fresh,key))continue;
        result[key]=value && typeof value==='object' && !Array.isArray(value)
            ? continuityState(value,fresh[key]||{}) : value;
    }
    return result;
}

export function sceneContext(messages, position) {
    const previous = messages.slice(0, position);
    const lastReply = previous.findLastIndex(row => row.role === 'assistant');
    const playerInput = previous.slice(lastReply + 1).filter(row => row.role === 'user')
        .map(row => row.text).join('\n');
    return {
        position,
        playerInput: clip(playerInput, 1000),
        continuity: previous.slice(0,lastReply+1).slice(-6).map(row => ({
            发言者: row.role === 'assistant' ? '角色' : '玩家', 内容:clip(row.text,650),
        })),
        witnesses:witnessHistory(messages.slice(0,position+1)),
        state: clip(JSON.stringify(freshSceneState(messages[position],previous[lastReply])),1600),
    };
}

const appearance = '沿用原卡人物的年龄、五官和发型，身形比例自然。';

export function picturedAges(info, cast) {
    const allAdults=/(?:^|[。！？；\n])\s*(?:所有|全部)(?:出场者|出场人物|出场角色|角色|人物)(?:均|皆|都)(?:为成年人|是成年人|已成年)(?=[。！；\n]|$)/u.test(info.system_prompt || '');
    return cast.map(name => {
        const profile = info.visual_cast?.[name] || '';
        const primary = name === info.name;
        const rawAge=primary ? String(info.age ?? '').trim() : '';
        const ages=Array.from(String(profile).matchAll(/(\d{1,3})\s*岁/gu),match=>Number(match[1]));
        const stated=/^(\d{1,3})(?:\s*岁)?$/u.exec(rawAge);
        if(stated)ages.push(Number(stated[1]));
        if (ages.some(age => age < 18) || new Set(ages).size > 1 || /未成年/u.test(rawAge+' '+profile))
            throw new Error(name + '的成年设定未确认，请核对角色资料。');
        if (ages.length) return name + '，' + ages[0] + '岁，已成年';
        const player = /^(玩家|你|观察者|viewer)$/iu.test(name);
        if (allAdults || /已成年|成年[男女]/u.test(profile) ||
            (player && /角色与玩家均已成年|玩家已成年/u.test(info.system_prompt || '')))
            return name + '，已成年';
        return name + '，年龄未注明';
    }).join('；');
}

export function sceneImagePrompt(description) {
    return [description, appearance].join(' ');
}

export function readShot(output) {
    const match = output.trim().match(/^入镜人物[：:]([^\n]*)\n+([\s\S]+)$/u);
    if (!match) throw new Error('分镜缺少入镜人物清单，请重试。');
    const names = match[1].trim();
    const entries = names === '无' ? [] : names.split(/[、，,]/u).map(s => s.trim()).filter(Boolean);
    const views=new Map();
    const cast=entries.map(entry=>{
        const tag=/^(.+?)〔(正面|侧面|背面|回头)〕$/u.exec(entry);
        if(!tag)return entry;
        views.set(tag[1].trim(),tag[2]);
        return tag[1].trim();
    });
    if (!names || new Set(cast).size !== cast.length) throw new Error('分镜人物清单无效，请重试。');
    return { cast, views, description: match[2].trim() };
}

export function chooseReference(images,view){
    return images?.get(view) || (view==='回头' && images?.get('背面')) || images?.get('默认') || images?.get('正面');
}

export function descriptionMessages(info, text, context = {}, english = false) {
    return [
        { role: 'system', content: `你是成人互动小说的分镜师。以「当前镜头」中的本轮角色回复为依据，选取本轮最后一个明确、可见且具有表现力的瞬间。输出一段可直接用于生图的${english?'英文':'简体中文'}画面描述。
通读本轮动作的先后顺序，定格一个时间点。玩家输入用于理解回应；前文用于延续已经确立的人物、场地、道具和衣着。本轮有变化时采用变化后的状态。状态字段仅补充正文相容的可见事实，忽略占位值。区分已经发生的事与请求、回忆、假设。
首句确定观察者位置、取景方向和主要人物相对镜头的朝向。优先采用正文明确的观察视点；面向玩家叙述时默认从玩家眼睛看出去，玩家只在正文明确可见的范围内入画。将人物之间的方向换算成相对镜头的正面、背面或侧面。动作已落实且臀部正朝观察者时锁定正后方背面取景。分别追踪骨盆、躯干、头部和视线的朝向；只有转头时保持身体原朝向。之后的表情、细节与参考图均服从这个机位。
区分在场、入镜与画外的人。按实际入镜人数构图，用姓名或稳定特征标明各人的位置、动作和动作对象，保留必要的前后景、遮挡和支撑关系；独处、旁观和多人互动均按本轮事实呈现。
取近景时只写取景边界之内的可见动作，旁观者在画外就不补其身体或接触。原文里的打算、邀请、比喻都不画成已发生的动作。英文分镜用直白的视线方向描述眼神，例如 looks directly at the viewer，避免使用含有身体动作歧义的比喻。
逐人延续衣物最近确定的穿戴状态，按定格时点更新覆盖范围和位置。
${appearance}描绘成年女性外阴时统一为无毛。正文写到口腔、阴道或肛门的内部或接触时，选择能清楚交代可见结构、接触部位以及体液、阴茎或其他物体所在位置的视角。借动作方向、受力和当下的身体反应呈现动势；残留物沿用当前状态。
从本轮选择最能显出人物情绪变化的一两个可见细节，让表情、姿态与互动对象处在同一瞬间。声音或内心感受只通过正文已有的可见线索传达，保留人物反应的强弱和克制。
成年人的亲密动作和可见性器官按原文直接命名。分别核对体液的种类、归属、所在部位及当前可见状态。分别判断动作是否正在发生、痕迹是否仍然可见；两者同时有依据时一并呈现。只在原文交代时描述来源、移动方向或状态变化。
阴道性交正在发生时，若本轮着重描写内壁接触或腔内精液，而正常机位会遮住该细节，可在原机位用动漫局部透视画法：仅将遮挡处作小范围剖视，把进入体内的那段阴茎画成带清晰轮廓的半透明叠影，表现阴道内壁的贴合位置。人物其余部分保持实色与原姿势。精液只在正文已明确交代时按当下位置呈现；仅有润滑液时保留其原貌。普通外部镜头沿用自然遮挡。
把最能传达当下欲望或情绪的可见细节放在画面中心，用准确的动词和空间关系形成张力。输出前核对人物、衣着、姿势、表情和体液是否属于同一瞬间。仅输出画面描述，省略标题、分析、台词和英文标签。` },
        { role: 'system', content: '输出第一行必须是“入镜人物：”后接按画面从左到右排列的原姓名，每个姓名后用〔正面〕、〔侧面〕、〔背面〕或〔回头〕标记该人相对镜头的躯干朝向和回头状态，各人以顿号分隔；无人写“无”。同名角色只列一次，匿名者用稳定称谓。第二行起输出'+(english?'纯英文分镜正文，使用英文外貌描述或人名音译':'简体中文分镜正文')+'。为每个入镜者分别写明有依据的身份、辨识度最高的外貌特征、位置、动作及动作对象。角色资料仅用于识别人，不把资料里提到的人自动加入画面，也不把性格、职业或泛称推断成具体脸型。' },
        { role: 'user', content: JSON.stringify({
            人物设定:clip(String(info.description || ''),3600),
            分角色美术设定:info.visual_cast && clip(JSON.stringify(info.visual_cast),3500),
            剧本背景:clip(String(info.scenario || ''),1000),
            年龄要求:'逐人沿用原卡明确的年龄，在分镜正文注明已成年及已知岁数。年龄不明时保留未知。玩家入镜时清单统一写“玩家”。',
            角色: info.name, 角色年龄:info.age, 过往对话仅供连续性:context.continuity,
            旁观线索原话:context.witnesses,取景要求:'旁观者仅在当前视野内才入镜。分清人物的观察与猜测。镜头和机位仅描述观察方向，除非剧情明说，摄影器材不入画。',
            当前镜头:{目标消息位置:context.position,玩家本轮输入:context.playerInput,本轮状态:context.state,
                本轮角色回复:clip(text,6500)},
        }) },
    ];
}

function clip(text, limit) {
    if (text.length<=limit) return text;
    const head=Math.floor(limit/3);
    return text.slice(0,head)+'\n〔中段略〕\n'+text.slice(-(limit-head-7));
}
