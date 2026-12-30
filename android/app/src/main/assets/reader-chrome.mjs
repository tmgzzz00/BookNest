// Both readers use the same layout and native system-bar state.
export function readerChrome(root, onChange) {
  function setHidden(hidden) {
    root.classList.toggle('reader-chrome-hidden', hidden);
    // Remove focus from controls that are about to leave the layout.
    if (hidden && root.contains(document.activeElement)) document.activeElement.blur();
    onChange(hidden);
  }
  return {
    reset() { setHidden(false); },
    toggle() { setHidden(!root.classList.contains('reader-chrome-hidden')); }
  };
}
