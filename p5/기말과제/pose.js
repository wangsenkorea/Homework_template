(function () {
  let sharedModelPromise = null;

  function loadModel() {
    if (!sharedModelPromise) {
      sharedModelPromise = Promise.resolve().then(() => ml5.bodyPose("MoveNet", {
        modelType: "SINGLEPOSE_LIGHTNING",
        enableSmoothing: true,
        minPoseScore: 0.3,
        flipped: false
      })).catch((error) => {
        sharedModelPromise = null;
        throw error;
      });
    }
    return sharedModelPromise;
  }

  const CONFIDENCE_THRESHOLD = 0.35;
  const BASELINE_DURATION_MS = 5000;
  const MIN_BASELINE_SAMPLES = 12;
  const STALE_RESULT_MS = 1500;
  const MOVE_NET_SKELETON = [
    [0, 1], [0, 2], [1, 3], [2, 4], [5, 6], [5, 7], [7, 9],
    [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13],
    [13, 15], [12, 14], [14, 16]
  ];

  function confidenceOf(point) {
    if (Number.isFinite(point.confidence)) return point.confidence;
    if (Number.isFinite(point.score)) return point.score;
    return 1;
  }

  function pointFor(pose, name, fallbackIndex) {
    const point = pose.keypoints.find((keypoint) => keypoint.name === name)
      || pose.keypoints[fallbackIndex];
    if (!point || confidenceOf(point) < CONFIDENCE_THRESHOLD) {
      return null;
    }
    return point;
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  class PoseAnalyzer {
    constructor(onUpdate) {
      this.onUpdate = onUpdate;
      this.model = null;
      this.stopped = false;
      this.connections = [];
      this.latestPose = null;
      this.lastResultAt = 0;
      this.snapshot = { kind: "loading", pose: null, baselineReady: false };
      this.baselineSamples = [];
      this.calibrationStartedAt = null;
      this.baseline = null;
      this.baselineReady = false;
      this.referenceScale = 64;
      this.videoWidth = 640;
      this.videoHeight = 480;
    }

    async start(video) {
      const videoElement = video.elt || video;
      this.videoWidth = video.width || videoElement.videoWidth || 640;
      this.videoHeight = video.height || videoElement.videoHeight || 480;
      this.referenceScale = Math.max(24, this.videoWidth * 0.1);
      const model = await loadModel();
      if (this.stopped) return;
      this.model = model;
      this.lastResultAt = performance.now();
      this.model.detectStart(video, (results) => this.receive(results));
      const skeleton = typeof this.model.getSkeleton === "function"
        ? this.model.getSkeleton()
        : null;
      const hasValidConnections = Array.isArray(skeleton)
        && skeleton.length > 0
        && skeleton.every((connection) => Array.isArray(connection) && connection.length >= 2);
      this.connections = hasValidConnections
        ? skeleton
        : MOVE_NET_SKELETON;
    }

    receive(results) {
      this.lastResultAt = performance.now();
      const poses = Array.isArray(results)
        ? results
        : results && Array.isArray(results.keypoints)
          ? [results]
          : [];
      const pose = poses[0] || null;
      if (pose && Array.isArray(pose.keypoints)) this.normalizeCoordinates(pose);
      this.latestPose = null;

      if (!pose) {
        this.snapshot = { kind: "missing", pose: null, baselineReady: this.baselineReady };
      } else {
        const features = this.getFeatures(pose);
        if (!features) {
          // Scattered high-confidence points on furniture should not count as a person.
          this.snapshot = { kind: "missing", pose: null, baselineReady: this.baselineReady };
        } else {
          this.latestPose = pose;
          this.updateBaseline(features);
          this.snapshot = {
            kind: this.classify(features),
            pose,
            baselineReady: this.baselineReady
          };
        }
      }

      this.onUpdate(this.snapshot);
    }

    expireStaleResult(now = performance.now()) {
      if (this.stopped || !this.lastResultAt || now - this.lastResultAt <= STALE_RESULT_MS) return;
      this.lastResultAt = now;
      this.latestPose = null;
      if (this.snapshot.kind === "missing" && !this.snapshot.pose) return;
      this.snapshot = { kind: "missing", pose: null, baselineReady: this.baselineReady };
      this.onUpdate(this.snapshot);
    }

    normalizeCoordinates(pose) {
      const coordinates = pose.keypoints
        .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
      if (!coordinates.length) return;
      const maxCoordinate = Math.max(
        ...coordinates.map((point) => Math.max(Math.abs(point.x), Math.abs(point.y)))
      );
      if (maxCoordinate > 1.5) return;
      for (const point of coordinates) {
        point.x *= this.videoWidth;
        point.y *= this.videoHeight;
      }
    }

    getFeatures(pose) {
      if (!Array.isArray(pose.keypoints)) return null;
      if (Number.isFinite(pose.score) && pose.score < 0.3) return null;
      const facePoints = [
        pointFor(pose, "nose", 0),
        pointFor(pose, "left_eye", 1),
        pointFor(pose, "right_eye", 2),
        pointFor(pose, "left_ear", 3),
        pointFor(pose, "right_ear", 4)
      ].filter(Boolean);
      const head = facePoints.find((point) => point.name === "nose")
        || averagePoint(facePoints);
      const leftShoulder = pointFor(pose, "left_shoulder", 5);
      const rightShoulder = pointFor(pose, "right_shoulder", 6);
      const leftHip = pointFor(pose, "left_hip", 11);
      const rightHip = pointFor(pose, "right_hip", 12);
      // Require a recognizable upper-body cluster: multiple face points, both
      // shoulders, and six upper-body points. Sparse background guesses are rejected.
      const upperBodyPointCount = pose.keypoints
        .slice(0, 11)
        .filter((point) => confidenceOf(point) >= CONFIDENCE_THRESHOLD).length;
      if (facePoints.length < 2
        || !leftShoulder
        || !rightShoulder
        || upperBodyPointCount < 6) return null;

      const shoulderWidth = Math.hypot(
        rightShoulder.x - leftShoulder.x,
        rightShoulder.y - leftShoulder.y
      );
      const shoulderCenter = {
        x: (leftShoulder.x + rightShoulder.x) / 2,
        y: (leftShoulder.y + rightShoulder.y) / 2
      };
      const headToShoulder = Math.hypot(head.x - shoulderCenter.x, head.y - shoulderCenter.y);
      if (shoulderWidth < this.videoWidth * 0.06
        || shoulderWidth > this.videoWidth * 0.65
        || headToShoulder < this.videoHeight * 0.025
        || headToShoulder > this.videoHeight * 0.48) return null;

      const shoulder = leftShoulder && rightShoulder
        ? { x: (leftShoulder.x + rightShoulder.x) / 2, y: (leftShoulder.y + rightShoulder.y) / 2 }
        : leftShoulder || rightShoulder;
      const hip = leftHip && rightHip
        ? { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 }
        : leftHip || rightHip;
      const torsoLength = hip
        ? Math.hypot(hip.x - shoulder.x, hip.y - shoulder.y)
        : 0;
      const scale = Math.max(24, torsoLength || shoulderWidth || this.referenceScale);

      return {
        torsoAngle: hip
          ? Math.atan2(Math.abs(hip.x - shoulder.x), Math.abs(hip.y - shoulder.y)) * 180 / Math.PI
          : null,
        headDrop: (head.y - shoulder.y) / scale,
        headOffset: (head.x - shoulder.x) / scale
      };
    }

    updateBaseline(features) {
      if (this.baselineReady) return;
      const now = performance.now();
      if (this.calibrationStartedAt === null) this.calibrationStartedAt = now;
      this.baselineSamples.push(features);
      if (!this.baseline) this.baseline = { ...features };

      if (now - this.calibrationStartedAt < BASELINE_DURATION_MS
        || this.baselineSamples.length < MIN_BASELINE_SAMPLES
        || this.baselineReady) return;

      const torsoAngles = this.baselineSamples
        .map((sample) => sample.torsoAngle)
        .filter(Number.isFinite);
      this.baseline = {
        torsoAngle: torsoAngles.length ? median(torsoAngles) : null,
        headDrop: median(this.baselineSamples.map((sample) => sample.headDrop)),
        headOffset: median(this.baselineSamples.map((sample) => sample.headOffset))
      };
      this.baselineSamples = [];
      this.baselineReady = true;
    }

    classify(features) {
      if (!this.baseline) return "natural";
      const angleChange = features.torsoAngle !== null && this.baseline.torsoAngle !== null
        ? features.torsoAngle - this.baseline.torsoAngle
        : null;
      const headDropChange = features.headDrop - this.baseline.headDrop;
      const headOffsetChange = Math.abs(features.headOffset - this.baseline.headOffset);

      if ((features.torsoAngle !== null && features.torsoAngle >= 63)
        || (angleChange !== null && angleChange >= 26 && headDropChange >= 0.16)
        || (features.headDrop >= 0 && headDropChange >= 0.4)) return "lie";
      if ((angleChange !== null && angleChange >= 13)
        || headDropChange >= 0.2
        || headOffsetChange >= 0.2) return "slouch";
      return "natural";
    }

    getSnapshot() {
      return this.snapshot;
    }

    stop() {
      this.stopped = true;
      if (this.model) this.model.detectStop();
      this.model = null;
      this.latestPose = null;
      this.snapshot = { kind: "stopped", pose: null, baselineReady: false };
    }
  }

  function averagePoint(points) {
    if (!points.length) return null;
    return points.reduce((center, point) => ({
      x: center.x + point.x / points.length,
      y: center.y + point.y / points.length
    }), { x: 0, y: 0 });
  }

  PoseAnalyzer.preload = loadModel;
  window.PoseAnalyzer = PoseAnalyzer;
})();
