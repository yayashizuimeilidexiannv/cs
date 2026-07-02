import cv2, json, os, numpy as np

src = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf.mp4"
hc = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf_hc.mp4"
out_dir = r"e:\art\td\_video_analysis_frames"

c0 = cv2.VideoCapture(src)
c1 = cv2.VideoCapture(hc)
m0 = {k: c0.get(k) for k in [cv2.CAP_PROP_FRAME_COUNT, cv2.CAP_PROP_FPS, cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT]}
m1 = {k: c1.get(k) for k in [cv2.CAP_PROP_FRAME_COUNT, cv2.CAP_PROP_FPS, cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT]}

findings = []
frame_i = 0
while True:
    ok0, f0 = c0.read()
    ok1, f1 = c1.read()
    if not ok0 or not ok1:
        break
    h1,w1 = f1.shape[:2]
    f0u = cv2.resize(f0, (w1,h1), interpolation=cv2.INTER_CUBIC)
    diff = cv2.absdiff(f1, f0u).astype(np.float32)
    g1 = cv2.cvtColor(f1, cv2.COLOR_BGR2GRAY)
    lap = np.abs(cv2.Laplacian(g1, cv2.CV_64F))
    edge = lap > np.percentile(lap, 92)
    flat = lap < np.percentile(lap, 40)
    t = frame_i / m1[cv2.CAP_PROP_FPS]
    findings.append({
        "frame": frame_i,
        "time_sec": round(t,3),
        "mean_diff": float(diff.mean()),
        "edge_mean_diff": float(diff[edge].mean()) if edge.any() else 0,
        "flat_mean_diff": float(diff[flat].mean()) if flat.any() else 0,
        "edge_to_flat_ratio": float((diff[edge].mean()+1e-6)/(diff[flat].mean()+1e-6)) if edge.any() and flat.any() else 0,
    })
    if frame_i in [0,24,48,73,96]:
        heat = np.clip(diff.mean(axis=2)*4, 0, 255).astype(np.uint8)
        cv2.imwrite(os.path.join(out_dir, f"diff_heat_frame{frame_i}_t{t:.3f}s.png"), heat)
        side = np.hstack([f0u, f1, cv2.applyColorMap(heat, cv2.COLORMAP_JET)])
        cv2.imwrite(os.path.join(out_dir, f"compare_lr_hr_frame{frame_i}_t{t:.3f}s.png"), side)
    frame_i += 1

c0.release(); c1.release()

cap = cv2.VideoCapture(hc)
prev = None
hf_flick = []
fps = cap.get(cv2.CAP_PROP_FPS)
i=0
while True:
    ok,f=cap.read()
    if not ok: break
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
    if prev is not None:
        d = np.abs(g.astype(np.int16)-prev.astype(np.int16)).astype(np.float32)
        hf = cv2.Laplacian(g, cv2.CV_64F)
        mask = np.abs(hf) > np.percentile(np.abs(hf), 85)
        hf_flick.append({"frame": i, "time_sec": round(i/fps,3), "hf_mean_change": float(d[mask].mean()) if mask.any() else float(d.mean())})
    prev = g; i+=1
cap.release()

report = {
    "source_meta": {"frames": int(m0[cv2.CAP_PROP_FRAME_COUNT]), "fps": m0[cv2.CAP_PROP_FPS], "w": int(m0[cv2.CAP_PROP_FRAME_WIDTH]), "h": int(m0[cv2.CAP_PROP_FRAME_HEIGHT])},
    "hc_meta": {"frames": int(m1[cv2.CAP_PROP_FRAME_COUNT]), "fps": m1[cv2.CAP_PROP_FPS], "w": int(m1[cv2.CAP_PROP_FRAME_WIDTH]), "h": int(m1[cv2.CAP_PROP_FRAME_HEIGHT])},
    "worst_edge_overshoot": sorted(findings, key=lambda x:-x["edge_to_flat_ratio"])[:8],
    "worst_flat_hallucination": sorted(findings, key=lambda x:-x["flat_mean_diff"])[:8],
    "hf_flicker_top": sorted(hf_flick, key=lambda x:-x["hf_mean_change"])[:10],
}
with open(os.path.join(out_dir, "_compare_kr_sf.json"), "w", encoding="utf-8") as fp:
    json.dump(report, fp, ensure_ascii=False, indent=2)
print(json.dumps(report, ensure_ascii=False, indent=2))
