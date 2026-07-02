import cv2, numpy as np, json, os
hc = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf_hc.mp4"
out = r"e:\art\td\_video_analysis_frames"
cap = cv2.VideoCapture(hc)
fps = cap.get(cv2.CAP_PROP_FPS)
rows = []
prev = None
for i in range(97):
    ok, f = cap.read()
    if not ok: break
    h, w = f.shape[:2]
    thirds = [f[:, :w//3], f[:, w//3:2*w//3], f[:, 2*w//3:]]
    lap_vars = []
    for part in thirds:
        g = cv2.cvtColor(part, cv2.COLOR_BGR2GRAY)
        lap_vars.append(float(cv2.Laplacian(g, cv2.CV_64F).var()))
    if prev is not None:
        g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
        pg = cv2.cvtColor(prev, cv2.COLOR_BGR2GRAY)
        md = float(np.mean(np.abs(g.astype(np.int16)-pg.astype(np.int16))))
    else:
        md = 0
    rows.append({"t": round(i/fps,3), "lap_left": lap_vars[0], "lap_mid": lap_vars[1], "lap_right": lap_vars[2], "motion": md})
    prev = f
cap.release()
# save edge preview at worst ringing frame 96
cap = cv2.VideoCapture(hc)
cap.set(cv2.CAP_PROP_POS_FRAMES, 96)
ok,f=cap.read(); cap.release()
g=cv2.cvtColor(f,cv2.COLOR_BGR2GRAY)
edges=cv2.Canny(g,80,160)
cv2.imwrite(os.path.join(out,"edge_map_t4.000s.png"), edges)
with open(os.path.join(out,"_regional.json"),"w",encoding="utf-8") as fp:
    json.dump(rows, fp, ensure_ascii=False, indent=2)
print('saved regional', len(rows))
