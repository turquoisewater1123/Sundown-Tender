import { createRequire } from 'node:module';
import { markedProse } from './speaker-segments.mjs';

// 复用随酒馆安装的分词器。两种后端的词表不同，预留 15% 给差异和聊天模板。
const requireTavern = createRequire(new URL('../SillyTavern/package.json', import.meta.url));
const encoder = requireTavern('tiktoken').get_encoding('cl100k_base');
const segments = new Intl.Segmenter('zh', { granularity: 'word' });
const allowance = 8; // 每条消息的角色、边界符和换行。
const tokens = text => encoder.encode(text, [], []).length;

export function asksAboutHistory(text) {
    return /还记得|记不记得|记得.{0,16}[吗么？?]|(?:刚才|先前|之前|上次|昨晚|上回|当时|最后).{0,25}(?:来着|说过什么|说的什么|说了什么|说好|约好|怎么安排|怎么说|答应|决定)|(?:说好|约好).{0,20}(?:什么|怎么|哪|来着)/u.test(text);
}

function shorten(text, limit, preserveEnd=false) {
    if (limit <= 0) return '';
    if (tokens(text) <= limit) return text;
    const symbols = Array.from(text);
    // 改口经常在句尾。长发言裁剪时两端都保留，并明确标出中间省略。
    function excerpt(length) {
        if (!preserveEnd || length < 2) return symbols.slice(0,length).join('')+'…';
        const tail = Math.ceil(length / 2);
        return symbols.slice(0,length-tail).join('')+'…'+symbols.slice(-tail).join('');
    }
    let low = 0, high = symbols.length;
    while (low + 1 < high) {
        const mid = Math.floor((low + high) / 2);
        if (tokens(excerpt(mid)) <= limit) low = mid;
        else high = mid;
    }
    return low ? excerpt(low) : '';
}

function terms(text) {
    return new Set(Array.from(segments.segment(text.toLowerCase()))
        .filter(piece => piece.isWordLike && piece.segment.length > 1)
        .map(piece => piece.segment));
}

// 查已发生的原话。罕见词优先，同分取较新的轮次；同一轮保留双方原有身份。
function matchingTurns(turns, query) {
    const wanted = terms(query);
    if (!wanted.size) return [];
    const frequency = new Map();
    const found = turns.map(turn => {
        const keys = [...terms(turn.map(r=>r.content).join('\n'))].filter(key => wanted.has(key));
        for (const key of keys) frequency.set(key, (frequency.get(key) || 0) + 1);
        return keys;
    });
    return found.map((keys, index) => ({index, score:keys.reduce((sum, key) =>
        sum + Math.log1p(turns.length / frequency.get(key)), 0)}))
        .filter(hit => hit.score > 0)
        .sort((a,b) => b.score - a.score || b.index - a.index);
}

function dialogueTurns(rows) {
    const result = [];
    for (const row of rows) {
        const message = {role:row.role, content:row.role === 'assistant' ? markedProse(row) : row.text};
        if (!result.length || row.role === 'user') result.push([]);
        result.at(-1).push(message);
    }
    return result;
}

function fitTurn(turn, limit) {
    const available = limit - turn.length * allowance;
    if (available <= 0) return [];
    const sizes = turn.map(row => tokens(row.content)), total = sizes.reduce((n,s)=>n+s,0);
    if (total <= available) return turn;
    // 有很长的回复时优先保住较短的玩家原话，然后再分配余量。
    let room = available;
    const limits = [...sizes];
    for (const [i,index] of sizes.map((_,i)=>i).sort((a,b)=>sizes[a]-sizes[b]).entries()) {
        limits[index] = Math.min(sizes[index], Math.floor(room / (turn.length - i)));
        room -= limits[index];
    }
    return turn.map((row,i) => ({role:row.role, content:shorten(row.content,limits[i],true)})).filter(row=>row.content);
}
const turnCost = turn => turn.reduce((n,row)=>n+allowance+tokens(row.content),0);

// 仅从当前分支读取。近处按原顺序保留，较早的对话按当轮话题找回，最后统一按发生顺序发送。
export function composeDialogue({rules, notes, rows, text, context, output}) {
    const ceiling = Math.floor((context - output) * 0.85);
    // 把分支里真正由玩家说过的话与角色的提议分列。引用保留在 user 层。
    const recall = asksAboutHistory(text);
    const players = recall ? rows.filter(row=>row.role==='user') : [];
    const matches=matchingTurns(players.map(row=>[{content:row.text}]),text);
    const indices=new Set(matches.slice(0,3).map(hit=>hit.index));
    if(players.length) indices.add(players.length-1);
    const recentPlayer = [...indices].sort((a,b)=>a-b).map(index=>players[index]);
    const attribution='\n回忆约定时，用当前分支里双方各自说过的话核对每个问题。玩家原话里的「我」指玩家；角色提出的愿望由角色负责。以当事人最后一次明确表达为准，答全已约定的具体行动。角色卡里的可能情节，以及聊天里无人确认发生过的事，都不能当作回忆。';
    rules+=attribution;
    let available = ceiling - tokens(text) - tokens(rules) - 3 * allowance;
    if (available < 1) throw Object.assign(new Error('这条消息和剧本规则超过当前模型的上下文容量，请缩短本轮消息。'), {status:413});
    const quoteLimit = Math.min(160, Math.floor(available/32));
    const evidence = recentPlayer.map(row=>shorten(row.text,quoteLimit,true)).filter(Boolean).map(line=>JSON.stringify(line));
    const heading = evidence.length ? '存档中的玩家原话（按消息顺序）：\n'+evidence.join('\n')+'\n\n' : '';
    const recallTask = '当前是回忆提问。按上面的原话，逐项告诉玩家已经怎么约定，再接此刻的对话。';
    const framed = heading+recallTask+'\n当前玩家发言：\n'+text;
    const current = heading && tokens(framed)-tokens(text)<available/3 ? framed : text;
    available -= tokens(current)-tokens(text);
    const turns = dialogueTurns(rows);
    const notesText = shorten(notes, turns.length ? Math.floor(available * 0.60) : available);
    available -= tokens(notesText) + 2;
    const selected = new Map();
    function keep(index, room, allowClip=false) {
        const raw=turns[index], cost=turnCost(raw);
        if (cost>room && !allowClip) return false;
        const turn=cost<=room ? raw : fitTurn(raw,room);
        if (!turn.length) return false;
        selected.set(index,turn);available -= turnCost(turn);return true;
    }
    const budget=available;
    let firstRecent=turns.length;
    // 近处优先拿约三分之二；短对话用不完的余量会回流，长对话留空间检索较早事实。
    while (firstRecent>0) {
        const index=firstRecent-1, room=selected.size ? available-Math.floor(budget/3) : available;
        if (!keep(index,room,!selected.size)) break;
        firstRecent=index;
    }
    if (firstRecent>0 && available>0) {
        for (const hit of matchingTurns(turns.slice(0,firstRecent),text)) {
            if (available<=2*allowance) break;
            keep(hit.index,available,true);
        }
        if (!selected.has(0) && available>2*allowance) keep(0,available,true);
        for (let i=firstRecent-1; i>=0 && available>2*allowance; i--)
            if (!selected.has(i)) keep(i,available);
    }
    return [{role:'system',content:[notesText,rules].filter(Boolean).join('\n\n')},
        ...[...selected].sort(([a],[b])=>a-b).flatMap(([,turn])=>turn),{role:'user',content:current}];
}
