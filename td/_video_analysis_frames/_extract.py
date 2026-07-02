import json, os, cv2
import numpy as np

video_path = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf_hc.mp4"
out_dir = r"e:\art\td\_video_analysis_frames"
os.makedirs(out_dir, exist_ok=True)

cap = cv2.VideoCapture(video_path)
if not cap.isOpened():
    raise SystemExit("Cannot open video")

fps = cap.get(cv2.CAP_PROP_FPS)
frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
duration = frame_count / fps if fps > 0 else 0
fourcc_int = int(cap.get(cv2.CAP_PROP_FOURCC))
fourcc = "".join([chr((fourcc_int >> 8 * i) & 0xFF) for i in range(4)])

meta = {
    "path": video_path,
    "width": width,
    "height": height,
    "fps": fps,
    "frame_count": frame_count,
    "duration_sec": duration,
    "fourcc": fourcc,
    "file_size_bytes": os.path.getsize(video_path),
}

percents = [0, 25, 50, 75, 100]
saved = []
prev_gray = None
prev_pct = None
temporal = []

for pct in percents:
    if pct == 100:
        t = max(0, duration - 0.001)
        idx = max(0, frame_count - 1)
    else:
        t = duration * (pct / 100.0)
        idx = int(round(t * fps))
    cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
    ok, frame = cap.read()
    if not ok:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = cap.read()
    fname = f"frame_{pct:03d}pct_t{t:.3f}s.png"
    fpath = os.path.join(out_dir, fname)
    if ok:
        cv2.imwrite(fpath, frame)
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        if prev_gray is not None:
            diff = cv2.absdiff(gray, prev_gray)
            temporal.append({
                "from_pct": prev_pct,
                "to_pct": pct,
                "mean_abs_diff": float(np.mean(diff)),
                "max_abs_diff": int(np.max(diff)),
            })
        prev_gray = gray
        prev_pct = pct
        saved.append({"percent": pct, "time_sec": t, "frame_index": idx, "path": fpath})
    else:
        saved.append({"percent": pct, "time_sec": t, "frame_index": idx, "path": None, "error": "read_failed"})

extra = []
if duration <= 15 and duration > 0:
    t = 0.0
    while t <= duration + 1e-6:
        idx = int(round(t * fps))
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, frame = cap.read()
        if ok:
            fname = f"frame_interval_t{t:.3f}s.png"
            fpath = os.path.join(out_dir, fname)
            if not os.path.exists(fpath):
                cv2.imwrite(fpath, frame)
            extra.append(fpath)
        t += 1.0

sharpness = []
for item in saved:
    if item.get("path") and os.path.exists(item["path"]):
        img = cv2.imread(item["path"], cv2.IMREAD_GRAYSCALE)
        lap = cv2.Laplacian(img, cv2.CV_64F)
        sharpness.append({"percent": item["percent"], "lap_var": float(lap.var())})

cap.release()

report = {"meta": meta, "saved_frames": saved, "extra_interval_frames": extra, "temporal_diff_keyframes": temporal, "sharpness": sharpness}
with open(os.path.join(out_dir, "_analysis_meta.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
print(json.dumps(report, ensure_ascii=False, indent=2))
