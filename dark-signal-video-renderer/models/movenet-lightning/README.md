# MoveNet Lightning model asset

TensorFlow.js MoveNet SinglePose Lightning v4 for offline pose analysis.

Source: `https://www.kaggle.com/models/google/movenet/tfJs/singlepose-lightning/4` (the current TensorFlow Hub redirect target).

License: Apache License 2.0, following the official TensorFlow MoveNet model card and TensorFlow.js models repository.

SHA-256:

- `model.json`: `C65A3447162EFA0C42AF29498A4B151F4415B36FF3AE6FAE2B28A32E840DCBFB`
- `group1-shard1of2.bin`: `B42C3232BF13B0EFC691D3F0693DD3FC74404F709B1DEEE0A271828AF6DBBEA2`
- `group1-shard2of2.bin`: `8253AB965AA3122C08F331777CA395CE9CA19BB9E7CB278B99DE1C46DBDEB6DC`

The model consumes RGB frames and predicts 17 COCO keypoints. Keep the JSON manifest and both binary shards together.
