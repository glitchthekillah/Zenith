const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function client(response,can=()=> 'probably',native=false){
 const requests=[],settings={playback:{directPlay:false,maxBitrate:1500000},servers:{jellyfin:{url:'https://media.test',token:'private-test',userId:'u'}}};
 const c={navigator:{},settings,groups:{srv:()=>settings.servers.jellyfin},http:async(url,opts)=>{requests.push({url,opts});return structuredClone(response)},collect(){},deviceId:'device',VERSION:'test',desktop:native?{nativeVideo:true}:false,document:{createElement:()=>({canPlayType:can})}};
 vm.createContext(c);vm.runInContext(fs.readFileSync('app/js/jellyfin.js','utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'')+'\nglobalThis.subject={playback,deviceProfile};',c);return {...c.subject,requests};
}
const media={Id:'source',Container:'mp4',SupportsDirectPlay:true,SupportsDirectStream:true,DefaultAudioStreamIndex:1,MediaStreams:[{Type:'Video',Codec:'h264'},{Type:'Audio',Codec:'aac',Index:1}],TranscodingUrl:'/Videos/id/master.m3u8'};
test('compatible files direct play even with old quality preferences',async()=>{const c=client({MediaSources:[media],PlaySessionId:'session'});const p=await c.playback('id',{maxBitrate:1500000});const b=c.requests[0].opts.body;assert.equal(c.requests.length,1);assert.equal(b.EnableTranscoding,false);assert.equal(b.EnableDirectStream,false);assert.equal(b.EnableDirectPlay,true);assert.equal(b.DeviceProfile.TranscodingProfiles.length,0);assert.equal(p.method,'Direct play');assert.equal(p.hls,false);assert.match(p.url,/static=true/);assert.doesNotMatch(p.url,/m3u8/);});
test('normal playback rejects a stream that requires re-encoding the video',async()=>{const c=client({MediaSources:[{...media,SupportsDirectPlay:false,TranscodeReasons:['VideoCodecNotSupported']}]});await assert.rejects(c.playback('id'),/without the server re-encoding it/);assert.equal(c.requests.length,2);assert.equal(c.requests[1].opts.body.AllowVideoStreamCopy,true);});
test('image subtitles cannot silently enable server burn-in',async()=>{const c=client({MediaSources:[media]});await assert.rejects(c.playback('id',{subIndex:2,burnSub:true}),/subtitle/i);assert.equal(c.requests.length,0);});
test('unsupported MKV and Dolby codecs are not advertised just because other formats work',()=>{const c=client({},mime=>/avc1|mp4a/.test(mime)?'probably':'');const p=c.deviceProfile();assert.equal(p.DirectPlayProfiles.some(x=>x.Container.split(',').includes('mkv')),false);assert.equal(p.DirectPlayProfiles.some(x=>/\bac3\b/.test(x.AudioCodec||'')),false);});
test('Linux native decoding capabilities do not depend on WebKit canPlayType',()=>{const p=client({},()=>'',true).deviceProfile();assert.ok(p.DirectPlayProfiles.some(x=>x.Container==='mkv'&&x.VideoCodec.includes('h264')&&x.AudioCodec.includes('ac3')));assert.equal(p.TranscodingProfiles.length,0);assert.ok(p.SubtitleProfiles.some(x=>x.Format==='pgssub'&&x.Method==='Embed'));});

test('players without audio track selection stream the requested language at the resume position', async () => {
  const source = {...media, MediaStreams: [...media.MediaStreams, {Type: 'Audio', Index: 2, Codec: 'aac'}]};
  const c = client({MediaSources: [source]});
  const result = await c.playback('id', {audioIndex: 2, start: 42});
  assert.equal(result.hls, true);
  const request = c.requests[1].opts.body;
  assert.equal(request.AudioStreamIndex, 2);
  assert.equal(request.MediaSourceId, source.Id);
  assert.equal(request.StartTimeTicks, 420000000);
  assert.equal(request.AllowVideoStreamCopy, true);
});
