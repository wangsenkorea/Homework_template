(function () {
  let sharedModelPromise = null;

  function loadModel() {
    if (!sharedModelPromise) {
      sharedModelPromise = Promise.resolve()
        .then(() => ml5.handPose({ flipped: true, maxHands: 1, modelType: "lite" }))
        .catch((error) => {
          sharedModelPromise = null;
          throw error;
        });
    }
    return sharedModelPromise;
  }

  const CONFIDENCE_THRESHOLD = 0.25;
  const KEYPOINTS = {
    wrist: ["wrist", 0],
    thumbMcp: ["thumb_mcp", 2],
    thumbIp: ["thumb_ip", 3],
    thumbTip: ["thumb_tip", 4],
    indexMcp: ["index_finger_mcp", 5],
    indexPip: ["index_finger_pip", 6],
    indexTip: ["index_finger_tip", 8],
    middleMcp: ["middle_finger_mcp", 9],
    middlePip: ["middle_finger_pip", 10],
    middleTip: ["middle_finger_tip", 12],
    ringMcp: ["ring_finger_mcp", 13],
    ringPip: ["ring_finger_pip", 14],
    ringTip: ["ring_finger_tip", 16],
    pinkyMcp: ["pinky_finger_mcp", 17],
    pinkyPip: ["pinky_finger_pip", 18],
    pinkyTip: ["pinky_finger_tip", 20]
  };

  class OpenPalmRecognizer {
    constructor(onUpdate, onError) {
      this.onUpdate = onUpdate;
      this.onError = onError;
      this.model = null;
      this.stopped = false;
    }

    async start(video) {
      const model = await loadModel();
      if (this.stopped) return;
      this.model = model;
      this.model.detectStart(video, (results, error) => {
        if (this.stopped) return;
        if (error) {
          this.onError(error);
          return;
        }
        this.onUpdate(Array.isArray(results) ? results : []);
      });
    }

    stop() {
      this.stopped = true;
      if (this.model && typeof this.model.detectStop === "function") {
        this.model.detectStop();
      }
      this.model = null;
      this.onUpdate([]);
    }

    static isOpenPalm(hand, frameHeight) {
      if (!hand || !Array.isArray(hand.keypoints)) return false;
      const points = {};
      for (const [key, [name, index]] of Object.entries(KEYPOINTS)) {
        points[key] = pointFor(hand, name, index);
        if (!points[key]) return false;
      }

      const palmWidth = distance(points.indexMcp, points.pinkyMcp);
      if (palmWidth < 1) return false;

      const fingers = [
        ["indexMcp", "indexPip", "indexTip"],
        ["middleMcp", "middlePip", "middleTip"],
        ["ringMcp", "ringPip", "ringTip"],
        ["pinkyMcp", "pinkyPip", "pinkyTip"]
      ];
      if (!fingers.every(([mcp, pip, tip]) =>
        fingerIsExtended(points[mcp], points[pip], points[tip], points.wrist, palmWidth)
      )) return false;

      const thumbIsExtended = angleAt(points.thumbMcp, points.thumbIp, points.thumbTip) >= 135
        && distance(points.thumbTip, points.thumbMcp) >= palmWidth * 0.25
        && distance(points.thumbTip, points.indexMcp) >= palmWidth * 0.35;
      if (!thumbIsExtended) return false;

      if (Number.isFinite(frameHeight)) {
        const palmCenterY = (
          points.wrist.y
          + points.indexMcp.y
          + points.middleMcp.y
          + points.ringMcp.y
          + points.pinkyMcp.y
        ) / 5;
        if (palmCenterY >= frameHeight / 2) return false;
      }

      return true;
    }
  }

  function pointFor(hand, name, index) {
    const point = hand.keypoints.find((keypoint) => keypoint.name === name)
      || hand.keypoints[index];
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const confidence = Number.isFinite(point.confidence)
      ? point.confidence
      : Number.isFinite(point.score)
        ? point.score
        : 1;
    return confidence >= CONFIDENCE_THRESHOLD ? point : null;
  }

  function fingerIsExtended(mcp, pip, tip, wrist, palmWidth) {
    return angleAt(mcp, pip, tip) >= 145
      && distance(tip, wrist) - distance(pip, wrist) >= palmWidth * 0.1
      && distance(tip, mcp) >= distance(pip, mcp) * 1.1;
  }

  function angleAt(first, vertex, last) {
    const firstX = first.x - vertex.x;
    const firstY = first.y - vertex.y;
    const lastX = last.x - vertex.x;
    const lastY = last.y - vertex.y;
    const magnitude = Math.hypot(firstX, firstY) * Math.hypot(lastX, lastY);
    if (!magnitude) return 0;
    const cosine = Math.max(-1, Math.min(1, (firstX * lastX + firstY * lastY) / magnitude));
    return Math.acos(cosine) * 180 / Math.PI;
  }

  function distance(first, second) {
    return Math.hypot(first.x - second.x, first.y - second.y);
  }

  OpenPalmRecognizer.preload = loadModel;
  window.OpenPalmRecognizer = OpenPalmRecognizer;
})();
