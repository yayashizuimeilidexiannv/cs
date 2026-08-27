import { clamp } from "./config.js";
import { hash01 } from "./random.js";

export function createSignalTextureState(seed = 73421) {
  return {
    seed: Math.trunc(Number(seed)) || 73421,
    previousSnare: 0,
    previousHat: 0,
    lastFrame: -1,
    lastChromaSpawnFrame: -Infinity,
    lastHatSpawnFrame: -Infinity,
    chromaTracks: [],
    hatTracks: [],
    resetCount: 0,
  };
}

export function resetSignalTextureState(state, countReset = true) {
  if (!state) return;
  state.previousSnare = 0;
  state.previousHat = 0;
  state.lastFrame = -1;
  state.lastChromaSpawnFrame = -Infinity;
  state.lastHatSpawnFrame = -Infinity;
  state.chromaTracks.length = 0;
  state.hatTracks.length = 0;
  if (countReset) state.resetCount += 1;
}

export function updateSignalTextureState(
  state,
  music,
  frameIndex,
  config,
  flow = { x: 0, y: 0 },
) {
  if (!state) {
    return {
      chromaTracks: [],
      hatTracks: [],
      spawnedChromaTracks: 0,
      spawnedHatTracks: 0,
      maximumRowSpeed: 0,
    };
  }

  const fps = Math.max(1, Number(config?.fps) || 30);
  const snare = clamp(Number(music?.snare) || 0, 0, 1);
  const hat = clamp(Number(music?.hat) || 0, 0, 1);
  const signalDensity = clamp(Number(config?.signalDensity) || 1, 0, 1.5);
  const response = clamp(Number(config?.musicResponse) || 1, 0, 1.5);
  const flowY = clamp(Number(flow?.y) || 0, -1, 1);
  const currentFrame = Math.max(0, Math.round(Number(frameIndex) || 0));

  if (state.lastFrame >= 0 && currentFrame <= state.lastFrame) {
    resetSignalTextureState(state, false);
  }

  advanceTracks(state.chromaTracks);
  advanceTracks(state.hatTracks);

  const chromaRefractory = Math.max(2, Math.round(fps * 0.09));
  const hatRefractory = Math.max(1, Math.round(fps * 0.045));
  const snareRising = snare - state.previousSnare;
  const hatRising = hat - state.previousHat;
  const spawnChroma = snare >= 0.16
    && (state.previousSnare < 0.16 || snareRising >= 0.075)
    && currentFrame - state.lastChromaSpawnFrame >= chromaRefractory;
  const spawnHat = hat >= 0.12
    && (state.previousHat < 0.12 || hatRising >= 0.055)
    && currentFrame - state.lastHatSpawnFrame >= hatRefractory;

  let spawnedChromaTracks = 0;
  let spawnedHatTracks = 0;

  if (spawnChroma) {
    const rowCount = clamp(Math.round((1 + snare * 3) * signalDensity * response), 1, 5);
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const key = state.seed + currentFrame * 193 + rowIndex * 67;
      state.chromaTracks.push(createTrack({
        key,
        strength: snare,
        flowY,
        fps,
        kind: "chroma",
        rowIndex,
      }));
      spawnedChromaTracks += 1;
    }
    state.lastChromaSpawnFrame = currentFrame;
  }

  if (spawnHat) {
    const rowCount = clamp(Math.round((0.5 + hat * 2.5) * signalDensity * response), 1, 4);
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const key = state.seed + currentFrame * 211 + rowIndex * 79;
      state.hatTracks.push(createTrack({
        key,
        strength: hat,
        flowY,
        fps,
        kind: "hat",
        rowIndex,
      }));
      spawnedHatTracks += 1;
    }
    state.lastHatSpawnFrame = currentFrame;
  }

  state.previousSnare = snare;
  state.previousHat = hat;
  state.lastFrame = currentFrame;

  const maximumRowSpeed = [...state.chromaTracks, ...state.hatTracks]
    .reduce((maximum, track) => Math.max(maximum, Math.abs(track.vy)), 0);

  return {
    chromaTracks: state.chromaTracks,
    hatTracks: state.hatTracks,
    spawnedChromaTracks,
    spawnedHatTracks,
    maximumRowSpeed,
  };
}

function createTrack({ key, strength, flowY, fps, kind, rowIndex }) {
  const isChroma = kind === "chroma";
  const jitter = (hash01(key + 17) - 0.5) * (isChroma ? 0.0032 : 0.0022);
  return {
    kind,
    y: 0.04 + hash01(key) * 0.92,
    vy: flowY * (isChroma ? 0.006 : 0.004) + jitter,
    age: 0,
    life: isChroma
      ? clamp(Math.round(fps * (0.10 + strength * 0.09)), 3, 7)
      : clamp(Math.round(fps * (0.055 + strength * 0.045)), 2, 4),
    strength,
    thickness: isChroma && hash01(key + 7) > 0.78 ? 2 : 1,
    shift: isChroma ? Math.max(1, Math.round(1 + strength * 3.5)) : 0,
    phase: hash01(key + 29),
    rowIndex,
  };
}

function advanceTracks(tracks) {
  for (const track of tracks) {
    track.age += 1;
    track.y = clamp(track.y + track.vy, 0.01, 0.99);
  }
  let writeIndex = 0;
  for (const track of tracks) {
    if (track.age >= track.life) continue;
    tracks[writeIndex] = track;
    writeIndex += 1;
  }
  tracks.length = writeIndex;
}
