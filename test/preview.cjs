'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const mock = `
let config={port:8788,host:'127.0.0.1',autoStart:false,authEnabled:false,authMode:'bearer',authUser:'muse',authHeader:'x-api-key',defaultProviderId:'default',compactEnabled:true,providers:[{id:'default',name:'默认供应商',upstream:'https://example.com/v1',apiType:'auto',apiKeys:[{id:'key-1',value:'****'}],profile:'codex',tokenMode:'bearer',extraHeaders:{},stripStainless:true,rewriteBody:false,compactEnabled:true,proxy:''}]};
const profiles=[{id:'codex',label:'Codex CLI',userAgent:'codex_cli_rs/test'},{id:'custom',label:'自定义',userAgent:'custom'}];
let running=true;
let statusListener=null, overlayListener=null, overlayOpen=false, overlaySize={width:48,height:48}, overlayVisibility='foreground';
window.overlayResizes=[];
window.dragRegions=[];
window.calls=[];
window.pushProxyStatus=(payload)=>{const overlayStats={requests:payload.stats?.requests,forwarded:payload.stats?.forwarded,upstreamErrors:payload.stats?.upstreamErrors,compacted:payload.stats?.compacted,summaryPending:payload.stats?.summaryPending,lastSummary:payload.stats?.lastSummary,lastError:payload.stats?.lastError};statusListener?.({name:'proxy.status.changed',payload});overlayListener?.({type:'state',payload:{...payload,stats:overlayStats}});};
window.emitOverlay=(message)=>overlayListener?.(message);
window.aicode={events:{on(callback){statusListener=callback;return()=>{statusListener=null;}}},overlay:{async create(options){overlayOpen=true;overlayVisibility=options.visibilityPolicy;return{overlayId:'preview-overlay'};},async close(){overlayOpen=false;return{ok:true};},async resize(width,height,options){overlaySize={width,height};window.overlayResizes.push({width,height,options});return overlaySize;},async setDragRegion(rect){window.dragRegions.push(rect);return{ok:true};},async self(){return{overlayId:'preview-overlay',width:overlaySize.width,height:overlaySize.height,visibilityPolicy:overlayVisibility};},async postMessage(message){if(message.type==='ready'){overlayOpen=true;window.pushProxyStatus({running,port:running?8788:null,localBaseUrl:running?'http://127.0.0.1:8788/v1':null,defaultProviderId:config.defaultProviderId,overlayActive:true,stats:{requests:183,forwarded:179,upstreamErrors:4,compacted:61,summaryPending:57,lastSummary:{covered:120,background:true},lastError:{message:'模拟上游超时'}}});}if(message.type==='closed')overlayOpen=false;return{ok:true};},onMessage(callback){overlayListener=callback;return()=>{overlayListener=null};}},clipboard:{async write(text){window.copied=text;}},async call(_m,{text}){window.copied=text;},async invoke(handler,args){
 calls.push({handler,args:JSON.parse(JSON.stringify(args))});
 if(handler==='ui.saveConfig')config=JSON.parse(JSON.stringify(args));
 if(handler==='ui.toggle'){running=!running;return {running,message:running?'反代已启动':'反代已停止'};}
 if(handler==='ui.overlay.toggle'){overlayOpen=!overlayOpen;return{ok:true,overlayActive:overlayOpen};}
 if(handler==='ui.start')running=true;
 if(handler==='ui.stop')running=false;
 if(handler==='ui.clearStats')return {ok:true};
 const stats={requests:183,forwarded:179,upstreamErrors:4,compacted:61,summaryPending:57,lastSummary:{covered:120,background:true},lastError:{message:'模拟上游超时'},recent:[{ts:'2026-11-29T14:12:08Z',method:'POST',url:'/p/default/v1/responses',providerId:'default',compacted:'128->71',summaryPending:57,upstreamStatus:200,ms:9212},{ts:'2026-11-29T14:11:42Z',method:'POST',url:'/p/alt/v1/chat/completions',providerId:'alt',upstreamStatus:429,error:'供应商限流',ms:481},{ts:'2026-11-29T14:11:02Z',method:'POST',url:'/p/default/v1/chat/completions',providerId:'default',upstreamStatus:200,ms:1430}]};
 const state={running,port:running?8788:null,localBaseUrl:running?'http://127.0.0.1:8788/v1':null,defaultProviderId:config.defaultProviderId,overlayActive:overlayOpen,config:JSON.parse(JSON.stringify(config)),profiles,stats};
 if((handler==='ui.start'||handler==='ui.stop'||handler==='ui.toggle')&&statusListener)statusListener({name:'proxy.status.changed',payload:state});
 if(handler==='ui.models')return {providerId:args.providerId,updatedAt:Date.now(),partial:false,models:[{id:'model-alpha',keyIds:['key-1']},{id:'model-beta',keyIds:['key-1']}],keys:[{keyId:'key-1',ok:true,models:['model-alpha','model-beta']}]};
 if(handler==='ui.test')return {ok:true,status:200,target:'http://local-test',body:'{}'};
 return state;
}};`;
const server = http.createServer((req, res) => {
  if (req.url === '/overlay') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(fs.readFileSync(path.join(__dirname, '../pages/overlay.html'))); }
  if (req.url === '/__aicode/aicode.js') { res.setHeader('content-type', 'text/javascript'); return res.end(mock); }
  if (req.url.endsWith('.css')) { res.setHeader('content-type', 'text/css'); return res.end(''); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(fs.readFileSync(path.join(__dirname, '../pages/config.html')));
});
server.listen(Number(process.env.PORT) || 18789, '0.0.0.0', () => console.log('页面模拟服务已启动 ' + (Number(process.env.PORT) || 18789)));
