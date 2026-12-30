export function samePosition(a, b) {
  if (!a || !b) return a === b;
  return a.cfi ? a.cfi === b.cfi : a.page === b.page && Math.abs((a.y || 0) - (b.y || 0)) < 0.005;
}
export function planSync(local, remote) {
  if (!local?.dirty) return 'remote';
  if (local.fingerprint !== remote.sourceFingerprint) return 'changed';
  if (remote.revision === local.revision) return 'push';
  if (samePosition(local.position, remote.position)) return 'ack';
  return 'conflict';
}
export function finishSave(local, sentMutation, response) {
  // A page turn that happened during a network request must remain queued.
  return {...local, revision: response.revision, dirty: local.mutationId !== sentMutation,
    updatedAt: response.updatedAt};
}
