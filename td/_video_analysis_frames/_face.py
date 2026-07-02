import cv2, os, json, numpy as np
out_dir = r"e:\art\td\_video_analysis_frames"
cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
video_path = r"d:\AIGC\Agent\低分辨率视频转高分辨率\cs3\kr_sf_hc.mp4"
cap = cv2.VideoCapture(video_path)
fps = cap.get(cv2.CAP_PROP_FPS)
findings = []
frame_i = 0
while True:
    ok, f = cap.read()
    if not ok: break
    gray = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
    faces = cascade.detectMultiScale(gray, 1.1, 4, minSize=(40,40))
    t = frame_i/fps
    for (x,y,w,h) in faces:
        roi = f[y:y+h,x:x+w]
        g = gray[y:y+h,x:x+w]
        lap = cv2.Laplacian(g, cv2.CV_64F).var()
        findings.append({"time": round(t,3), "frame": frame_i, "face_box": [int(x),int(y),int(w),int(h)], "face_lap_var": float(lap)})
    frame_i += 1
cap.release()
# save face crops at key times
cap = cv2.VideoCapture(video_path)
saved_crops = []
for item in findings[:5]:
    cap.set(cv2.CAP_PROP_POS_FRAMES, item["frame"])
    ok,f = cap.read()
    if not ok: continue
    x,y,w,h = item["face_box"]
    crop = f[max(0,y-10):y+h+10, max(0,x-10):x+w+10]
    p = os.path.join(out_dir, f"face_crop_t{item['time']:.3f}s.png")
    cv2.imwrite(p, crop)
    saved_crops.append(p)
cap.release()
print(json.dumps({"face_detections": len(findings), "samples": findings[:10], "crops": saved_crops}, ensure_ascii=False, indent=2))
