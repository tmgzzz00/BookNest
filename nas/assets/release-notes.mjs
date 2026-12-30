export const releaseVersion = '0.1.21';
export const releaseNotesKey = 'booknest:release-notes';

export function showReleaseNotes() {
  try { if (localStorage.getItem(releaseNotesKey) === releaseVersion) return; } catch {}
  const dialog = document.getElementById('release-notes');
  // Save only when dismissed: an interrupted launch will show the notice again.
  dialog.addEventListener('close', () => {
    try { localStorage.setItem(releaseNotesKey, releaseVersion); } catch {}
  }, {once:true});
  dialog.showModal();
}
