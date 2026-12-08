const STATE_INFO = {
  natural: { label: "자연스러운 자세", icon: "◌", className: "natural" },
  slouch: { label: "구부정한 자세", icon: "↘", className: "slouch" },
  lie: { label: "엎드린 자세", icon: "⌁", className: "lie" },
  away: { label: "자리 비움", icon: "○", className: "away" },
  unknown: { label: "일부 지점만 감지", icon: "·", className: "unknown" },
  missing: { label: "신체 미감지", icon: "○", className: "unknown" },
  analysis: { label: "자세 분석 중", icon: "·", className: "analysis" },
  paused: { label: "일시정지", icon: "Ⅱ", className: "paused" }
};

const REPORT_STATES = ["natural", "slouch", "lie", "away"];
const GESTURE_DELAY_MS = 1000;
const GESTURE_PROGRESS_MS = 1000;
const GESTURE_HOLD_MS = GESTURE_DELAY_MS + GESTURE_PROGRESS_MS;
const HAND_LOSS_GRACE_MS = 250;
const GESTURE_RING_CIRCUMFERENCE = 2 * Math.PI * 52;
const STATE_COLORS = {
  natural: "#6d8b73",
  slouch: "#c99a69",
  lie: "#bd8063",
  away: "#9aa39b",
  unknown: "#c4cbc3",
  analysis: "#d9ddd5",
  paused: "#c5c9c2"
};
const SVG_NS = "http://www.w3.org/2000/svg";
const VISIBLE_POINT_THRESHOLD = 0.15;
const BODY_COLORS = {
  head: [0, 245, 55],
  leftArm: [0, 171, 255],
  rightArm: [0, 122, 255],
  torso: [0, 155, 255],
  leftLeg: [226, 53, 201],
  rightLeg: [255, 143, 38]
};

let cameraCanvas;
let cameraVideo;
let cameraStream;
let analyzer;
let recorder = new SessionRecorder();
let latestSnapshot = { kind: "loading", pose: null, baselineReady: false };
let sessionStarted = false;
let skeletonVisible = true;
let chartUpdatedAt = 0;
let studyRenderedAt = 0;
let reportData = null;
let selectedStudyDurationMs = 0;
let studyTargetElapsedMs = 0;
let timeUpPromptOpen = false;
let reportFullVisible = false;
let handRecognizer = null;
let gestureReady = false;
let gestureUnavailable = false;
let gestureHoldStartedAt = null;
let gestureAction = null;
let gestureLockedUntilRelease = false;
let latestHandsPresent = false;
let latestOpenPalm = false;
let lastHandUpdateAt = -Infinity;
let lastOpenPalmAt = -Infinity;

const ui = {};

function setup() {
  cameraCanvas = createCanvas(640, 480);
  cameraCanvas.parent("camera-stage");
  cameraCanvas.elt.hidden = true;
  pixelDensity(1);
  frameRate(30);
  window.getStudyState = () => ({ sessionStarted, recorder });
  window.refreshLocalizedReport = () => {
    if (reportData && !ui.report.hidden) {
      const summaryLine = renderReport(reportData);
      if (!reportFullVisible) Companion.showReportSummary(summaryLine);
    }
  };
  window.refreshLocalizedStudy = () => {
    if (sessionStarted) {
      updateAnalysisStatus(latestSnapshot);
      renderStudy(true);
    }
    if (ui.pauseButton) setLocalizedText(ui.pauseButton, recorder.paused ? "이어서 기록" : "기록 일시정지");
    refreshTimerLanguage();
    if (sessionStarted) updateStudyCountdown(performance.now(), true);
    if (timeUpPromptOpen) Companion.show("happy", Companion.lineAt("timeUp", Companion.currentLineIndex));
  };
  Companion.init();

  ui.welcome = document.getElementById("welcome");
  ui.study = document.getElementById("study");
  ui.report = document.getElementById("report");
  ui.reportCompanionScreen = document.getElementById("report-companion-screen");
  ui.reportFullContent = document.getElementById("report-full-content");
  ui.reportCompanionMessage = document.getElementById("report-companion-message");
  ui.startButton = document.getElementById("start-button");
  ui.modelReadiness = document.getElementById("model-readiness");
  ui.durationSelects = [document.getElementById("study-duration-live"), document.getElementById("companion-duration-select")];
  ui.studyCountdown = document.getElementById("study-countdown");
  ui.companionCountdown = document.getElementById("companion-countdown");
  ui.timeUpDialog = document.getElementById("time-up-dialog");
  ui.timeUpMessage = document.getElementById("time-up-message");
  ui.timeUpHint = document.getElementById("time-up-hint");
  ui.timeUpContinue = document.getElementById("time-up-continue");
  ui.timeUpFinish = document.getElementById("time-up-finish");
  ui.welcomeError = document.getElementById("welcome-error");
  ui.studyError = document.getElementById("study-error");
  ui.cameraStatus = document.getElementById("camera-status");
  ui.analysisStatus = document.getElementById("analysis-status");
  ui.keypointCount = document.getElementById("keypoint-count");
  ui.cameraPlaceholder = document.getElementById("camera-placeholder");
  ui.currentState = document.getElementById("current-state");
  ui.stateIcon = document.getElementById("state-icon");
  ui.stateDuration = document.getElementById("state-duration");
  ui.stateMessage = document.getElementById("state-message");
  ui.totalTime = document.getElementById("total-time");
  ui.awayCount = document.getElementById("away-count");
  ui.stateChangeCount = document.getElementById("state-change-count");
  ui.studyChangeLabel = document.getElementById("study-change-label");
  ui.studyTimelineTrack = document.getElementById("study-timeline-track");
  ui.studyTimelineEmpty = document.getElementById("study-timeline-empty");
  ui.studyTimeStart = document.getElementById("study-time-start");
  ui.studyTimeEnd = document.getElementById("study-time-end");
  ui.pauseButton = document.getElementById("pause-button");
  ui.endButton = document.getElementById("end-button");
  ui.sessionHint = document.getElementById("session-hint");
  ui.skeletonToggle = document.getElementById("skeleton-toggle");
  ui.gestureProgress = document.getElementById("gesture-progress");
  ui.gestureProgressCircle = document.getElementById("gesture-progress-circle");
  ui.gestureProgressCountdown = document.getElementById("gesture-progress-countdown");
  ui.gestureProgressTitle = document.getElementById("gesture-progress-title");

  window.isTimeUpDialogOpen = () => !!(ui.timeUpDialog && ui.timeUpDialog.open);
  window.continueTimedStudy = continueTimedStudy;
  window.finishTimedStudy = finishTimedStudy;
  ui.timeUpDialog.addEventListener("cancel", (event) => event.preventDefault());
  ui.durationSelects.forEach((select) => select.addEventListener("change", (event) => {
    setDurationChoice(event.currentTarget.value);
  }));
  document.getElementById("report-view-full").addEventListener("click", () => {
    reportFullVisible = true;
    ui.reportCompanionScreen.hidden = true;
    ui.reportFullContent.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  ui.startButton.addEventListener("click", startSession);
  ui.startButton.addEventListener("click", () => Companion.unlockAudio(), { capture: true });
  ui.startButton.disabled = true;
  ui.modelReadiness.hidden = false;
  ui.modelReadiness.textContent = AppLanguage.text("자세·손 인식 도구를 미리 준비하고 있어요. 준비되면 시작할 수 있어요.");
  Promise.allSettled([PoseAnalyzer.preload(), OpenPalmRecognizer.preload()]).then((results) => {
    ui.startButton.disabled = false;
    const bodyModelReady = results[0].status === "fulfilled";
    const handModelReady = results[1].status === "fulfilled";
    if (bodyModelReady && handModelReady) {
      ui.modelReadiness.hidden = true;
    } else {
      ui.modelReadiness.textContent = AppLanguage.text("인식 도구를 미리 불러오지 못했어요. 시작하면 다시 시도할게요.");
    }
  });
  document.getElementById("restart-button").addEventListener("click", startSession);
  ui.pauseButton.addEventListener("click", () => togglePause());
  ui.endButton.addEventListener("click", endSession);
  ui.skeletonToggle.addEventListener("change", (event) => {
    skeletonVisible = event.target.checked;
  });
  window.addEventListener("resize", () => {
    if (reportData && !ui.report.hidden) {
      renderTimelineTrack(
        document.getElementById("report-timeline-track"),
        document.getElementById("report-time-start"),
        document.getElementById("report-time-end"),
        document.getElementById("report-timeline-empty"),
        reportData,
        false
      );
    }
  });
}

function draw() {
  clear();
  if (analyzer) analyzer.expireStaleResult();
  const videoElement = cameraVideo && (cameraVideo.elt || cameraVideo);
  if (videoElement instanceof HTMLVideoElement
    && videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    const pose = analyzer ? analyzer.latestPose : null;
    const visiblePointCount = pose && Array.isArray(pose.keypoints)
      ? pose.keypoints.filter(isVisiblePoint).length
      : 0;
    if (skeletonVisible && pose) {
      drawPose(pose);
    }
    const hasAnalysisPoints = analyzer
      && pose
      && analyzer.getFeatures(pose);
    if (!hasAnalysisPoints) drawDetectionHint(visiblePointCount);
  }
  if (sessionStarted) renderStudy();
  Companion.observe();
  updateStudyCountdown(performance.now());
  updatePalmGesture(performance.now());
}

function drawPose(pose) {
  const points = pose.keypoints || [];
  const connections = analyzer ? analyzer.connections : [];
  const pointVisible = isVisiblePoint;
  const videoElement = cameraVideo.elt || cameraVideo;
  const sourceWidth = analyzer ? analyzer.videoWidth : videoElement.videoWidth;
  const sourceHeight = analyzer ? analyzer.videoHeight : videoElement.videoHeight;
  const canvasPoint = (point) => ({
    x: width - point.x * width / Math.max(1, sourceWidth),
    y: point.y * height / Math.max(1, sourceHeight)
  });
  const headPoints = [
    points.find((point) => point.name === "nose") || points[0],
    points.find((point) => point.name === "left_eye") || points[1],
    points.find((point) => point.name === "right_eye") || points[2],
    points.find((point) => point.name === "left_ear") || points[3],
    points.find((point) => point.name === "right_ear") || points[4]
  ].filter(pointVisible);
  const shoulders = [
    points.find((point) => point.name === "left_shoulder") || points[5],
    points.find((point) => point.name === "right_shoulder") || points[6]
  ].filter(pointVisible);
  const hips = [
    points.find((point) => point.name === "left_hip") || points[11],
    points.find((point) => point.name === "right_hip") || points[12]
  ].filter(pointVisible);

  for (const [firstIndex, secondIndex] of connections) {
    const first = points[firstIndex];
    const second = points[secondIndex];
    if (!pointVisible(first) || !pointVisible(second)) continue;
    const a = canvasPoint(first);
    const b = canvasPoint(second);
    drawSkeletonSegment(a, b, segmentColor(firstIndex, secondIndex));
  }

  const shoulderCenter = shoulders.length
    ? midpoint(shoulders.map(canvasPoint))
    : null;
  const hipCenter = hips.length ? midpoint(hips.map(canvasPoint)) : null;
  const headCenter = headPoints.length
    ? midpoint(headPoints.map(canvasPoint))
    : null;
  if (headCenter && shoulderCenter) {
    drawSkeletonSegment(headCenter, shoulderCenter, BODY_COLORS.head);
  }
  if (shoulderCenter && hipCenter) {
    drawSkeletonSegment(shoulderCenter, hipCenter, BODY_COLORS.torso);
  }

  let visiblePointCount = 0;
  noStroke();
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (!pointVisible(point)) continue;
    visiblePointCount += 1;
    const position = canvasPoint(point);
    const importantPoint = [0, 5, 6, 11, 12].includes(index);
    const jointColor = jointColorFor(index);
    fill(jointColor[0], jointColor[1], jointColor[2], 195);
    circle(position.x, position.y, importantPoint ? 10 : 8);
  }

  return visiblePointCount;
}

function drawSkeletonSegment(start, end, rgb) {
  stroke(rgb[0], rgb[1], rgb[2], 185);
  strokeWeight(2);
  line(start.x, start.y, end.x, end.y);
}

function segmentColor(firstIndex, secondIndex) {
  const edge = [firstIndex, secondIndex].sort((a, b) => a - b).join("-");
  if (["0-1", "0-2", "1-3", "2-4"].includes(edge)) return BODY_COLORS.head;
  if (["5-7", "7-9"].includes(edge)) return BODY_COLORS.leftArm;
  if (["6-8", "8-10"].includes(edge)) return BODY_COLORS.rightArm;
  if (["11-13", "13-15"].includes(edge)) return BODY_COLORS.leftLeg;
  if (["12-14", "14-16"].includes(edge)) return BODY_COLORS.rightLeg;
  return BODY_COLORS.torso;
}

function jointColorFor(index) {
  if (index <= 4) return BODY_COLORS.head;
  if ([5, 7, 9].includes(index)) return BODY_COLORS.leftArm;
  if ([6, 8, 10].includes(index)) return BODY_COLORS.rightArm;
  if ([13, 15].includes(index)) return BODY_COLORS.leftLeg;
  if ([14, 16].includes(index)) return BODY_COLORS.rightLeg;
  return BODY_COLORS.torso;
}

function isVisiblePoint(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  const confidence = point && Number.isFinite(point.confidence)
    ? point.confidence
    : point && Number.isFinite(point.score)
      ? point.score
      : 1;
  return Boolean(point && confidence >= VISIBLE_POINT_THRESHOLD);
}

function midpoint(points) {
  return points.reduce((center, point) => ({
    x: center.x + point.x / points.length,
    y: center.y + point.y / points.length
  }), { x: 0, y: 0 });
}

function drawDetectionHint(visiblePointCount) {
  const message = AppLanguage.get() === "zh"
    ? visiblePointCount ? "请让头部和肩膀进入画面。" : "坐到摄像头前即可开始人体识别。"
    : visiblePointCount ? "머리와 어깨를 화면 안에 보여 주세요" : "카메라 앞에 앉으면 신체 인식이 시작돼요";
  push();
  noStroke();
  fill(24, 35, 29, 195);
  rect(14, height - 48, Math.min(width - 28, 330), 34, 9);
  fill(255);
  textSize(12);
  textAlign(LEFT, CENTER);
  text(message, 25, height - 31);
  pop();
}

async function startSession() {
  recorder = new SessionRecorder();
  sessionStarted = false;
  gestureReady = false;
  gestureUnavailable = false;
  resetPalmGesture();
  chartUpdatedAt = 0;
  studyRenderedAt = 0;
  ui.startButton.disabled = true;
  ui.welcomeError.hidden = true;
  ui.studyError.hidden = true;
  ui.welcome.hidden = true;
  ui.report.hidden = true;
  reportData = null;
  ui.study.hidden = false;
  ui.durationSelects.forEach((select) => { select.value = "0"; });
  selectedStudyDurationMs = 0;
  studyTargetElapsedMs = selectedStudyDurationMs;
  timeUpPromptOpen = false;
  reportFullVisible = false;
  updateStudyCountdown.lastUpdatedAt = 0;
  if (ui.timeUpDialog.open) ui.timeUpDialog.close();
  updateCountdownDisplay(selectedStudyDurationMs);
  ui.cameraStatus.textContent = "카메라 연결 중";
  ui.analysisStatus.textContent = "카메라와 자세 분석을 준비하고 있어요.";
  ui.currentState.textContent = "카메라 연결 중";
  ui.stateDuration.textContent = "--:--";
  ui.stateMessage.textContent = "카메라에 머리와 어깨가 들어오면 바로 인식해요.";
  ui.cameraPlaceholder.hidden = false;
  ui.keypointCount.textContent = "인식 지점 0/17";
  ui.pauseButton.disabled = true;
  ui.pauseButton.textContent = "기록 일시정지";
  ui.endButton.disabled = true;
  latestSnapshot = { kind: "loading", pose: null, baselineReady: false };
  updateMainChart(performance.now());
  Companion.lastState = null;
  Companion.hasWelcomed = false;
  Companion.warnedPosture = false;
  Companion.badPostureSince = null;
  Companion.lastReminderAt = -Infinity;
  Companion.awayAnnounced = false;

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("이 브라우저에서는 카메라를 사용할 수 없어요. HTTPS 또는 localhost에서 다시 열어 주세요.");
    }

    await openCameraCapture();

    cameraCanvas.elt.hidden = false;
    ui.cameraPlaceholder.hidden = true;
    setLocalizedText(ui.cameraStatus, "카메라 사용 중");
    setLocalizedText(ui.analysisStatus, "자세 분석기를 불러오고 있어요.");
    setLocalizedText(ui.currentState, "자세 분석 중");
    setLocalizedText(ui.stateMessage, "자세 분석기를 불러오고 있어요.");
    recorder.start();
    sessionStarted = true;
    Companion.beginSession();
    ui.pauseButton.disabled = false;
    ui.endButton.disabled = false;
    renderStudy();

    analyzer = new PoseAnalyzer(onPoseUpdate);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (!sessionStarted || !recorder.active) return;
    await analyzer.start(cameraVideo);
    if (!sessionStarted || !recorder.active) return;
    renderStudy();
    const recognizer = new OpenPalmRecognizer(onHandsUpdate, onHandPoseError);
    handRecognizer = recognizer;
    try {
      await recognizer.start(cameraVideo);
      if (!sessionStarted || !recorder.active || handRecognizer !== recognizer) {
        recognizer.stop();
        return;
      }
      gestureReady = true;
      renderStudy();
    } catch (error) {
      if (handRecognizer === recognizer) {
        handRecognizer = null;
        recognizer.stop();
      }
      if (!sessionStarted || !recorder.active) return;
      gestureUnavailable = true;
      ui.studyError.textContent = handPoseErrorMessage(error);
      ui.studyError.hidden = false;
      renderStudy();
    }
  } catch (error) {
    if (recorder.active) recorder.stop();
    sessionStarted = false;
    ui.pauseButton.disabled = true;
    ui.endButton.disabled = true;
    if (analyzer) analyzer.stop();
    stopCamera();
    Companion.exit();
    ui.study.hidden = true;
    ui.welcome.hidden = false;
    ui.startButton.disabled = false;
    ui.welcomeError.textContent = cameraErrorMessage(error);
    ui.welcomeError.hidden = false;
  }
}

async function openCameraCapture() {
  let timeoutId;
  let cancelled = false;
  try {
    cameraStream = await new Promise((resolve, reject) => {
      timeoutId = setTimeout(() => {
        cancelled = true;
        reject(new Error("카메라 연결 시간이 초과됐어요. 카메라 권한과 연결 상태를 확인해 주세요."));
      }, 15000);
      cameraVideo = createCapture(VIDEO, {
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      }, (stream) => {
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        clearTimeout(timeoutId);
        resolve(stream);
      });
      cameraVideo.parent("camera-stage");
      cameraVideo.addClass("camera-video-feed");
      cameraVideo.size(640, 480);
      cameraVideo.elt.muted = true;
      cameraVideo.elt.playsInline = true;
      cameraVideo.elt.setAttribute("aria-label", "실시간 카메라 영상");
    });
    await cameraVideo.elt.play();
  } finally {
    clearTimeout(timeoutId);
  }
}

function onPoseUpdate(snapshot) {
  latestSnapshot = snapshot;
  if (recorder.active && !recorder.paused) {
    recorder.observe(snapshot.kind);
  }
  updateAnalysisStatus(snapshot);
}

function updateAnalysisStatus(snapshot) {
  const visibleCount = snapshot.pose && Array.isArray(snapshot.pose.keypoints)
    ? snapshot.pose.keypoints.filter(isVisiblePoint).length
    : 0;
  setLocalizedText(ui.keypointCount, `인식 지점 ${visibleCount}/17`);
  if (visibleCount >= 2 && !snapshot.baselineReady) {
    setLocalizedText(ui.analysisStatus, "머리와 어깨를 감지해 자세를 기록하고 있어요. 개인 기준은 자동으로 다듬고 있어요.");
  } else if (snapshot.kind === "incomplete") {
    setLocalizedText(ui.analysisStatus, visibleCount
      ? "신체 지점을 일부 찾았어요. 머리와 어깨가 화면에 보이도록 위치를 조정해 주세요."
      : "머리와 어깨가 화면 안에 들어오도록 위치를 조정해 주세요.");
  } else if (snapshot.kind === "missing") {
    setLocalizedText(ui.analysisStatus, "머리와 어깨가 화면에 보이도록 카메라 위치를 조정해 주세요.");
  } else if (snapshot.kind === "loading") {
    setLocalizedText(ui.analysisStatus, "자세 분석기를 불러오고 있어요.");
  } else {
    setLocalizedText(ui.analysisStatus, "머리와 어깨의 위치를 따라 자세 변화를 분석하고 있어요.");
  }
}

function renderStudy(force = false) {
  if (!sessionStarted) return;
  const now = performance.now();
  if (!force && now - studyRenderedAt < 250) return;
  studyRenderedAt = now;
  const state = recorder.paused
    ? "paused"
    : recorder.currentState || latestSnapshot.kind;
  const stateInfo = STATE_INFO[state] || STATE_INFO.analysis;

  setTextIfChanged(ui.totalTime, formatDuration(recorder.elapsed(now)));
  setTextIfChanged(ui.awayCount, String(recorder.awayCount));
  setLocalizedText(ui.currentState, recorder.paused ? "기록 일시정지" : stateInfo.label);
  setTextIfChanged(ui.stateIcon, recorder.paused ? "Ⅱ" : stateInfo.icon);
  ui.stateIcon.classList.toggle("warning", state === "slouch" || state === "lie");
  setTextIfChanged(ui.stateDuration, recorder.paused
    ? formatDuration(recorder.pausedStateDurationMs)
    : recorder.currentState
      ? formatDuration(recorder.getCurrentStateDuration(now))
      : "--:--");
  setLocalizedText(ui.stateMessage, stateMessage(state, recorder.getCurrentStateDuration(now)));
  updateMainChart(now);
  setLocalizedText(ui.sessionHint, recorder.paused
    ? gestureStatusMessage("resume")
    : gestureStatusMessage("pause"));
}

function setTextIfChanged(element, value) {
  if (element && element.textContent !== value) element.textContent = value;
}

function setLocalizedText(element, koreanText) {
  setTextIfChanged(element, AppLanguage.text(koreanText));
}

function updateStudyCountdown(now = performance.now(), force = false) {
  if (!sessionStarted || !recorder.active || selectedStudyDurationMs <= 0) return;
  if (!force && now - (updateStudyCountdown.lastUpdatedAt || 0) < 250) return;
  updateStudyCountdown.lastUpdatedAt = now;
  const remaining = Math.max(0, studyTargetElapsedMs - recorder.elapsed(now));
  updateCountdownDisplay(remaining);
  if (remaining === 0 && !recorder.paused && !timeUpPromptOpen) openTimeUpPrompt();
}

function updateCountdownDisplay(remainingMs) {
  const text = selectedStudyDurationMs
    ? formatDuration(Math.ceil(Math.max(0, remainingMs) / 1000) * 1000)
    : AppLanguage.text("시간 제한 없음");
  setTextIfChanged(ui.studyCountdown, text);
  setTextIfChanged(ui.companionCountdown, text);
}

function refreshTimerLanguage() {
  setLocalizedText(document.getElementById("study-countdown-label"), "남은 시간");
  setLocalizedText(document.getElementById("companion-countdown-label"), "남은 시간");
  if (ui.timeUpContinue) setLocalizedText(ui.timeUpContinue, "계속 공부하기");
  if (ui.timeUpFinish) setLocalizedText(ui.timeUpFinish, "학습 마치기");
  if (ui.timeUpHint) setLocalizedText(ui.timeUpHint, "계속하면 선택한 시간만큼 더 공부해요.");
  if (timeUpPromptOpen && ui.timeUpMessage) {
    ui.timeUpMessage.textContent = Companion.lineAt("timeUp", Companion.currentLineIndex);
  }
  if (!selectedStudyDurationMs && ui.studyCountdown) updateCountdownDisplay(0);
}

function setDurationChoice(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return;
  const choice = Math.max(0, Math.floor(minutes));
  ui.durationSelects.forEach((select) => {
    if (select.value !== String(choice)) select.value = String(choice);
  });
  selectedStudyDurationMs = choice > 0 ? choice * 60 * 1000 : 0;
  studyTargetElapsedMs = selectedStudyDurationMs && sessionStarted && recorder.active
    ? recorder.elapsed() + selectedStudyDurationMs
    : selectedStudyDurationMs;
  updateStudyCountdown.lastUpdatedAt = 0;
  updateCountdownDisplay(selectedStudyDurationMs || 0);
  if (sessionStarted) updateStudyCountdown(performance.now(), true);
}

function openTimeUpPrompt() {
  if (!ui.timeUpDialog || ui.timeUpDialog.open) return;
  timeUpPromptOpen = true;
  if (!recorder.paused) recorder.pause();
  renderStudy(true);
  Companion.refreshControls();
  const line = Companion.line("timeUp");
  ui.timeUpMessage.textContent = line;
  refreshTimerLanguage();
  Companion.show("happy", line);
  ui.timeUpDialog.showModal();
}

function continueTimedStudy() {
  if (!timeUpPromptOpen || !recorder.active) return;
  ui.timeUpDialog.close();
  timeUpPromptOpen = false;
  studyTargetElapsedMs += selectedStudyDurationMs;
  recorder.resume();
  renderStudy(true);
  Companion.refreshControls();
  updateStudyCountdown(performance.now(), true);
}

function finishTimedStudy() {
  if (!timeUpPromptOpen) return;
  ui.timeUpDialog.close();
  timeUpPromptOpen = false;
  endSession();
}

function updateMainChart(now) {
  if (now - chartUpdatedAt < 250) return;
  chartUpdatedAt = now;
  const stats = recorder.getStats(now);
  const report = recorder.getReport(now, Date.now());
  const recognizedMs = REPORT_STATES.reduce((sum, state) => sum + stats[state], 0);
  const stateChanges = countStateChanges(report.segments);
  setTextIfChanged(ui.stateChangeCount, String(stateChanges));
  setLocalizedText(ui.studyChangeLabel, `${stateChanges}회 변화`);
  setTextIfChanged(ui.awayCount, String(report.awayCount));
  setLocalizedText(document.getElementById("chart-total"), recognizedMs
    ? `인식된 ${formatDuration(recognizedMs)} 기준`
    : "자세 기록이 생기면 비율을 표시해요");

  for (const state of REPORT_STATES) {
    const duration = stats[state];
    const percentage = recognizedMs ? Math.round(duration / recognizedMs * 100) : 0;
    setTextIfChanged(document.getElementById(`chart-${state}-time`), formatDuration(duration));
    setTextIfChanged(document.getElementById(`chart-${state}-percent`), `${percentage}%`);
    document.getElementById(`chart-${state}-bar`).style.width = `${percentage}%`;
  }
  renderTimelineTrack(
    ui.studyTimelineTrack,
    ui.studyTimeStart,
    ui.studyTimeEnd,
    ui.studyTimelineEmpty,
    report,
    true
  );
}

function stateMessage(state, duration) {
  if (state === "natural") return "지금의 기준 자세와 비슷해요. 그대로 기록하고 있어요.";
  if (state === "slouch" && duration >= 60000) return "몸을 조금 펴 볼까요?";
  if (state === "slouch") return "몸의 변화를 기록하고 있어요.";
  if (state === "lie" && duration >= 20000) return "잠깐 쉬거나 자세를 바꿔도 좋아요.";
  if (state === "lie") return "같은 자세가 이어지는지 조용히 살펴보고 있어요.";
  if (state === "away") return "화면에 사람이 없는 시간을 기록하고 있어요.";
  if (state === "incomplete" || state === "unknown") return "주요 지점을 찾지 못해 몸 상태를 판정하지 않았어요.";
  if (state === "paused") return "기록은 멈췄고 카메라는 종료할 때까지 연결되어 있어요.";
  if (state === "missing") return "사람이 감지되지 않으면 잠시 후 자리 비움으로 기록해요.";
  return "화면 안에 편하게 앉아 있으면 자동으로 몸의 기준을 살펴봐요.";
}

function togglePause(fromGesture = false) {
  if (!recorder.active) return;
  if (!fromGesture) {
    clearGestureHold();
    gestureLockedUntilRelease = latestOpenPalm;
  }
  if (recorder.paused) {
    recorder.resume();
    setLocalizedText(ui.pauseButton, "기록 일시정지");
  } else {
    recorder.pause();
    setLocalizedText(ui.pauseButton, "이어서 기록");
  }
  renderStudy(true);
  Companion.refreshControls();
}

function gestureStatusMessage(action) {
  if (gestureReady) {
    return action === "resume"
      ? "카메라 화면 위쪽 절반에 손바닥을 펴고 2초 유지하면 기록을 다시 시작해요."
      : "카메라 화면 위쪽 절반에 손바닥을 펴고 2초 유지하면 기록을 일시정지해요.";
  }
  if (gestureUnavailable) return "손바닥 인식을 사용할 수 없어요. 아래 버튼으로 기록을 조작해 주세요.";
  return "손바닥 인식기를 준비하고 있어요. 준비되면 2초 손바닥 제스처를 사용할 수 있어요.";
}

function onHandsUpdate(hands) {
  const now = performance.now();
  lastHandUpdateAt = now;
  latestHandsPresent = hands.length > 0;
  latestOpenPalm = hands.some((hand) =>
    OpenPalmRecognizer.isOpenPalm(hand, cameraFrameHeight())
  );

  if (latestOpenPalm) {
    lastOpenPalmAt = now;
    if (!sessionStarted || !recorder.active || !gestureReady || gestureLockedUntilRelease) return;
    if (gestureHoldStartedAt === null) {
      gestureHoldStartedAt = now;
      gestureAction = recorder.paused ? "resume" : "pause";
    }
    return;
  }

  if (latestHandsPresent) {
    clearGestureHold();
    gestureLockedUntilRelease = false;
  }
}

function onHandPoseError(error) {
  if (gestureUnavailable) return;
  gestureReady = false;
  gestureUnavailable = true;
  clearGestureHold();
  if (handRecognizer) {
    const failedRecognizer = handRecognizer;
    handRecognizer = null;
    failedRecognizer.stop();
  }
  if (sessionStarted && recorder.active) {
    ui.studyError.textContent = handPoseErrorMessage(error);
    ui.studyError.hidden = false;
    renderStudy();
  }
}

function handPoseErrorMessage(error) {
  const reason = error && error.message ? ` ${error.message}` : "";
  return `손바닥 인식을 시작하지 못했어요. 자세 기록은 계속되며 버튼으로 일시정지할 수 있어요.${reason}`;
}

function cameraFrameHeight() {
  const videoElement = cameraVideo && (cameraVideo.elt || cameraVideo);
  return videoElement && videoElement.videoHeight
    || cameraVideo && cameraVideo.height
    || 480;
}

function updatePalmGesture(now) {
  if (!sessionStarted || !recorder.active) {
    if (gestureHoldStartedAt !== null
      || gestureAction !== null
      || gestureLockedUntilRelease
      || latestHandsPresent
      || latestOpenPalm
      || !ui.gestureProgress.hidden) resetPalmGesture();
    return;
  }

  if (latestHandsPresent && !latestOpenPalm) {
    if (gestureHoldStartedAt !== null || gestureAction !== null) clearGestureHold();
    gestureLockedUntilRelease = false;
    return;
  }

  const observationIsFresh = now - lastHandUpdateAt <= HAND_LOSS_GRACE_MS;
  const palmIsHeld = (latestOpenPalm && observationIsFresh)
    || (!latestHandsPresent
      && now - lastOpenPalmAt <= HAND_LOSS_GRACE_MS
      && observationIsFresh);
  if (!palmIsHeld) {
    if (gestureHoldStartedAt !== null || gestureAction !== null) clearGestureHold();
    if (gestureLockedUntilRelease) gestureLockedUntilRelease = false;
    return;
  }

  if (gestureLockedUntilRelease || !gestureReady) {
    ui.gestureProgress.hidden = true;
    return;
  }
  if (gestureHoldStartedAt === null) {
    gestureHoldStartedAt = now;
    gestureAction = recorder.paused ? "resume" : "pause";
  }

  const elapsed = Math.max(0, now - gestureHoldStartedAt);
  if (elapsed < GESTURE_DELAY_MS) {
    ui.gestureProgress.hidden = true;
    return;
  }
  const progressElapsed = elapsed - GESTURE_DELAY_MS;
  const progress = Math.min(1, progressElapsed / GESTURE_PROGRESS_MS);
  ui.gestureProgress.dataset.action = gestureAction;
  ui.gestureProgressCircle.style.strokeDashoffset =
    String(GESTURE_RING_CIRCUMFERENCE * (1 - progress));
  ui.gestureProgressCountdown.textContent =
    ((GESTURE_PROGRESS_MS - progressElapsed) / 1000).toFixed(1);
  ui.gestureProgressTitle.textContent = gestureAction === "resume"
    ? "기록을 다시 시작해요"
    : "기록을 일시정지해요";
  ui.gestureProgress.hidden = false;

  if (elapsed < GESTURE_HOLD_MS) return;
  const action = gestureAction;
  gestureLockedUntilRelease = true;
  clearGestureHold();
  if ((action === "resume" && recorder.paused)
    || (action === "pause" && !recorder.paused)) {
    togglePause(true);
  }
}

function clearGestureHold() {
  const wasActive = gestureHoldStartedAt !== null
    || gestureAction !== null
    || ui.gestureProgress && !ui.gestureProgress.hidden;
  gestureHoldStartedAt = null;
  gestureAction = null;
  if (wasActive && ui.gestureProgress) {
    ui.gestureProgress.hidden = true;
    ui.gestureProgress.dataset.action = "";
    ui.gestureProgressCircle.style.strokeDashoffset = String(GESTURE_RING_CIRCUMFERENCE);
    ui.gestureProgressCountdown.textContent = (GESTURE_HOLD_MS / 1000).toFixed(1);
  }
}

function resetPalmGesture() {
  clearGestureHold();
  gestureLockedUntilRelease = false;
  latestHandsPresent = false;
  latestOpenPalm = false;
  lastHandUpdateAt = -Infinity;
  lastOpenPalmAt = -Infinity;
}

function stopHandRecognizer() {
  const recognizer = handRecognizer;
  handRecognizer = null;
  if (recognizer) recognizer.stop();
  gestureReady = false;
  resetPalmGesture();
}

function endSession() {
  if (!recorder.active) return;
  if (ui.timeUpDialog.open) ui.timeUpDialog.close();
  timeUpPromptOpen = false;
  reportFullVisible = false;
  const report = recorder.stop();
  sessionStarted = false;
  Companion.exit();
  if (analyzer) analyzer.stop();
  stopCamera();
  cameraCanvas.elt.hidden = true;
  ui.study.hidden = true;
  ui.report.hidden = false;
  const summaryLine = renderReport(report);
  Companion.showReportSummary(summaryLine);
}

function renderReport(report) {
  reportData = report;
  ui.reportCompanionScreen.hidden = reportFullVisible;
  ui.reportFullContent.hidden = !reportFullVisible;
  const summaryLine = Companion.summaryText({
    total: formatSpeechDuration(report.totalMs),
    paused: report.pausedMs ? formatSpeechDuration(report.pausedMs) : "",
    changes: countStateChanges(report.segments)
  });
  setTextIfChanged(ui.reportCompanionMessage, summaryLine);
  document.getElementById("report-total").textContent = formatDuration(report.totalMs);
  document.getElementById("report-date").textContent = new Date(report.startedAt).toLocaleString(AppLanguage.get() === "zh" ? "zh-CN" : "ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
  document.getElementById("recognized-total").textContent =
    `상태가 확인된 시간 ${formatDuration(report.recognizedMs)}`;
  document.getElementById("report-text").textContent = reportSummary(report);
  document.getElementById("report-change-count").textContent =
    String(countStateChanges(report.segments));
  document.getElementById("report-away-count").textContent = String(report.awayCount);

  const longestSegment = report.segments
    .filter((segment) => REPORT_STATES.includes(segment.state))
    .reduce((longest, segment) => segment.durationMs > (longest ? longest.durationMs : 0)
      ? segment
      : longest, null);
  document.getElementById("report-longest-state").textContent = longestSegment
    ? STATE_INFO[longestSegment.state].label
    : "기록 없음";
  document.getElementById("report-longest-duration").textContent = longestSegment
    ? formatDuration(longestSegment.durationMs)
    : "--:--";

  const statsContainer = document.getElementById("report-stats");
  statsContainer.replaceChildren();
  for (const state of REPORT_STATES) {
    const info = STATE_INFO[state];
    const milliseconds = report.stats[state];
    const percentage = report.recognizedMs ? Math.round(milliseconds / report.recognizedMs * 100) : 0;
    const card = document.createElement("article");
    card.className = "report-stat card";
    card.dataset.state = state;
    const top = document.createElement("div");
    top.className = "report-stat-top";
    const label = document.createElement("span");
    label.className = "report-stat-label";
    label.textContent = info.label;
    const percent = document.createElement("span");
    percent.className = "report-stat-percent";
    percent.textContent = `${percentage}%`;
    const duration = document.createElement("strong");
    duration.textContent = formatDuration(milliseconds);
    const progress = document.createElement("div");
    progress.className = "progress-track";
    progress.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.style.width = `${percentage}%`;
    top.append(label, percent);
    progress.appendChild(fill);
    card.append(top, duration, progress);
    statsContainer.appendChild(card);
  }

  renderPieChart(report);
  renderTrendChart(report);
  renderTimelineTrack(
    document.getElementById("report-timeline-track"),
    document.getElementById("report-time-start"),
    document.getElementById("report-time-end"),
    document.getElementById("report-timeline-empty"),
    report,
    false
  );
  renderTimelineList(report);
  return summaryLine;
}

function renderTimelineList(report) {
  const timeline = document.getElementById("timeline");
  timeline.replaceChildren();
  if (!report.segments.length) {
    const empty = document.createElement("li");
    empty.className = "empty-timeline";
    empty.textContent = "이번 학습에서 확정된 자세 변화가 아직 없어요. 감지된 기록이 쌓이면 여기에 표시돼요.";
    timeline.appendChild(empty);
    return;
  }

  for (const segment of report.segments) {
    const info = STATE_INFO[segment.state] || { label: "인식 대기", className: "unknown" };
    const item = document.createElement("li");
    item.className = "timeline-item";
    item.dataset.state = info.className;
    const start = new Date(segment.startedAt);
    const end = new Date(segment.endedAt);
    const dot = document.createElement("span");
    dot.className = "timeline-dot";
    dot.setAttribute("aria-hidden", "true");
    const time = document.createElement("span");
    time.className = "timeline-time";
    time.textContent = `${formatExactClock(start)}–${formatExactClock(end)}`;
    const label = document.createElement("span");
    label.className = "timeline-label";
    label.textContent = info.label;
    const duration = document.createElement("span");
    duration.className = "timeline-duration";
    duration.textContent = formatDuration(segment.durationMs);
    item.append(dot, time, label, duration);
    timeline.appendChild(item);
  }
}

function reportSummary(report) {
  if (report.totalMs < 1000) return "학습 시간이 너무 짧아 요약할 수 있는 기록이 없어요.";
  if (report.recognizedMs < 1000) {
    return `총 ${formatDuration(report.totalMs)} 공부했으며, 판정 가능한 몸 상태 기록은 없어요.`;
  }
  const dominantState = REPORT_STATES.reduce((dominant, state) =>
    report.stats[state] > report.stats[dominant] ? state : dominant, REPORT_STATES[0]);
  return `총 ${formatDuration(report.totalMs)} 공부했고, 가장 오래 기록된 상태는 ${STATE_INFO[dominantState].label} (${formatDuration(report.stats[dominantState])})예요. 몸 상태 변화 ${countStateChanges(report.segments)}회와 자리 비움 ${report.awayCount}회가 기록됐어요.`;
}

function countStateChanges(segments) {
  let previousState = null;
  let changes = 0;
  for (const segment of segments) {
    if (!REPORT_STATES.includes(segment.state)) {
      previousState = null;
      continue;
    }
    if (previousState && previousState !== segment.state) changes += 1;
    previousState = segment.state;
  }
  return changes;
}

function renderTimelineTrack(track, startLabel, endLabel, empty, report, isLive) {
  const startedAt = Number.isFinite(report.startedAt) ? report.startedAt : report.endedAt;
  const endedAt = Number.isFinite(report.endedAt) ? report.endedAt : Date.now();
  const wallDuration = Math.max(0, endedAt - startedAt);
  setTextIfChanged(startLabel, Number.isFinite(startedAt)
    ? `${AppLanguage.text("시작")} ${formatClock(new Date(startedAt))}`
    : "--:--");
  setTextIfChanged(endLabel, isLive
    ? `${AppLanguage.text(recorder.paused ? "일시정지" : "현재")} ${formatClock(new Date(endedAt))}`
    : Number.isFinite(endedAt)
      ? `${AppLanguage.text("종료")} ${formatClock(new Date(endedAt))}`
      : "--:--");

  const existingMarkers = new Map(
    Array.from(track.querySelectorAll(".timeline-segment"), (marker) => [marker.dataset.key, marker])
  );
  const trackRect = track.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const tooltipMaxWidth = Math.min(280, viewportWidth * 0.72);
  let visibleSegments = 0;
  if (wallDuration > 0) {
    for (const segment of report.segments) {
      const segmentStart = Number(segment.startedAt);
      const segmentEnd = Number(segment.endedAt);
      if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentEnd) || segmentEnd <= segmentStart) continue;

      const left = Math.max(0, Math.min(100, (segmentStart - startedAt) / wallDuration * 100));
      const right = Math.max(left, Math.min(100, (segmentEnd - startedAt) / wallDuration * 100));
      if (right <= left) continue;

      const info = STATE_INFO[segment.state] || STATE_INFO.analysis;
      const detail = `${info.label} · ${formatExactClock(new Date(segmentStart))}–${formatExactClock(new Date(segmentEnd))} · ${formatDuration(segment.durationMs)}`;
      const key = `${info.className}:${segmentStart}`;
      let marker = existingMarkers.get(key);
      if (marker) {
        existingMarkers.delete(key);
      } else {
        marker = document.createElement("button");
        marker.type = "button";
        marker.className = "timeline-segment";
        marker.dataset.key = key;
        track.appendChild(marker);
      }
      marker.dataset.state = info.className;
      marker.dataset.tooltip = detail;
      marker.style.left = `${left}%`;
      marker.style.width = `${right - left}%`;
      const markerCenter = trackRect.left + (left + right) / 200 * trackRect.width;
      marker.dataset.tooltipAlign = markerCenter < tooltipMaxWidth / 2 + 12
        ? "left"
        : markerCenter > viewportWidth - tooltipMaxWidth / 2 - 12
          ? "right"
          : "center";
      marker.title = detail;
      marker.setAttribute("aria-label", detail);
      visibleSegments += 1;
    }
  }
  for (const marker of existingMarkers.values()) marker.remove();
  const isEmpty = visibleSegments === 0;
  if (empty.hidden !== isEmpty) empty.hidden = isEmpty;
}

function renderPieChart(report) {
  const chart = document.getElementById("report-pie-chart");
  const legend = document.getElementById("report-pie-legend");
  chart.replaceChildren();
  legend.replaceChildren();

  if (report.recognizedMs > 0) {
    const svg = createSvgElement("svg", {
      viewBox: "0 0 180 180",
      role: "img",
      "aria-label": `인식된 몸 상태 ${formatDuration(report.recognizedMs)}의 비율`
    });
    const circumference = 2 * Math.PI * 58;
    svg.appendChild(createSvgElement("circle", {
      cx: "90",
      cy: "90",
      r: "58",
      fill: "none",
      stroke: "#edf0e9",
      "stroke-width": "24"
    }));
    const slices = createSvgElement("g", { transform: "rotate(-90 90 90)" });
    let offset = 0;
    for (const state of REPORT_STATES) {
      const value = report.stats[state];
      if (value <= 0) continue;
      const length = circumference * value / report.recognizedMs;
      const circle = createSvgElement("circle", {
        cx: "90",
        cy: "90",
        r: "58",
        fill: "none",
        stroke: STATE_COLORS[state],
        "stroke-width": "24",
        "stroke-dasharray": `${length} ${circumference - length}`,
        "stroke-dashoffset": String(-offset)
      });
      const title = createSvgElement("title");
      title.textContent = `${STATE_INFO[state].label}: ${formatDuration(value)}`;
      circle.appendChild(title);
      slices.appendChild(circle);
      offset += length;
    }
    svg.appendChild(slices);
    const centerDuration = createSvgElement("text", {
      x: "90",
      y: "87",
      class: "pie-total",
      "text-anchor": "middle"
    });
    centerDuration.textContent = formatDuration(report.recognizedMs);
    const centerLabel = createSvgElement("text", {
      x: "90",
      y: "106",
      class: "pie-caption",
      "text-anchor": "middle"
    });
    centerLabel.textContent = "인식 시간";
    svg.append(centerDuration, centerLabel);
    chart.appendChild(svg);
  } else {
    const message = document.createElement("p");
    message.className = "chart-empty";
    message.textContent = "몸 상태가 확인되면 비율을 표시해요.";
    chart.appendChild(message);
  }

  for (const state of REPORT_STATES) {
    const value = report.stats[state];
    const percentage = report.recognizedMs ? Math.round(value / report.recognizedMs * 100) : 0;
    const item = document.createElement("li");
    item.dataset.state = state;
    const name = document.createElement("span");
    name.className = "pie-legend-name";
    name.textContent = STATE_INFO[state].label;
    const total = document.createElement("span");
    total.className = "pie-legend-value";
    total.textContent = `${formatDuration(value)} · ${percentage}%`;
    item.append(name, total);
    legend.appendChild(item);
  }
}

function renderTrendChart(report) {
  const container = document.getElementById("report-trend-chart");
  container.replaceChildren();
  const startAt = report.startedAt;
  const endAt = report.endedAt;
  const wallDuration = Math.max(0, endAt - startAt);
  const bodySegments = report.segments.filter((segment) =>
    REPORT_STATES.includes(segment.state)
    && Number.isFinite(segment.startedAt)
    && Number.isFinite(segment.endedAt)
    && segment.endedAt > segment.startedAt
  );
  if (!wallDuration || !bodySegments.length) {
    const message = document.createElement("p");
    message.className = "chart-empty";
    message.textContent = "몸 상태 기록이 쌓이면 흐름을 표시해요.";
    container.appendChild(message);
    return;
  }

  const svg = createSvgElement("svg", {
    viewBox: "0 0 760 260",
    role: "img",
    "aria-label": "시간에 따른 몸 상태 변화"
  });
  const left = 150;
  const right = 744;
  const plotWidth = right - left;
  const yPositions = { natural: 48, slouch: 96, lie: 144, away: 192 };
  for (const state of REPORT_STATES) {
    const y = yPositions[state];
    const grid = createSvgElement("line", {
      x1: String(left),
      y1: String(y),
      x2: String(right),
      y2: String(y),
      stroke: "#e7e8df",
      "stroke-width": "1"
    });
    const label = createSvgElement("text", {
      x: "4",
      y: String(y + 4),
      class: "trend-label"
    });
    label.textContent = STATE_INFO[state].label;
    svg.append(grid, label);
  }

  let previous = null;
  for (const segment of report.segments) {
    if (!REPORT_STATES.includes(segment.state)) {
      previous = null;
      continue;
    }
    const segmentStart = Number(segment.startedAt);
    const segmentEnd = Number(segment.endedAt);
    if (!Number.isFinite(segmentStart) || !Number.isFinite(segmentEnd) || segmentEnd <= segmentStart) continue;
    const x1 = left + Math.max(0, Math.min(1, (segmentStart - startAt) / wallDuration)) * plotWidth;
    const x2 = left + Math.max(0, Math.min(1, (segmentEnd - startAt) / wallDuration)) * plotWidth;
    const y = yPositions[segment.state];
    const color = STATE_COLORS[segment.state];

    if (previous && Math.abs(segmentStart - previous.endedAt) < 1000) {
      svg.appendChild(createSvgElement("line", {
        x1: String(x1),
        y1: String(yPositions[previous.state]),
        x2: String(x1),
        y2: String(y),
        stroke: "#8e9990",
        "stroke-width": "2"
      }));
    }

    const line = createSvgElement("line", {
      x1: String(x1),
      y1: String(y),
      x2: String(x2),
      y2: String(y),
      stroke: color,
      "stroke-width": "4",
      "stroke-linecap": "round"
    });
    const title = createSvgElement("title");
    title.textContent = `${STATE_INFO[segment.state].label} · ${formatExactClock(new Date(segmentStart))}–${formatExactClock(new Date(segmentEnd))}`;
    line.appendChild(title);
    svg.appendChild(line);
    svg.appendChild(createSvgElement("circle", {
      cx: String(x2),
      cy: String(y),
      r: "4",
      fill: color
    }));
    previous = segment;
  }

  const axis = createSvgElement("line", {
    x1: String(left),
    y1: "220",
    x2: String(right),
    y2: "220",
    stroke: "#aeb7ad",
    "stroke-width": "1"
  });
  svg.appendChild(axis);
  [
    { x: left, time: startAt, anchor: "start" },
    { x: left + plotWidth / 2, time: startAt + wallDuration / 2, anchor: "middle" },
    { x: right, time: endAt, anchor: "end" }
  ].forEach(({ x, time, anchor }) => {
    const label = createSvgElement("text", {
      x: String(x),
      y: "246",
      class: "trend-time",
      "text-anchor": anchor
    });
    label.textContent = formatClock(new Date(time));
    svg.appendChild(label);
  });
  container.appendChild(svg);
}

function createSvgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [attribute, value] of Object.entries(attributes)) {
    element.setAttribute(attribute, value);
  }
  return element;
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function formatSpeechDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (AppLanguage.get() === "zh") {
    return [hours ? `${hours}小时` : "", minutes ? `${minutes}分钟` : "", !hours && !minutes && seconds ? `${seconds}秒` : ""]
      .filter(Boolean).join("") || "0秒";
  }
  return [hours ? `${hours}시간` : "", minutes ? `${minutes}분` : "", !hours && !minutes && seconds ? `${seconds}초` : ""]
    .filter(Boolean).join(" ") || "0초";
}

function formatClock(date) {
  return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatExactClock(date) {
  return date.toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

function cameraErrorMessage(error) {
  if (error && error.name === "NotAllowedError") {
    return "카메라 권한이 필요해요. 브라우저 주소창 옆에서 카메라 사용을 허용한 뒤 다시 시작해 주세요.";
  }
  if (error && error.name === "NotFoundError") {
    return "사용할 수 있는 카메라를 찾지 못했어요. 카메라가 연결되어 있는지 확인해 주세요.";
  }
  if (error && error.name === "NotReadableError") {
    return "카메라를 열 수 없어요. 다른 앱에서 카메라를 사용 중인지 확인한 뒤 다시 시도해 주세요.";
  }
  return error && error.message
    ? `카메라 또는 자세 분석을 시작하지 못했어요. ${error.message}`
    : "카메라 또는 자세 분석을 시작하지 못했어요. 페이지를 다시 열어 시도해 주세요.";
}

function stopCamera() {
  stopHandRecognizer();
  const videoElement = cameraVideo && (cameraVideo.elt || cameraVideo);
  const stream = cameraStream || (videoElement && videoElement.srcObject);
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
  }
  if (cameraVideo) {
    if (videoElement) videoElement.srcObject = null;
    if (typeof cameraVideo.remove === "function") cameraVideo.remove();
    cameraVideo = null;
  }
  cameraStream = null;
  analyzer = null;
  ui.cameraStatus.textContent = "카메라 종료";
}
