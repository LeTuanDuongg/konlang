// Runs in the private watch page. The host substitutes bounded integers and booleans.
(() => {
 const start=__START__/1000, listen=__LISTEN__, together=__VIDEO__, length=__LENGTH__;
 const v=document.querySelector('#movie_player video');
 const ad=()=>document.querySelector('#movie_player.ad-showing');
 if(!v) return 'waiting for player';
 if(ad()) return 'advertisement';
 if(v.error) return 'error:video playback failed';
 if(v.mediaKeys) return 'error:protected video';
 if(v.konSample) return v.konSample.status;
 if(v.readyState<2 || !v.videoWidth || !(v.duration>0)) return 'waiting for video';
 if(start>=v.duration) return 'error:time outside video';
 const s=v.konSample={status:'seeking'};
 const end=Math.min(v.duration,start+length/1000);
 let context, node, pending, done=false;
 const stop=status=>{
   if(done)return;
   done=true;
   s.status=status;
   v.pause();
   if(pending)v.cancelVideoFrameCallback(pending);
   if(node)node.disconnect();
   if(context)context.close();
 };
 const fail=why=>stop('error:'+why);
 const valid=()=>!ad() && !v.mediaKeys && !v.error && v.isConnected && v.playbackRate===1;
 const count=together?Math.min(12,Math.max(1,Math.ceil((end-start)*2))):1;
 const cols=Math.min(count,3), width=together?320:Math.min(960,v.videoWidth);
 const height=Math.max(1,Math.min(together?220:720,Math.round(width*v.videoHeight/v.videoWidth)));
 const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{alpha:false});
 const row=height+(together?22:0);
 canvas.width=cols*width;
 canvas.height=Math.ceil(count/cols)*row;
 const times=[];
 function frame(now,meta) {
   if(done)return;
   if(!valid())return fail('playback interrupted');
   // currentTime moves on seek before the compositor has the new picture.
   // Only sample presented frames, never the player poster or an overlay.
   const t=meta.mediaTime, ms=Math.round(t*1000);
   const target=start+times.length*(end-start)/count;
   if(!v.seeking && v.readyState>=2 && ms>=Math.round(target*1000) && (!together || ms<Math.floor(end*1000)) &&
      (!times.length || ms>times[times.length-1])) {
     try {
       const x=times.length%cols*width,y=Math.floor(times.length/cols)*row;
       const scale=Math.min(width/v.videoWidth,height/v.videoHeight);
       const w=Math.round(v.videoWidth*scale),h=Math.round(v.videoHeight*scale);
       ctx.drawImage(v,x+(width-w)/2,y+(height-h)/2,w,h);
       times.push(ms);
       if(!together)return stop('frame:'+ms+':'+png());
       ctx.fillStyle='white';ctx.font='15px monospace';
       ctx.fillText((ms/1000).toFixed(3)+' s',x+8,y+height+16);
     } catch(e){return fail('cannot read video frame: '+e.name);}
   }
   if(times.length<count)pending=v.requestVideoFrameCallback(frame);
 }
 function png(){return canvas.toDataURL('image/png').split(',')[1];}

 // Read timestamped mono packets from the audio graph. The native track
 // processor queues captured data even while the page is busy painting.
 async function sound(){
   context=new AudioContext({sampleRate:16000});
   const source=context.createMediaElementSource(v);
   node=context.createMediaStreamDestination();
   node.channelCount=1;
   const track=node.stream.getAudioTracks()[0];
   const reader=new MediaStreamTrackProcessor({track,maxBufferSize:128}).readable.getReader();
   const rate=context.sampleRate, size=Math.min(length,Math.round((end-start)*1000))*16;
   if(!size || rate!==16000)throw new Error('unsupported audio range or rate');
   const samples=new Int16Array(size+rate*3);
   let base=-1,filled=0;
   const anchors=[];
   // Correlate the audio device clock with the video media timeline. Keep
   // the pre-roll until we know which PCM sample corresponds to start.
   function anchor(){
     if(!valid() || v.seeking)return fail('playback interrupted');
     const out=context.getOutputTimestamp();
     if(!v.paused && out.contextTime>0 && v.currentTime>start && v.readyState>=2){
       const clock=out.contextTime+(performance.now()-out.performanceTime)/1000;
       anchors.push(Math.round((clock-v.currentTime+start)*rate));
     }
   }
   function finish(final){
     if(done)return;
     if(!valid())return fail('playback interrupted');
     if(!anchors.length || base<0){
       if(final)fail('missing media clock');
       return;
     }
     anchors.sort((a,b)=>a-b);
     const origin=anchors[Math.floor(anchors.length/2)];
     const offset=Math.max(0,origin-base);
     // The media clock can cross the end while the last packets are
     // still queued. Drain them before cutting either track to the range.
     if(offset+size>filled){
       if(final)fail('incomplete audio');
       return;
     }
     if(base-origin>rate/10 || anchors[Math.floor(anchors.length*0.9)]-anchors[Math.floor(anchors.length*0.1)]>rate/8)
       return fail('audio and video clocks diverged');
     const pcm=samples.subarray(offset,offset+size);
     if(!pcm.some(x=>x!==0))return fail('video is silent or audio is unavailable');
     const bytes=new Uint8Array(pcm.buffer,pcm.byteOffset,pcm.byteLength);
     let binary='';
     for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
     if(!together)return stop('pcm:'+btoa(binary));
     if(!times.length)return fail('no video frames within clip');
     try {stop('video:'+times.join(',')+':'+png()+':'+btoa(binary));}
     catch(e){fail('cannot read video frame: '+e.name);}
   }
   async function drain(){
     try {
       let first;
       while(!done){
         const packet=await reader.read();
         if(done || packet.done){if(packet.value)packet.value.close();break;}
         const a=packet.value;
         try {
           if(first===undefined)first=a.timestamp;
           // Delivery may lag while a frame is drawn. Use the least
           // delayed packet to estimate the first sample's graph time.
           const estimate=Math.round(context.currentTime*rate)-filled-a.numberOfFrames;
           if(base<0 || estimate<base)base=Math.max(0,estimate);
           if(Math.abs((a.timestamp-first)*rate/1e6-filled)>rate/20 || filled+a.numberOfFrames>samples.length)
             return fail('audio discontinuity');
           a.copyTo(samples.subarray(filled,filled+a.numberOfFrames),{planeIndex:0,format:'s16-planar'});
           filled+=a.numberOfFrames;
           if(v.currentTime>=end || v.ended)finish(false);
         } finally { a.close(); }
       }
     } catch(e){fail('audio packet: '+e.name+' '+e.message.slice(0,100));}
     finally {reader.cancel();track.stop();}
   }
   v.addEventListener('ended',()=>setTimeout(()=>finish(true),250),{once:true});
   v.addEventListener('timeupdate',anchor);
   v.addEventListener('playing',anchor);
   source.connect(node);
   drain();
   await context.resume();
   // Even short clips need a clock pair before the first timeupdate.
   const tick=setInterval(()=>{if(done)clearInterval(tick);else anchor();},30);
 }
 async function begin(){
   try {
     v.pause();
     v.playbackRate=1;
     const seek=new Promise(resolve=>v.addEventListener('seeked',resolve,{once:true}));
     v.currentTime=start;
     await seek;
     if(!valid() || Math.abs(v.currentTime-start)>0.1)return fail('seek did not settle');
     if(listen){s.status='setting up audio';await sound();}
     if(!listen || together)pending=v.requestVideoFrameCallback(frame);
     s.status='playing';
     await v.play();
   } catch(e){fail(s.status+': '+e.name+' '+e.message.slice(0,100));}
 }
 begin();
 return s.status;
})()
