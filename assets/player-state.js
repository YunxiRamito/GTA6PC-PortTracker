'use strict';

function acceptPlaylist(payload) {
  return Array.isArray(payload?.tracks) && payload.tracks.length > 0;
}

function findTrackIndex(tracks, trackId) {
  return tracks.findIndex(track => track.id === trackId);
}

function restorePosition(seconds, duration) {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Number.isFinite(duration) && duration > 0 ? Math.min(seconds, Math.max(0, duration - 0.25)) : seconds;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { acceptPlaylist, findTrackIndex, restorePosition };
} else {
  window.MusicPlayerState = { acceptPlaylist, findTrackIndex, restorePosition };
}
