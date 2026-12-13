// YouTube Playables SDK shim.
//
// Certification rules this file enforces:
// - firstFrameReady() fires while the splash screen is showing.
// - loadData() finishes before menus are built and before any saveData().
// - gameReady() fires only once the game accepts input.
// - Saves go ONLY through the SDK inside Playables. Outside Playables the
//   fallback is in-memory only — never localStorage — so the same build
//   stays certification-clean.
// - Pause / resume / audio state come from ytgame.system, not browser APIs.

const yt = typeof window !== 'undefined' ? window.ytgame : undefined;

export const inPlayables = Boolean(yt && yt.IN_PLAYABLES_ENV);

let memorySave = null; // non-Playables fallback (session only, by design)
let loadPromise = null;

export function firstFrameReady() {
  if (inPlayables) yt.game.firstFrameReady();
}

// Must be awaited before buildMenus() and before any save().
export function loadSave() {
  if (!loadPromise) {
    loadPromise = (async () => {
      if (inPlayables) {
        try {
          const raw = await yt.game.loadData();
          return raw ? JSON.parse(raw) : null;
        } catch {
          return null;
        }
      }
      return memorySave;
    })();
  }
  return loadPromise;
}

export async function save(data) {
  if (inPlayables) {
    try {
      await yt.game.saveData(JSON.stringify(data));
    } catch {
      // Exit saves are best-effort; ignore failures.
    }
  } else {
    memorySave = data;
  }
}

export function gameReady() {
  if (inPlayables) yt.game.gameReady();
}

export function onPauseResume(onPause, onResume) {
  if (inPlayables) {
    yt.system.onPause(onPause);
    yt.system.onResume(onResume);
  }
}

// cb receives true when YouTube audio is enabled; mute game audio when false.
export function onAudioEnabledChange(cb) {
  if (inPlayables) yt.system.onAudioEnabledChange(cb);
  else cb(true);
}
