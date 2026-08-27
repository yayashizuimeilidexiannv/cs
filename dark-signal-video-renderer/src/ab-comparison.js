function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(finite(value) * factor) / factor;
}

export function countEvents(events = []) {
  return events.reduce((counts, event) => {
    const type = event?.type ?? "unknown";
    counts[type] = (counts[type] ?? 0) + 1;
    return counts;
  }, {});
}

export function summarizeRender(result, analysis, elapsedMs = 0) {
  const events = analysis?.events ?? result?.events ?? [];
  const vectorSources = events.reduce((counts, event) => {
    const source = event?.vectorSource ?? "fallback";
    counts[source] = (counts[source] ?? 0) + 1;
    return counts;
  }, {});
  const maximumEventVerticalVector = events.reduce(
    (maximum, event) => Math.max(maximum, Math.abs(finite(event?.vectorY))),
    0,
  );
  const shatter = events.find((event) => event.type === "shatter");
  return {
    stylePreset: result?.config?.stylePreset ?? analysis?.config?.stylePreset ?? "unknown",
    presetConfig: {
      intensity: finite(result?.config?.intensity ?? analysis?.config?.intensity),
      lowFlashMode: Boolean(result?.config?.lowFlashMode ?? analysis?.config?.lowFlashMode),
      quality: result?.config?.quality ?? analysis?.config?.quality ?? "unknown",
      seed: finite(result?.config?.seed ?? analysis?.config?.seed),
      signalDensity: finite(result?.config?.signalDensity ?? analysis?.config?.signalDensity),
      trailDensity: finite(result?.config?.trailDensity ?? analysis?.config?.trailDensity),
      peakField: finite(result?.config?.peakField ?? analysis?.config?.peakField),
      musicResponse: finite(result?.config?.musicResponse ?? analysis?.config?.musicResponse),
    },
    output: result?.output ?? analysis?.output ?? null,
    duration: round(result?.duration ?? analysis?.outputQuality?.duration),
    frameCount: finite(result?.frameCount),
    beatCount: finite(result?.beatCount ?? analysis?.audio?.beatCount),
    musicReactivity: analysis?.audio?.reactivity ?? {},
    beatGrid: analysis?.audio?.beatGrid ?? {},
    vectorSources,
    maximumEventVerticalVector: round(maximumEventVerticalVector),
    eventCount: events.length,
    eventCounts: countEvents(events),
    peakTime: shatter ? round(shatter.time ?? shatter.impactTime) : null,
    sceneCutCount: finite(result?.sceneCutCount ?? analysis?.sceneCuts?.length),
    matte: {
      provider: analysis?.matte?.provider ?? "unknown",
      averageConfidence: round(analysis?.matte?.averageConfidence),
      cacheHit: Boolean(analysis?.matte?.cacheHit),
    },
    pose: {
      provider: analysis?.pose?.provider ?? result?.poseProvider ?? "unknown",
      detectedFrameRatio: round(analysis?.pose?.detectedFrameRatio),
      averageConfidence: round(analysis?.pose?.averageConfidence),
      cacheHit: Boolean(analysis?.pose?.cacheHit),
    },
    outputQuality: analysis?.outputQuality ?? result?.outputQuality ?? null,
    effectDiagnostics: analysis?.effectDiagnostics ?? result?.effectDiagnostics ?? {},
    renderMs: Math.round(finite(elapsedMs)),
  };
}

export function compareSummaries(left, right) {
  const delta = (rightValue, leftValue, digits = 3) => (
    round(finite(rightValue) - finite(leftValue), digits)
  );
  return {
    convention: "right-minus-left",
    eventCount: delta(right.eventCount, left.eventCount, 0),
    peakTime: left.peakTime === null || right.peakTime === null
      ? null
      : delta(right.peakTime, left.peakTime),
    averageLuma: delta(right.outputQuality?.averageLuma, left.outputQuality?.averageLuma),
    beatGridScore: delta(right.beatGrid?.score, left.beatGrid?.score),
    beatGridLockedBeats: delta(right.beatGrid?.lockedBeats, left.beatGrid?.lockedBeats, 0),
    beatGridAdjustedBeats: delta(right.beatGrid?.adjustedBeats, left.beatGrid?.adjustedBeats, 0),
    beatGridRejectedBeats: delta(right.beatGrid?.rejectedBeats, left.beatGrid?.rejectedBeats, 0),
    beatGridMaximumShiftMs: delta(
      right.beatGrid?.maximumShiftMs, left.beatGrid?.maximumShiftMs,
    ),
    beatGridMaximumStrongShiftMs: delta(
      right.beatGrid?.maximumStrongShiftMs, left.beatGrid?.maximumStrongShiftMs,
    ),
    beatGridAverageErrorMs: delta(
      right.beatGrid?.averageGridErrorMs, left.beatGrid?.averageGridErrorMs,
    ),
    beatGridAverageAdjustedErrorMs: delta(
      right.beatGrid?.averageAdjustedErrorMs, left.beatGrid?.averageAdjustedErrorMs,
    ),
    averageContrast: delta(
      right.outputQuality?.averageContrast,
      left.outputQuality?.averageContrast,
    ),
    fileSize: delta(right.outputQuality?.fileSize, left.outputQuality?.fileSize, 0),
    layeredDepthFrames: delta(
      right.effectDiagnostics?.layeredDepthFrames,
      left.effectDiagnostics?.layeredDepthFrames,
      0,
    ),
    globalCrushFrames: delta(
      right.effectDiagnostics?.globalCrushFrames,
      left.effectDiagnostics?.globalCrushFrames,
      0,
    ),
    chargeFrames: delta(right.effectDiagnostics?.chargeFrames, left.effectDiagnostics?.chargeFrames, 0),
    tensionFrames: delta(
      right.effectDiagnostics?.tensionFrames,
      left.effectDiagnostics?.tensionFrames,
      0,
    ),
    tensionDepth: delta(
      right.effectDiagnostics?.tensionDepth,
      left.effectDiagnostics?.tensionDepth,
    ),
    signalFieldEnergy: delta(
      right.effectDiagnostics?.signalFieldEnergy,
      left.effectDiagnostics?.signalFieldEnergy,
    ),
    maximumSignalStreaks: delta(
      right.effectDiagnostics?.maximumSignalStreaks,
      left.effectDiagnostics?.maximumSignalStreaks,
      0,
    ),
    signalFieldFrames: delta(
      right.effectDiagnostics?.signalFieldFrames,
      left.effectDiagnostics?.signalFieldFrames,
      0,
    ),
    gestureArcFrames: delta(
      right.effectDiagnostics?.gestureArcFrames,
      left.effectDiagnostics?.gestureArcFrames,
      0,
    ),
    maximumGestureSegments: delta(
      right.effectDiagnostics?.maximumGestureSegments,
      left.effectDiagnostics?.maximumGestureSegments,
      0,
    ),
    maximumTemporalDensity: delta(
      right.effectDiagnostics?.maximumTemporalDensity,
      left.effectDiagnostics?.maximumTemporalDensity,
    ),
    musicReactiveFrames: delta(
      right.effectDiagnostics?.musicReactiveFrames,
      left.effectDiagnostics?.musicReactiveFrames,
      0,
    ),
    musicTextureEnergy: delta(
      right.effectDiagnostics?.musicTextureEnergy,
      left.effectDiagnostics?.musicTextureEnergy,
    ),
    spectralChromaFrames: delta(
      right.effectDiagnostics?.spectralChromaFrames,
      left.effectDiagnostics?.spectralChromaFrames,
      0,
    ),
    maximumChromaRows: delta(
      right.effectDiagnostics?.maximumChromaRows,
      left.effectDiagnostics?.maximumChromaRows,
      0,
    ),
    maximumMusicPulse: delta(
      right.effectDiagnostics?.maximumMusicPulse,
      left.effectDiagnostics?.maximumMusicPulse,
    ),
    musicDuckedFrames: delta(
      right.effectDiagnostics?.musicDuckedFrames,
      left.effectDiagnostics?.musicDuckedFrames,
      0,
    ),
    duckedMusicEnergy: delta(
      right.effectDiagnostics?.duckedMusicEnergy,
      left.effectDiagnostics?.duckedMusicEnergy,
    ),
    maximumStackEnergy: delta(
      right.effectDiagnostics?.maximumStackEnergy,
      left.effectDiagnostics?.maximumStackEnergy,
    ),
    minimumMicroGain: delta(
      right.effectDiagnostics?.minimumMicroGain,
      left.effectDiagnostics?.minimumMicroGain,
    ),
    maximumMacroCount: delta(
      right.effectDiagnostics?.maximumMacroCount,
      left.effectDiagnostics?.maximumMacroCount,
      0,
    ),
    highlightLimiterFrames: delta(
      right.effectDiagnostics?.highlightLimiterFrames,
      left.effectDiagnostics?.highlightLimiterFrames,
      0,
    ),
    highlightCompressedPixels: delta(
      right.effectDiagnostics?.highlightCompressedPixels,
      left.effectDiagnostics?.highlightCompressedPixels,
      0,
    ),
    maximumCompressedPixelRatio: delta(
      right.effectDiagnostics?.maximumCompressedPixelRatio,
      left.effectDiagnostics?.maximumCompressedPixelRatio,
      5,
    ),
    maximumHighlightReduction: delta(
      right.effectDiagnostics?.maximumHighlightReduction,
      left.effectDiagnostics?.maximumHighlightReduction,
    ),
    peakPreLimitLuma: delta(
      right.effectDiagnostics?.peakPreLimitLuma,
      left.effectDiagnostics?.peakPreLimitLuma,
      0,
    ),
    coherentSignalFrames: delta(
      right.effectDiagnostics?.coherentSignalFrames,
      left.effectDiagnostics?.coherentSignalFrames,
      0,
    ),
    signalTrackSpawns: delta(
      right.effectDiagnostics?.signalTrackSpawns,
      left.effectDiagnostics?.signalTrackSpawns,
      0,
    ),
    maximumChromaTracks: delta(
      right.effectDiagnostics?.maximumChromaTracks,
      left.effectDiagnostics?.maximumChromaTracks,
      0,
    ),
    maximumHatTracks: delta(
      right.effectDiagnostics?.maximumHatTracks,
      left.effectDiagnostics?.maximumHatTracks,
      0,
    ),
    maximumSignalRowSpeed: delta(
      right.effectDiagnostics?.maximumSignalRowSpeed,
      left.effectDiagnostics?.maximumSignalRowSpeed,
      5,
    ),
    signalTrackResets: delta(
      right.effectDiagnostics?.signalTrackResets,
      left.effectDiagnostics?.signalTrackResets,
      0,
    ),
    vectorDrivenFrames: delta(
      right.effectDiagnostics?.vectorDrivenFrames,
      left.effectDiagnostics?.vectorDrivenFrames,
      0,
    ),
    poseVectorFrames: delta(
      right.effectDiagnostics?.poseVectorFrames,
      left.effectDiagnostics?.poseVectorFrames,
      0,
    ),
    motionVectorFrames: delta(
      right.effectDiagnostics?.motionVectorFrames,
      left.effectDiagnostics?.motionVectorFrames,
      0,
    ),
    maximumVerticalVector: delta(
      right.effectDiagnostics?.maximumVerticalVector,
      left.effectDiagnostics?.maximumVerticalVector,
    ),
    poseCircuitFrames: delta(
      right.effectDiagnostics?.poseCircuitFrames,
      left.effectDiagnostics?.poseCircuitFrames,
      0,
    ),
    maximumAnchorParticles: delta(
      right.effectDiagnostics?.maximumAnchorParticles,
      left.effectDiagnostics?.maximumAnchorParticles,
      0,
    ),
    renderMs: delta(right.renderMs, left.renderMs, 0),
  };
}

export function buildAbReport({ input, left, right, comparisonVideo }) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    input,
    comparisonVideo,
    left,
    right,
    delta: compareSummaries(left, right),
  };
}
