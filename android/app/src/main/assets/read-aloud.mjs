export function textSlices(value,limit=650){
  const result=[];let start=0;
  while(start<value.length){while(start<value.length&&/\s/.test(value[start]))start++;if(start>=value.length)break;
    let end=Math.min(value.length,start+limit);
    if(end<value.length){let split=-1;for(let i=end-1;i>start+limit*.45;i--)if(/[.!?。！？\n]/.test(value[i])){split=i+1;break;}if(split>start)end=split;else if(end>start&&/[\uD800-\uDBFF]/.test(value[end-1]))end--;}
    let text='',origins=[];for(let i=start;i<end;i++){if(/\s/.test(value[i])){if(text&&!text.endsWith(' ')){text+=' ';origins.push(i);}}else{text+=value[i];origins.push(i);}}
    if(text.endsWith(' ')){text=text.slice(0,-1);origins.pop();}if(text)result.push({text,start,end,origins});start=end;
  }return result;
}

export function documentChunks(doc,startRange,positionAt){
  const body=doc.body||doc.getElementsByTagName('body')[0]||doc.documentElement;
  const walker=doc.createTreeWalker(body,4),parts=[];let text='',node,lastBlock;
  while((node=walker.nextNode())){
    const parent=node.parentElement;
    if(!parent||parent.closest('script,style,nav,noscript,svg,rt,rp,[hidden],[aria-hidden="true"]'))continue;
    let hidden=false;for(let e=parent;e&&e!==body;e=e.parentElement)if(/display\s*:\s*none|visibility\s*:\s*hidden/i.test(e.getAttribute('style')||'')){hidden=true;break;}if(hidden)continue;
    let offset=0;
    if(startRange){
      const range=doc.createRange();range.selectNodeContents(node);
      // START_TO_END compares this range's end with the source range's start.
      if(range.compareBoundaryPoints(1,startRange)<=0)continue;
      if(node===startRange.startContainer)offset=startRange.startOffset;
      else if(range.compareBoundaryPoints(0,startRange)<0&&startRange.startContainer.nodeType===3)continue;
    }
    const raw=node.nodeValue.slice(offset);if(!raw.trim())continue;
    const block=parent.closest('p,div,li,h1,h2,h3,h4,h5,h6,td,blockquote');
    if(text&&block!==lastBlock)text+='\n';lastBlock=block;
    parts.push({node,offset,start:text.length,end:text.length+raw.length});text+=raw;
  }
  function at(index){let lo=0,hi=parts.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(parts[mid].end<=index)lo=mid+1;else hi=mid;}const part=parts[lo];return positionAt(part.node,Math.min(part.node.length,part.offset+Math.max(0,index-part.start)));}
  return textSlices(text).map(slice=>{
    const marks=[];for(let offset=0;offset<slice.text.length;offset+=20)marks.push({offset,position:at(slice.origins[offset])});
    return {text:slice.text,position:at(slice.start),marks};
  });
}

export function pdfPageChunks(items,page,height,startFraction=0,scrollFraction=1){
  const parts=[];let text='';
  for(const item of items){
    if(!item.str?.trim())continue;const top=Math.max(0,Math.min(1,1-(item.transform?.[5]||0)/height));
    if(top+.015<startFraction)continue;
    parts.push({start:text.length,top});text+=item.str+(item.hasEOL?'\n':' ');
  }
  let cursor=0;return textSlices(text).map(slice=>{
    while(cursor+1<parts.length&&parts[cursor+1].start<=slice.start)cursor++;
    const position={page,y:scrollFraction>0?Math.min(1,parts[cursor].top/scrollFraction):0};
    const marks=[];for(let offset=0;offset<slice.text.length;offset+=20){let part=cursor;while(part+1<parts.length&&parts[part+1].start<=slice.origins[offset])part++;marks.push({offset,position:{page,y:scrollFraction>0?Math.min(1,parts[part].top/scrollFraction):0}});}
    return {text:slice.text,position,marks};
  });
}
