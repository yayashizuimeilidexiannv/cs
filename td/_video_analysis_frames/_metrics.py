import json, os, cv2
import numpy as np

video_path = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf_hc.mp4"
out_dir = r"e:\art\td\_video_analysis_frames"

cap = cv2.VideoCapture(video_path)
fps = cap.get(cv2.CAP_PROP_FPS)
frames = []
while True:
    ok, f = cap.read()
    if not ok:
        break
    frames.append(f)
cap.release()

def blockiness_score(gray):
    # variance of 8x8 block mean differences - high may indicate blocking
    h, w = gray.shape
    h8, w8 = h - h % 8, w - w % 8
    g = gray[:h8, :w8].astype(np.float32)
    blocks = g.reshape(h8//8, 8, w8//8, 8).mean(axis=(1,3))
    gx = np.abs(np.diff(blocks, axis=1)).mean()
    gy = np.abs(np.diff(blocks, axis=0)).mean()
    return float(gx + gy)

def ringing_score(gray):
    # Laplacian energy relative to gradient - oversharpening often boosts high freq at edges
    lap = cv2.Laplacian(gray, cv2.CV_64F)
    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    grad = np.hypot(gx, gy)
    edge_mask = grad > np.percentile(grad, 90)
    if edge_mask.sum() < 100:
        return 0.0
    return float(np.mean(np.abs(lap[edge_mask])) / (np.mean(grad[edge_mask]) + 1e-6))

def banding_score(bgr):
    # count unique colors in low-gradient regions (quantization)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    flat = (np.hypot(gx, gy) < np.percentile(np.hypot(gx, gy), 30))
    region = bgr[flat]
    if len(region) < 1000:
        return 0.0
    # subsample
    region = region[:: max(1, len(region)//5000)]
    uniq = len({tuple(p) for p in region})
    return float(uniq / len(region))

def texture_hallucination_proxy(gray):
    # high local variance in flat areas (fake micro-texture)
    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    grad = np.hypot(gx, gy)
    flat = grad < np.percentile(grad, 25)
    if flat.sum() < 500:
        return 0.0
    # local std in 5x5
    blur = cv2.GaussianBlur(gray.astype(np.float32), (0,0), 1.2)
    sq = cv2.GaussianBlur((gray.astype(np.float32)-blur)**2, (0,0), 1.2)
    return float(np.mean(np.sqrt(sq[flat])))

per_frame = []
for i, f in enumerate(frames):
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
    per_frame.append({
        "frame": i,
        "time_sec": round(i/fps, 3),
        "blockiness": blockiness_score(g),
        "ringing": ringing_score(g),
        "banding_ratio": banding_score(f),
        "flat_texture_noise": texture_hallucination_proxy(g),
    })

# consecutive temporal
flicker = []
for i in range(1, len(frames)):
    g0 = cv2.cvtColor(frames[i-1], cv2.COLOR_BGR2GRAY).astype(np.float32)
    g1 = cv2.cvtColor(frames[i], cv2.COLOR_BGR2GRAY).astype(np.float32)
    diff = np.abs(g1-g0)
    # motion-compensated proxy: ignore global shift via median
    flicker.append({
        "frame": i,
        "time_sec": round(i/fps, 3),
        "mean_diff": float(diff.mean()),
        "p95_diff": float(np.percentile(diff, 95)),
        "ssim_proxy": float(1.0 - diff.mean()/255.0),
    })

# flag outliers
mean_flick = np.mean([x["mean_diff"] for x in flicker])
std_flick = np.std([x["mean_diff"] for x in flicker])
spikes = [x for x in flicker if x["mean_diff"] > mean_flick + 2*std_flick]

out = {"per_frame_metrics": per_frame, "flicker_spikes": spikes[:15], "flicker_stats": {"mean": float(mean_flick), "std": float(std_flick)}}
with open(os.path.join(out_dir, "_heuristic_metrics.json"), "w", encoding="utf-8") as fp:
    json.dump(out, fp, ensure_ascii=False, indent=2)

# save contact sheet for manual review
thumb_h = 180
cols = 5
rows = (len(frames) + cols - 1)//cols
sheet = np.zeros((rows*thumb_h, cols*320, 3), dtype=np.uint8)
for i, f in enumerate(frames):
    r, c = divmod(i, cols)
    th = cv2.resize(f, (320, thumb_h))
    sheet[r*thumb_h:(r+1)*thumb_h, c*320:(c+1)*320] = th
cv2.imwrite(os.path.join(out_dir, "_contact_sheet_all_frames.png"), sheet)

print(json.dumps({"frames": len(frames), "spike_count": len(spikes), "top_spikes": sorted(flicker, key=lambda x: -x["mean_diff"])[:8]}, indent=2))
