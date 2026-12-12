import {
 addClip, addTrack, rational, seconds, validateTimeline,
 type EditorialTimeline, type TimelineClip
} from "./timeline.ts";

export interface TranscriptCue { index:number; start:number; end:number; text:string; speaker?:string }
const MAX_BYTES=2*1024*1024;
const MAX_CUES=5000;
function parseTimestamp(value:string):number|null{
 const match=value.trim().match(/^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/);
 if(!match)return null;
 return Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3])+Number(match[4])/1000;
}
export function parseTranscriptWebVtt(input:string):TranscriptCue[]{
 const text=String(input??"").replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
 if(new TextEncoder().encode(text).byteLength>MAX_BYTES)throw new Error("Transcript exceeds the 2 MiB limit.");
 if(!/^WEBVTT(?:\s|$)/.test(text))throw new Error("Paste a valid WebVTT transcript beginning with WEBVTT.");
 const lines=text.split("\n"),cues:TranscriptCue[]=[];let i=1;
 while(i<lines.length){
  while(i<lines.length&&!lines[i].trim())i++;
  if(i>=lines.length)break;
  if(/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[i])){while(i<lines.length&&lines[i].trim())i++;continue;}
  let timing=lines[i].includes("-->")?lines[i]:null;
  if(!timing&&i+1<lines.length&&lines[i+1].includes("-->")){i++;timing=lines[i];}
  if(!timing)throw new Error("Transcript cue "+(cues.length+1)+" is missing its timing line.");
  const match=timing.match(/^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/);
  const start=match?parseTimestamp(match[1]):null,end=match?parseTimestamp(match[2]):null;
  i++;const body:string[]=[];
  while(i<lines.length&&lines[i].trim()){body.push(lines[i]);i++;}
  const rawBody=body.join(" ");
  const voice=rawBody.match(/<v(?:\s+([^>]+))?>/i);
  const speaker=voice?.[1]?.trim().replace(/\s+/g," ").slice(0,100);
  const cueText=rawBody.replace(/<v(?:\s+[^>]*)?>/gi,"").replace(/<\/v>/gi,"").replace(/<[^>]*>/g,"").replace(/&nbsp;/gi," ").trim();
  if(cueText.length>1000)throw new Error("Transcript cue "+(cues.length+1)+" exceeds the 1,000-character limit.");
  if(start===null||end===null||end<=start||!cueText)throw new Error("Transcript cue "+(cues.length+1)+" has invalid timing or empty text.");
  cues.push({index:cues.length,start,end,text:cueText,...(speaker?{speaker}:{})});
  if(cues.length>MAX_CUES)throw new Error("Transcript exceeds the 5,000 cue limit.");
 }
 if(!cues.length)throw new Error("Transcript contains no usable cues.");
 return cues.sort((a,b)=>a.start-b.start||a.index-b.index);
}

export function parseTranscriptSrt(input:string):TranscriptCue[]{
 const text=String(input??"").replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
 if(new TextEncoder().encode(text).byteLength>MAX_BYTES)throw new Error("Transcript exceeds the 2 MiB limit.");
 const blocks=text.trim().split(/\n\s*\n+/).filter(block=>block.trim());
 const cues:TranscriptCue[]=[];
 for(const block of blocks){
  const lines=block.split("\n");
  const timingIndex=lines.findIndex(line=>line.includes("-->"));
  if(timingIndex<0)throw new Error("SRT cue "+(cues.length+1)+" is missing its timing line.");
  const match=lines[timingIndex].match(/^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/);
  const start=match?parseTimestamp(match[1]):null,end=match?parseTimestamp(match[2]):null;
  const rawBody=lines.slice(timingIndex+1).join(" ");
  const cueText=rawBody.replace(/<[^>]*>/g,"").replace(/&nbsp;/gi," ").trim();
  if(cueText.length>1000)throw new Error("SRT cue "+(cues.length+1)+" exceeds the 1,000-character limit.");
  if(start===null||end===null||end<=start||!cueText)throw new Error("SRT cue "+(cues.length+1)+" has invalid timing or empty text.");
  cues.push({index:cues.length,start,end,text:cueText});
  if(cues.length>MAX_CUES)throw new Error("Transcript exceeds the 5,000 cue limit.");
 }
 if(!cues.length)throw new Error("Transcript contains no usable SRT cues.");
 return cues.sort((a,b)=>a.start-b.start||a.index-b.index);
}

export function parseTranscriptInput(input:string):TranscriptCue[]{
 const text=String(input??"").replace(/^\uFEFF/,"").trimStart();
 if(/^WEBVTT(?:\s|$)/.test(text))return parseTranscriptWebVtt(text);
 return parseTranscriptSrt(text);
}

export interface TranscriptTextFlag {
 cueIndex:number;
 kind:"filler"|"repetition";
 token:string;
 occurrences:number;
}
const FILLER_WORDS=/\b(?:um+|uh+|erm+|er+|ah+|hmm+)\b/gi;
export function analyzeTranscriptText(cues:TranscriptCue[]):TranscriptTextFlag[]{
 const flags:TranscriptTextFlag[]=[];
 for(const cue of cues){
  const counts=new Map<string,number>();
  for(const match of cue.text.matchAll(FILLER_WORDS)){
   const token=match[0].toLocaleLowerCase();
   counts.set(token,(counts.get(token)||0)+1);
  }
  for(const [token,occurrences] of counts)flags.push({cueIndex:cue.index,kind:"filler",token,occurrences});
  const repeated=/\b([\p{L}']{2,})[\s,]+\1\b/giu;
  for(const match of cue.text.matchAll(repeated)){
   const token=match[1].toLocaleLowerCase();
   flags.push({cueIndex:cue.index,kind:"repetition",token,occurrences:1});
  }
 }
 return flags.sort((a,b)=>a.cueIndex-b.cueIndex||a.kind.localeCompare(b.kind)||a.token.localeCompare(b.token));
}

export interface TranscriptPause { start:number; end:number; duration:number; afterCueIndex:number; beforeCueIndex:number }
export function analyzeTranscriptPauses(cues:TranscriptCue[],minimumDuration=0.75):TranscriptPause[]{
 if(!Number.isFinite(minimumDuration)||minimumDuration<0.1||minimumDuration>30)throw new Error("Pause threshold must be between 0.1 and 30 seconds.");
 const ordered=[...cues].sort((a,b)=>a.start-b.start||a.index-b.index);
 const pauses:TranscriptPause[]=[];
 for(let i=1;i<ordered.length;i++){
  const previous=ordered[i-1],next=ordered[i];
  const duration=next.start-previous.end;
  if(Number.isFinite(duration)&&duration>=minimumDuration){
   pauses.push({start:previous.end,end:next.start,duration,afterCueIndex:previous.index,beforeCueIndex:next.index});
  }
 }
 return pauses;
}

export interface AudioEnergySample { timeSeconds:number; rmsDbfs:number; peakDbfs?:number }
export interface ShortFormHighlightOptions {
 targetDurationSeconds?:number;
 maxCandidates?:number;
 sceneChangeSeconds?:number[];
 audioEnergySamples?:AudioEnergySample[];
}
export interface ShortFormHighlightCandidate {
 id:string;
 cueIndices:number[];
 sourceStartSeconds:number;
 sourceEndSeconds:number;
 durationSeconds:number;
 score:number;
 excerpt:string;
 reasons:string[];
 sceneChanges:number;
 audioEnergy?:{sampleCount:number;meanRmsDbfs:number;peakDbfs:number;relativeToMedianDb:number};
}
const HOOK_PATTERNS=[
 /\b(?:here(?:'|’)s|this is why|the reason|the secret|the truth|what nobody|most people|you need to|how to|stop doing|the biggest mistake|one thing)\b/i,
 /\b(?:why|how|what if|did you know|have you ever)\b[^.!?]{0,100}\?/i
];
const PAYOFF_PATTERNS=[
 /\b(?:that(?:'|’)s why|which means|the result|so remember|in short|the takeaway|bottom line|that is how|and that is)\b/i
];
export function suggestShortFormHighlights(cues:TranscriptCue[],options:ShortFormHighlightOptions={}):ShortFormHighlightCandidate[]{
 const target=Number(options.targetDurationSeconds??30),limit=Number(options.maxCandidates??5);
 if(!Number.isFinite(target)||target<10||target>90)throw new Error("Short-form target duration must be between 10 and 90 seconds.");
 if(!Number.isSafeInteger(limit)||limit<1||limit>10)throw new Error("Short-form candidate count must be between 1 and 10.");
 if(!Array.isArray(cues)||!cues.length)return [];
 if(cues.length>MAX_CUES)throw new Error("Transcript exceeds the 5,000 cue limit.");
 const ordered=[...cues].sort((a,b)=>a.start-b.start||a.index-b.index);
 const sceneChanges=(options.sceneChangeSeconds||[]).filter(value=>Number.isFinite(value)&&value>=0).sort((a,b)=>a-b);
 const suppliedEnergy=options.audioEnergySamples??[];
 if(!Array.isArray(suppliedEnergy)||suppliedEnergy.length>7200)throw new Error("Audio energy evidence must contain no more than 7,200 samples.");
 const audioEnergySamples=suppliedEnergy.filter(sample=>sample&&Number.isFinite(sample.timeSeconds)&&sample.timeSeconds>=0&&sample.timeSeconds<=86400&&Number.isFinite(sample.rmsDbfs)&&sample.rmsDbfs>=-120&&sample.rmsDbfs<=0).slice().sort((a,b)=>a.timeSeconds-b.timeSeconds);
 const sourceRms=audioEnergySamples.map(sample=>sample.rmsDbfs).sort((a,b)=>a-b);
 const medianRms=sourceRms.length?sourceRms.length%2?sourceRms[(sourceRms.length-1)/2]:(sourceRms[sourceRms.length/2-1]+sourceRms[sourceRms.length/2])/2:null;
 const lowerBoundAudio=(needle:number):number=>{let low=0,high=audioEnergySamples.length;while(low<high){const middle=(low+high)>>1;if(audioEnergySamples[middle].timeSeconds<needle)low=middle+1;else high=middle;}return low;};
 const flags=analyzeTranscriptText(ordered);
 const flagCueIndices=new Set(flags.map(flag=>flag.cueIndex));
 const pauseAfterCueIndices=new Set(analyzeTranscriptPauses(ordered,0.75).filter(pause=>pause.duration>=1.5).map(pause=>pause.afterCueIndex));
 const lowerBound=(values:number[],needle:number):number=>{
  let low=0,high=values.length;
  while(low<high){const middle=(low+high)>>1;if(values[middle]<needle)low=middle+1;else high=middle;}
  return low;
 };
 const candidates:ShortFormHighlightCandidate[]=[];
 const minDuration=Math.min(8,target*0.45),maxDuration=target*1.35,preferredDuration=target*0.85;
 for(let start=0;start<ordered.length;start++){
  const first=ordered[start];
  let end=start,duration=first.end-first.start;
  while(end+1<ordered.length&&duration<preferredDuration){
   const nextDuration=ordered[end+1].end-first.start;
   if(nextDuration>maxDuration)break;
   end++;duration=nextDuration;
  }
  if(duration<minDuration||duration>maxDuration)continue;
  const last=ordered[end],window=ordered.slice(start,end+1);
  const text=window.map(cue=>cue.text).join(" ").replace(/\s+/g," ").trim();
  const words=text.match(/[\p{L}\p{N}']+/gu)||[];
  if(words.length<8)continue;
  const hook=HOOK_PATTERNS.some(pattern=>pattern.test(text));
  const payoff=PAYOFF_PATTERNS.some(pattern=>pattern.test(text));
  const question=/\?/.test(text);
  const specificity=/\b\d+(?:\.\d+)?%?\b/.test(text);
  const directAddress=/\b(?:you|your|we|our)\b/i.test(text);
  const sceneStart=lowerBound(sceneChanges,first.start+0.001),sceneEnd=lowerBound(sceneChanges,last.end);
  const sceneCount=Math.max(0,sceneEnd-sceneStart);
  let pauseCount=0,flagCount=0;
  for(const cue of window){
   if(pauseAfterCueIndices.has(cue.index))pauseCount++;
   if(flagCueIndices.has(cue.index))flagCount++;
  }
  const density=words.length/Math.max(duration,0.1);
  let score=38;
  if(hook)score+=18;
  if(payoff)score+=12;
  if(question)score+=5;
  if(specificity)score+=5;
  if(directAddress)score+=5;
  score+=Math.max(-8,Math.min(10,10-Math.abs(density-2.2)*6));
  if(sceneCount>0)score+=Math.min(8,sceneCount*3);
  score-=Math.min(12,pauseCount*3);
  score-=Math.min(10,flagCount*2);
  if(duration<target*0.65)score-=5;
  if(duration>target*1.2)score-=4;
  const energyFrom=lowerBoundAudio(first.start),energyTo=lowerBoundAudio(last.end);
  const energyWindow=audioEnergySamples.slice(energyFrom,energyTo);
  let audioEnergy:ShortFormHighlightCandidate["audioEnergy"];
  if(energyWindow.length&&medianRms!==null){
   const meanPower=energyWindow.reduce((sum,sample)=>sum+Math.pow(10,sample.rmsDbfs/10),0)/energyWindow.length;
   const meanRmsDbfs=10*Math.log10(Math.max(meanPower,1e-12));
   const peakDbfs=Math.max(...energyWindow.map(sample=>typeof sample.peakDbfs==="number"&&Number.isFinite(sample.peakDbfs)?sample.peakDbfs:sample.rmsDbfs));
   const relativeToMedianDb=meanRmsDbfs-medianRms;
   if(relativeToMedianDb>=6)score+=4;else if(relativeToMedianDb>=3)score+=2;else if(relativeToMedianDb<=-9)score-=2;
   audioEnergy={sampleCount:energyWindow.length,meanRmsDbfs:Number(meanRmsDbfs.toFixed(1)),peakDbfs:Number(peakDbfs.toFixed(1)),relativeToMedianDb:Number(relativeToMedianDb.toFixed(1))};
  }
  score=Math.max(0,Math.min(100,Math.round(score)));
  const reasons:string[]=[];
  if(hook)reasons.push("Contains a strong hook or curiosity cue");
  if(payoff)reasons.push("Contains an explanatory or takeaway phrase");
  if(question)reasons.push("Opens a question that can hold attention");
  if(specificity)reasons.push("Includes a concrete number or measurable detail");
  if(directAddress)reasons.push("Uses direct audience language");
  if(sceneCount)reasons.push(sceneCount+" detected scene change"+(sceneCount===1?"":"s")+" inside the moment");
  if(pauseCount)reasons.push(pauseCount+" long dialogue gap"+(pauseCount===1?"":"s")+" to review");
  if(flagCount)reasons.push(flagCount+" filler/repetition text flag"+(flagCount===1?"":"s")+" to review");
  if(audioEnergy)reasons.push("Measured RMS energy averages "+audioEnergy.meanRmsDbfs+" dBFS, "+(audioEnergy.relativeToMedianDb>=0?"+":"")+audioEnergy.relativeToMedianDb+" dB versus this source median; inspect the waveform, not an engagement signal");
  if(!reasons.length)reasons.push("Ranked from dialogue density and clip duration");
  candidates.push({
   id:"highlight-"+first.index+"-"+last.index,
   cueIndices:window.map(cue=>cue.index),sourceStartSeconds:first.start,sourceEndSeconds:last.end,
   durationSeconds:Number(duration.toFixed(3)),score,excerpt:text.slice(0,360),reasons,sceneChanges:sceneCount,...(audioEnergy?{audioEnergy}:{})
  });
 }
 candidates.sort((a,b)=>b.score-a.score||Math.abs(a.durationSeconds-target)-Math.abs(b.durationSeconds-target)||a.sourceStartSeconds-b.sourceStartSeconds);
 const selected:ShortFormHighlightCandidate[]=[];
 for(const candidate of candidates){
  const overlaps=selected.some(existing=>{
   const intersection=Math.max(0,Math.min(existing.sourceEndSeconds,candidate.sourceEndSeconds)-Math.max(existing.sourceStartSeconds,candidate.sourceStartSeconds));
   const shorter=Math.min(existing.durationSeconds,candidate.durationSeconds);
   return shorter>0&&intersection/shorter>0.5;
  });
  if(!overlaps)selected.push(candidate);
  if(selected.length>=limit)break;
 }
 return selected;
}

export function createTranscriptPaperEditTrack(timeline:EditorialTimeline,input:{
 sourceTrackId:string;sourceClipId:string;newTrackId:string;clipIdPrefix:string;
 startFrame:number;selectedCueIndices?:number[];cues:TranscriptCue[];
}):EditorialTimeline{
 const sourceTrack=timeline.tracks.find(track=>track.id===input.sourceTrackId);
 if(!sourceTrack||sourceTrack.kind!=="video")throw new Error("Choose a source video track.");
 const sourceClip=sourceTrack.clips.find(clip=>clip.id===input.sourceClipId);
 if(!sourceClip)throw new Error("The selected source clip no longer exists.");
 if(sourceClip.speedCurve?.length)throw new Error("Paper Edit currently requires a constant-speed source clip.");
 const speed=Number(sourceClip.speed??1);
 if(!Number.isFinite(speed)||speed<0.25||speed>4)throw new Error("Source clip playback speed is invalid.");
 const fps=timeline.frameRate.numerator/timeline.frameRate.denominator;
 if(!Number.isFinite(input.startFrame)||!Number.isSafeInteger(input.startFrame)||input.startFrame<0)throw new Error("Paper Edit start frame must be a non-negative integer.");
 if(!input.newTrackId.trim()||!input.clipIdPrefix.trim())throw new Error("Paper Edit requires unique track and clip IDs.");
 if(timeline.tracks.some(track=>track.id===input.newTrackId))throw new Error("Paper Edit track ID already exists.");
 const selected=input.selectedCueIndices?new Set(input.selectedCueIndices):null;
 const cues=input.cues.filter(cue=>!selected||selected.has(cue.index));
 if(!cues.length)throw new Error("Select at least one transcript cue.");
 const sourceStart=seconds(sourceClip.sourceRange.start),sourceEnd=sourceStart+seconds(sourceClip.sourceRange.duration);
 const sourceRate=sourceClip.sourceRange.start.rate;
 let next=addTrack(timeline,{id:input.newTrackId,name:"Paper Edit",kind:"video",enabled:true,locked:false,clips:[]});
 let cursor=input.startFrame;
 let inserted=0;
 for(const cue of cues){
  if(!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.start<sourceStart-0.001||cue.end>sourceEnd+0.001||cue.end<=cue.start||!cue.text.trim())
   throw new Error("Transcript cue "+(cue.index+1)+" falls outside the selected source clip.");
  const sourceIn=Math.max(sourceStart,Math.round(cue.start*sourceRate)/sourceRate);
  const durationFrames=Math.floor(((cue.end-sourceIn)/speed)*fps+1e-8);
  if(durationFrames<1)continue;
  const timelineDuration=durationFrames/fps;
  const sourceDuration=timelineDuration*speed;
  const clip:TimelineClip={
   id:input.clipIdPrefix+"-"+cue.index,assetId:sourceClip.assetId,
   name:sourceClip.name+" · "+cue.text.slice(0,52),
   sourceRange:{start:rational(sourceIn*sourceRate,sourceRate),duration:rational(sourceDuration*sourceRate,sourceRate)},
   timelineStart:rational(cursor,fps),duration:rational(durationFrames,fps),
   enabled:true,speed,
   metadata:{paperEdit:true,sourceClipId:sourceClip.id,transcriptCueIndex:cue.index,transcriptText:cue.text}
  };
  next=addClip(next,input.newTrackId,clip);
  cursor+=durationFrames;inserted++;
 }
 if(!inserted)throw new Error("No transcript cues were long enough to create a timeline clip.");
 const validation=validateTimeline(next);
 if(!validation.valid)throw new Error(validation.issues[0].message);
 return next;
}
