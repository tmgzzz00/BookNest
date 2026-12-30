export function tapDirection(x,width) {
  if (!Number.isFinite(x) || !Number.isFinite(width) || width<=0) return 0;
  return x<width*.25 ? -1 : x>width*.75 ? 1 : 0;
}
export function swipeDirection(dx,dy) {
  return Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.3 ? (dx<0 ? 1 : -1) : 0;
}
