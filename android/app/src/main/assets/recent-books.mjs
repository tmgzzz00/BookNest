export function recentBookKeys(state,limit=5){
  const opened=state.opened||{},positions=state.positions||{};
  const explicit=Array.isArray(state.recentKeys)?state.recentKeys:[];
  const keys=[...new Set([state.lastKey,...explicit,...Object.keys(opened).reverse()])].filter(key=>opened[key]&&(key===state.lastKey||explicit.includes(key)||opened[key].lastReadAt||positions[key]?.position));
  const time=key=>Math.max(Number(opened[key].lastReadAt)||0,Number(positions[key]?.localAt)||0,Number(positions[key]?.updatedAt)||0);
  keys.sort((a,b)=>time(b)-time(a));
  const seen=new Set(),result=[];
  for(const key of keys){const book=opened[key];if(!book)continue;const identity=book.uuid||key;if(seen.has(identity))continue;seen.add(identity);result.push(key);if(result.length>=limit)break;}
  return result;
}

// Merge metadata from the server while preserving local offline mutations and
// the active reader's position (its existing CAS sync owns that position).
export function mergeServerRecent(state, entries, activeKey=null){
  state.opened ||= {}; state.positions ||= {};
  for(const entry of entries){
    const {book,format,progress}=entry||{};
    if(!book?.uuid||!['EPUB','PDF'].includes(format)||!book.fingerprints?.[format]||!progress?.position)continue;
    const key=`${book.uuid}:${format}`,local=state.positions[key];
    state.opened[key]={...state.opened[key],...book,format};
    if(!local?.dirty&&key!==activeKey&&progress.fingerprint===book.fingerprints[format]){
      state.positions[key]={...local,bookId:book.id,format,fingerprint:progress.fingerprint,
        position:progress.position,revision:progress.revision,updatedAt:progress.updatedAt,dirty:false};
    }
    // Server times order synced books consistently across devices. Only an
    // unsent local position retains its local timestamp ahead of that history.
    if(!local?.dirty){state.opened[key].lastReadAt=progress.updatedAt||0;
      if(key!==activeKey&&state.positions[key])state.positions[key].localAt=0;}
  }
  state.recentKeys=recentBookKeys(state,100);
}
