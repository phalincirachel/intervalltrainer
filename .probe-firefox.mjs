import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
async function probe() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const log = data => fetch('/log',{method:'POST',body:JSON.stringify(data)});
  try {
    dismissWelcome();
    const p = createProfile();
    p.mode = 'harmony';
    jumpToStage(p, 9);
    p.preferences.nextDelayMs = 0;
    replaceProfile(p);
    togglePiano();
    for (let i=0; i<100 && !pianoSound.notes.length; i++) await wait(25);
    const ctx = getPreviewContext();
    await log({stage:activeStage(profile).number, bank:pianoSound.notes.length, state:ctx.state, rate:ctx.sampleRate, latency:ctx.baseLatency, output:ctx.outputLatency});
    const out = ctx.createGain();
    out.gain.value=0;
    out.connect(ctx.destination);
    const sizes = () => PianoSound.bank.map(b=>b.data.length);
    let data = sizes();
    pianoSound.strike(out,60,1,.25);
    await wait(150);
    let buf=renderReference(midiToHz(60),SOUND.piano,44100,.2,.04);
    await log({sizes:[data[4],sizes()[4]],peak:Math.max(...buf), edge:PianoSound.bank.map(b=>+Math.abs(b.data[0]).toFixed(4))});
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([`class Capture extends AudioWorkletProcessor {
      prev=0; peak=0; diff=0; n=0; zero=0; maxZero=0; overs=0; pops=0;
      process(inputs){
        const ch = inputs[0][0];
        if(!ch)return true;
        for(let i=0;i<ch.length;i++){
          const v=ch[i], delta=Math.abs(v-this.prev);
          if(delta>.12)this.pops++;
          this.diff=Math.max(this.diff,delta); this.peak=Math.max(this.peak,Math.abs(v));
          this.prev=v; if(Math.abs(v)>1)this.overs++;
          if(v==0)this.zero++; else {this.maxZero=Math.max(this.maxZero,this.zero);this.zero=0;}
        }
        if(++this.n%320===0){
          this.port.postMessage([this.peak,this.diff,this.pops,this.overs,this.maxZero]);
          this.peak=this.diff=this.pops=this.overs=this.maxZero=this.zero=0;
        }
        return true;
      }
    } registerProcessor('meter',Capture)`],{type:'text/javascript'})));
    const meter=new AudioWorkletNode(ctx,'meter');
    let reports=[];
    meter.port.onmessage=e=>reports.push(e.data);
    meter.connect(out);
    await toggleSession();
    audio.output.disconnect(); audio.output.connect(meter);
    await wait(950);
    const start=performance.now(), t0=ctx.currentTime, stages=new Set(), calls=[], ticks=[];
    let count=0, prior=start, maxNodes=0;
    while(performance.now()-start < 8500){
      const t=performance.now();
      const task=answerableKeyTask();
      if(task){
        stages.add(activeStage(profile).number);
        playKey(task.note.midi);
        maxNodes=Math.max(maxNodes,audio.padState.notes.size+audio.padState.fading.size);
        count++; calls.push(performance.now()-t);
        ticks.push(t-prior); prior=t;
      }
      await wait(63);
    }
    await log({count,stages:[...stages],maxNodes,wall:performance.now()-start,elapsed:ctx.currentTime-t0, longest:Math.max(...calls), avg:calls.reduce((a,b)=>a+b,0)/count,maxGap:Math.max(...ticks),bank:sizes()});
    await log({reports:reports.map(row=>row.map(v=>+v.toFixed(4)))});
    stopSession();
  } catch(e) { await log({error:String(e),stack:e.stack?.slice(0,320)}); }
  await fetch('/done');
}
const file = await readFile('index.html','utf8');
const target = file.replace('<head>', '<head><script>navigator.mediaDevices.getUserMedia = () => new Promise(()=>{});</script>').replace('</body>',()=>'<script>window.onload=('+probe.toString()+')</script></body>');
const dir = await mkdtemp(join(tmpdir(),'iv-firefox-probe-'));
await writeFile(join(dir,'user.js'),'user_pref("media.autoplay.default", 0);\nuser_pref("media.volume_scale", "0.0");\n');
const {resolve, promise} = Promise.withResolvers();
const server=createServer(async (req,res)=>{
  if(req.url==='/log'){
    let raw=''; for await(const part of req)raw+=part;
    console.log(raw.slice(0,480));
  }
  if(req.url==='/done')resolve(true);
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:"});
  res.end(req.url==='/'?target:'');
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const proc=spawn('C:/Program Files/Mozilla Firefox/firefox.exe',['-headless','-no-remote','-profile',dir,'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:'ignore'});
proc.on('exit',code=>resolve(false));
const timeout=setTimeout(()=>resolve(false),27000);
if(!await promise){console.log('no response');process.exitCode=1;}
clearTimeout(timeout);
server.close();
if(proc.exitCode===null){proc.kill(); await once(proc,'exit');}
await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:300});
