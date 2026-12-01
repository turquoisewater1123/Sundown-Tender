export const voices = [
    ['giggy','giggy-xiaoran','林晓然','8399b756-d0c7-5996-9230-2c6ce29415b0'],
    ['giggy','giggy-xiaoyu','李小雨','a6cf78fb-0367-4c25-aa04-1c45f5f82b9b'],
].map(([provider,id,name,speaker])=>({provider,id,name,speaker,gender:'女声'}));

export const voiceProviders=[
    {id:'giggy',name:'Giggy',note:'普通话女声 · 生成新对白使用账户额度。'},
];

export const scenes = [
    {id:'everyday',name:'日常',line:'走，去海边吹吹风。',suggested:['giggy-xiaoran']},
    {id:'close',name:'心动',line:'再坐一会儿吧。我还想听你说说，第一次见我的时候，你在想什么。',suggested:['giggy-xiaoyu']},
    {id:'mystery',name:'悬疑',line:'等等。刚才那阵敲门声，是从房间里面传来的。',suggested:['giggy-xiaoran']},
    {id:'reunion',name:'重逢',line:'你还留着那张车票啊。我以为，只有我一直记得。',suggested:['giggy-xiaoyu']},
];
