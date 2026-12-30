export function shelfBookmark(cards,y,height){
 const anchor=cards.find(card=>card.bottom>0&&card.top<height);
 return {y:Math.max(0,Number(y)||0),...(anchor?{anchor:anchor.id,delta:anchor.top}:{})};
}
export function shelfRestoreY(bookmark,cards,y,max){
 const anchor=bookmark?.anchor&&cards.find(card=>card.id===bookmark.anchor);
 const target=anchor?y+anchor.top-(Number(bookmark.delta)||0):Number(bookmark?.y)||0;
 return Math.max(0,Math.min(Math.max(0,max),target));
}
export function validShelfSnapshot(value,query){
 return value?.version===1&&value.query===query&&Array.isArray(value.books)&&value.books.length>0&&Number.isFinite(value.total)&&
  (value.nextOffset===null||(Number.isInteger(value.nextOffset)&&value.nextOffset>=0));
}
