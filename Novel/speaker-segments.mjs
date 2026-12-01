export const speakerRule = [
    '正文逐段标注。写动作、环境、内心或说话提示，用【旁白】。写当场说出口的台词，用【对白：姓名】「台词」。每次开口先换到对白标记，即使只有一字、说到一半插入一个动作、或说话的是临时登场的配角。姓名用实际姓名，无名者用稳定称谓。',
    '旁白中不能夹「台词」；对白的引号外不能夹叙述。读信、内心想法和未说出口的话仍归旁白。角色开口转述别人的话，整句属于当场说话的人，内部引语用『』。',
    '只借鉴以下格式：\n【旁白】她推开门。\n【对白：店员】「还有一封信。」\n【旁白】顾客抬起头。\n【对白：顾客】「刚才你说『还有一封信』，是给我的？」',
    '同一个人物在各轮沿用同一姓名。玩家明确请在场的几个人轮流开口时，按指定顺序分别写他们本轮的原话。除非玩家明确要求，不替玩家开口。正文后仍按要求写状态块。',
].join('\n');

export function markedProse(message) {
    if (!message.segments?.length) return message.text;
    return message.segments.map(segment => {
        if (segment.type === 'dialogue') return '【对白：' + segment.speaker + '】' + segment.text;
        if (segment.type === 'narration') return '【旁白】' + segment.text;
        return segment.text;
    }).join('\n');
}

export function speakerProse(prose,streaming=false){
    // A provider may print the state heading before opening its JSON fence.
    prose=prose.replace(/(?:^|\n)[ \t]*(?:scene[-_]state\b|【(?:场景状态|本轮状态|状态卡)】)[\s\S]*$/iu,'');
    if(streaming){
        const lineStart=prose.lastIndexOf('\n')+1;
        const lastLine=prose.slice(lineStart).trim().toLowerCase().replace('_','-');
        if(lastLine && 'scene-state'.startsWith(lastLine))prose=prose.slice(0,lineStart);
    }
    // Hold back an unfinished metadata token, including when the first chunk is only 【.
    if(streaming)prose=prose.replace(/【[^【】\n]*$/u,'');
    const segments=[];
    let type='unmarked',speaker=null,start=0;
    const add=end=>{
        const text=prose.slice(start,end).trim();
        if(text)segments.push({type,...(speaker?{speaker}:{}),text});
    };
    for(const mark of prose.matchAll(/【\s*(旁白|对白\s*[：:]\s*([^【】\n]{1,80}))\s*】/gu)){
        add(mark.index);
        speaker=mark[2]?.trim()||null;
        type=speaker?'dialogue':'narration';
        start=mark.index+mark[0].length;
    }
    add(prose.length);
    return {segments,text:segments.map(s=>s.text).join('\n\n')};
}
