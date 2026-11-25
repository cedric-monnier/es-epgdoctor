import assert from 'node:assert/strict';
import {handleV1Channels} from '../src/routes/v1-api.js';
const sources=[{id:'epg-uuid-a',channelId:'provider-a',name:'A',url:'https://private.test/epg.xml',playerUrl:'https://stream.test/live.m3u8'},{id:'epg-uuid-b',channelId:'provider-b',name:'B',url:'https://private.test/other.xml'}];
const kv={get:async key=>key==='sources:index'?JSON.stringify(sources.map(s=>s.id)):JSON.stringify(sources.find(s=>key==='source:'+s.id))};const req=new Request('https://epg.test/v1/api/channels'),url=new URL(req.url);
let response=await handleV1Channels(req,{EPGDOCTOR_USERS:kv},url,{authorized:true,accessModes:['api'],scopes:['channels:read']});assert.equal(response.status,200);const body=await response.json();assert.equal(body.data.channels[0].player_url,'https://stream.test/live.m3u8');assert.equal(body.data.channels[0].channel_uuid,'epg-uuid-a');assert.equal(body.data.channels[1].player_url,null);assert.ok(!JSON.stringify(body).includes('private.test'));assert.ok(!JSON.stringify(body).includes('epg.xml'));
response=await handleV1Channels(req,{EPGDOCTOR_USERS:kv},url,{authorized:true,accessModes:['api'],scopes:[]});assert.equal(response.status,403);
console.log('EPG 1.9.100 channels API: playback URL export, explicit null, canonical UUID, private EPG URL excluded and channels:read authorization OK');
