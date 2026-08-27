import { clamp } from "./config.js";
import { POSE_EDGES } from "./pose-analysis.js";

const HEAD_POINTS = ["nose", "left_eye", "right_eye", "left_ear", "right_ear"];

// Lightweight MoveNet geometry, never a pixel matte. Keeping protection as
// points, capsules and ellipses prevents block-shaped segmentation artifacts.
export function createPoseGeometry(pose, width, height) {
  if (!pose?.keypoints || !pose.width || !pose.height) return null;
  const points = {};
  for (const [name, point] of Object.entries(pose.keypoints)) {
    if (!point || point.score < 0.20) continue;
    points[name] = { ...point, x: point.x * width / pose.width, y: point.y * height / pose.height };
  }
  const reliable = Object.values(points);
  if (reliable.length < 3) return null;

  const leftShoulder = points.left_shoulder;
  const rightShoulder = points.right_shoulder;
  const leftHip = points.left_hip;
  const rightHip = points.right_hip;
  const shoulderWidth = pairDistance(leftShoulder, rightShoulder)
    || pairDistance(leftHip, rightHip) * 1.15 || width * 0.20;
  const shoulderCenter = averagePoints([leftShoulder, rightShoulder]);
  const hipCenter = averagePoints([leftHip, rightHip]);
  const torsoCenter = averagePoints([shoulderCenter, hipCenter])
    ?? averagePoints(reliable) ?? { x: width * 0.5, y: height * 0.48 };
  const torsoHeight = pairDistance(shoulderCenter, hipCenter) || height * 0.23;

  const detectedHead = averagePoints(HEAD_POINTS.map((name) => points[name]));
  const faceCenter = detectedHead ?? (shoulderCenter ? {
    x: shoulderCenter.x,
    y: shoulderCenter.y - shoulderWidth * 0.48,
  } : null);
  const eyeSpan = pairDistance(points.left_eye, points.right_eye);
  const earSpan = pairDistance(points.left_ear, points.right_ear);
  const faceRadiusX = clamp(
    Math.max(eyeSpan * 0.95, earSpan * 0.58, shoulderWidth * 0.19),
    width * 0.028,
    width * 0.12,
  );
  const segments = POSE_EDGES.flatMap(([fromName, toName]) => {
    const from = points[fromName];
    const to = points[toName];
    if (!from || !to || Math.min(from.score, to.score) < 0.24) return [];
    const torso = (fromName.includes("shoulder") && toName.includes("hip"))
      || (fromName.includes("shoulder") && toName.includes("shoulder"))
      || (fromName.includes("hip") && toName.includes("hip"));
    return [{ from, to, radius: torso ? shoulderWidth * 0.24 : shoulderWidth * 0.115 }];
  });

  return {
    width,
    height,
    points,
    segments,
    center: torsoCenter,
    face: faceCenter ? { ...faceCenter, radiusX: faceRadiusX, radiusY: faceRadiusX * 1.32 } : null,
    torso: {
      ...torsoCenter,
      radiusX: Math.max(shoulderWidth * 0.62, width * 0.07),
      radiusY: Math.max(torsoHeight * 0.78, height * 0.10),
    },
  };
}

export function poseFaceProtectionAt(geometry, x, y) {
  const face = geometry?.face;
  if (!face) return 0;
  const distance = Math.hypot((x - face.x) / face.radiusX, (y - face.y) / face.radiusY);
  return distance >= 1.75 ? 0 : Math.exp(-1.55 * distance * distance);
}

export function poseBodyProtectionAt(geometry, x, y) {
  if (!geometry?.torso) return 0;
  const torso = geometry.torso;
  const torsoDistance = Math.hypot((x - torso.x) / torso.radiusX, (y - torso.y) / torso.radiusY);
  let protection = torsoDistance < 1.7 ? Math.exp(-1.2 * torsoDistance * torsoDistance) : 0;
  protection = Math.max(protection, poseFaceProtectionAt(geometry, x, y));
  for (const segment of geometry.segments) {
    const distance = pointSegmentDistance(x, y, segment.from.x, segment.from.y, segment.to.x, segment.to.y);
    if (distance < segment.radius * 2.1) {
      protection = Math.max(protection, Math.exp(-1.4 * (distance / segment.radius) ** 2));
    }
  }
  return clamp(protection, 0, 1);
}

function averagePoints(points) {
  const valid = points.filter(Boolean);
  if (valid.length === 0) return null;
  return {
    x: valid.reduce((sum, point) => sum + point.x, 0) / valid.length,
    y: valid.reduce((sum, point) => sum + point.y, 0) / valid.length,
  };
}

function pairDistance(first, second) {
  return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
}

function pointSegmentDistance(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const denominator = dx * dx + dy * dy;
  if (denominator < 0.001) return Math.hypot(px - x0, py - y0);
  const t = clamp(((px - x0) * dx + (py - y0) * dy) / denominator, 0, 1);
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}
