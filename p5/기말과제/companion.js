(function () {
  const REMINDER_AFTER_MS = 3 * 1000;
  const REMINDER_INTERVAL_MS = 30 * 1000;
  const AWAY_GREETING_AFTER_MS = 12 * 1000;
  const BUBBLE_MS = 5200;
  const MOOD_IMAGES = {
    idle: "nailong-everyday.png",
    posture: "nailong-posture.png",
    greeting: "nailong-hello.png",
    summary: "nailong-happy.png",
    happy: "nailong-happy.png",
    waiting: "nailong-everyday.png",
    resting: "nailong-everyday.png"
  };
  const LINES = {
    zh: {
      start: ["一起加油！我陪你～", "好啦，今天也一起慢慢来～", "我准备好啦，陪你开始今天的学习！"],
      reminder: ["坐舒服一点哦～", "要不要轻轻调整一下姿势？", "换个舒服的姿势，我们慢慢来～", "肩膀放松一点会更舒服哦～"],
      happy: ["好啦！继续加油！", "这样舒服多啦～做得好！", "嗯，这样好多了，我们继续吧～", "调整得真好，接着按自己的节奏来～"],
      away: ["我在这里等你哦～", "你慢慢来，我会在这里等你～", "休息一下也好，我陪你守着位置～"],
      back: ["回来啦！一起继续吧～", "欢迎回来，我一直在这儿陪你～", "回来就好，我们接着慢慢学～"],
      timeUp: ["这一段学习时间到啦！你已经很棒了，要继续一会儿吗？", "约好的学习时间完成啦，想再学一会儿，还是先休息呢？"],
      summary: ({ total, paused, changes }) => `今天我们一起学习了${total}${paused ? `，中间休息了${paused}` : "，中途没有暂停"}，还记录到 ${changes} 次身体状态变化。能坚持到这里真的很棒！先喝口水、放松一下吧，等你准备好我再陪你继续～`,
      pause: ["休息一下也很好～", "停下来喘口气也没关系。"], resume: ["我们继续吧～", "准备好了就接着来，我陪你～"], idle: ["陪你安静学习～", "我会安静地陪在旁边～"],
      pauseButton: "继续学习", resumeButton: "暂停学习", exit: "退出陪伴", voiceOn: "声音：开", voiceOff: "声音：关"
    },
    ko: {
      start: ["같이 힘내자! 내가 옆에 있을게~", "오늘도 우리 천천히 해보자~", "나 준비됐어! 오늘 공부도 같이 시작해볼까?"],
      reminder: ["조금 편하게 앉아 볼까?", "자세를 살짝 바꿔보면 어때?", "어깨 힘을 조금 빼면 더 편할 거야~", "편한 자세로 다시 앉아보자~"],
      happy: ["좋아! 계속 힘내자!", "훨씬 편해 보인다~ 잘했어!", "응, 이제 한결 편하겠다. 우리 계속하자~", "잘 조정했어! 네 속도로 이어가면 돼~"],
      away: ["여기서 기다리고 있을게~", "천천히 다녀와, 여기서 기다릴게~", "잠깐 쉬어도 좋아. 내가 여기 있을게~"],
      back: ["돌아왔네! 우리 다시 시작하자~", "어서 와, 계속 옆에 있을게~", "다시 왔구나! 천천히 이어가 보자~"],
      timeUp: ["이번 집중 시간이 끝났어! 여기까지 정말 잘했어. 조금 더 할까?", "정한 공부 시간이 다 됐어. 조금 더 할지, 여기서 쉴지 골라볼까?"],
      summary: ({ total, paused, changes }) => `오늘은 ${total} 동안 공부했고, ${paused ? `중간에 ${paused} 쉬었고` : "중간에 따로 쉬지 않고"} 몸 상태 변화는 ${changes}번 기록됐어. 여기까지 해낸 것만으로도 정말 멋져! 물 한 모금 마시고 푹 쉬자. 준비되면 다음에도 내가 곁에 있을게~`,
      pause: ["잠깐 쉬어도 괜찮아~", "잠깐 멈춰서 숨 돌려도 좋아~"], resume: ["우리 다시 시작하자~", "준비되면 천천히 이어가자~"], idle: ["조용히 곁에 있을게~", "옆에서 조용히 함께할게~"],
      pauseButton: "계속 공부하기", resumeButton: "공부 일시정지", exit: "동행 모드 나가기", voiceOn: "음성 켜짐", voiceOff: "음성 꺼짐"
    }
  };

  const Companion = {
    language: "ko", sound: true, entered: false, lastState: null, warnedPosture: false,
    badPostureSince: null, lastReminderAt: -Infinity, lineCounters: {}, currentLineIndex: 0,
    awayAnnounced: false, bubbleTimer: null, voice: null,
    init() {
      this.root = document.getElementById("companion");
      this.character = document.getElementById("companion-character");
      this.timeUpCharacter = document.getElementById("time-up-character");
      this.reportCharacter = document.getElementById("report-nailong-character");
      this.reportMessage = document.getElementById("report-companion-message");
      this.bubble = document.getElementById("companion-bubble");
      this.mini = document.getElementById("mini-companion");
      this.miniCharacter = document.getElementById("mini-companion-character");
      document.querySelectorAll(".nailong-image").forEach((image) => {
        image.addEventListener("error", () => { image.src = image.dataset.still; }, { once: true });
      });
      this.miniBubble = document.getElementById("mini-companion-bubble");
      this.time = document.getElementById("companion-time");
      document.getElementById("companion-open").addEventListener("click", () => this.enter());
      document.getElementById("companion-exit").addEventListener("click", () => this.exit());
      document.getElementById("companion-pause").addEventListener("click", () => window.togglePause());
      document.getElementById("time-up-continue").addEventListener("click", () => window.continueTimedStudy());
      document.getElementById("time-up-finish").addEventListener("click", () => window.finishTimedStudy());
      document.getElementById("voice-toggle").addEventListener("click", (event) => {
        this.sound = !this.sound;
        if (!this.sound && "speechSynthesis" in window) window.speechSynthesis.cancel();
        event.currentTarget.setAttribute("aria-pressed", String(this.sound));
        event.currentTarget.textContent = this.sound ? this.words().voiceOn : this.words().voiceOff;
        if (this.sound && "speechSynthesis" in window) window.speechSynthesis.getVoices();
      });
      this.refreshControls();
    },
    words() { this.language = window.AppLanguage ? AppLanguage.get() : this.language; return LINES[this.language]; },
    lineAt(key, index = 0) {
      const value = this.words()[key];
      return Array.isArray(value) ? value[index % value.length] : value;
    },
    line(key) {
      const value = this.words()[key];
      if (!Array.isArray(value)) return value;
      const index = this.lineCounters[key] || 0;
      this.lineCounters[key] = index + 1;
      return this.lineAt(key, index);
    },
    setMood(mood, force = false) {
      const imageSource = MOOD_IMAGES[mood] || MOOD_IMAGES.idle;
      for (const character of [this.character, this.miniCharacter, this.timeUpCharacter, this.reportCharacter]) {
        if (force || character.dataset.mood !== mood) {
          character.dataset.mood = mood;
        }
        const image = character.querySelector(".nailong-image");
        if (image && image.getAttribute("src") !== imageSource) image.src = imageSource;
      }
    },
    summaryText(metrics) {
      return this.words().summary(metrics);
    },
    showReportSummary(line) {
      this.reportMessage.textContent = line;
      this.setMood("summary", true);
      if (this.sound) this.say(line);
    },
    languageChanged() {
      this.language = window.AppLanguage ? AppLanguage.get() : "ko";
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      if (this.currentLineKey) {
        const line = this.lineAt(this.currentLineKey, this.currentLineIndex);
        if (this.bubble && this.bubble.classList.contains("visible")) this.bubble.textContent = line;
        if (this.miniBubble && this.miniBubble.classList.contains("visible")) this.miniBubble.textContent = line;
      }
      for (const character of [this.character, this.miniCharacter, this.timeUpCharacter, this.reportCharacter]) {
        character.setAttribute("aria-label", this.language === "zh" ? "奶龙" : "나이룽");
      }
      if (window.isTimeUpDialogOpen && window.isTimeUpDialogOpen()) {
        document.getElementById("time-up-message").textContent = this.lineAt("timeUp", this.currentLineIndex);
      }
      this.root.setAttribute("aria-label", this.language === "zh" ? "陪伴模式" : "동행 모드");
      this.refreshControls();
    },
    refreshControls() {
      const study = window.getStudyState ? window.getStudyState() : null;
      const paused = study && study.recorder.paused;
      const pause = document.getElementById("companion-pause");
      const exit = document.getElementById("companion-exit");
      const voice = document.getElementById("voice-toggle");
      if (!pause) return;
      const pauseText = paused ? this.words().pauseButton : this.words().resumeButton;
      const exitText = this.words().exit;
      const voiceText = this.sound ? this.words().voiceOn : this.words().voiceOff;
      if (pause.textContent !== pauseText) pause.textContent = pauseText;
      if (exit.textContent !== exitText) exit.textContent = exitText;
      if (voice.textContent !== voiceText) voice.textContent = voiceText;
      this.lastPaused = paused;
    },
    enter() {
      if (!window.getStudyState || !window.getStudyState().sessionStarted) return;
      this.root.hidden = false;
      this.entered = true;
      this.mini.hidden = true;
      this.miniBubble.classList.remove("visible");
      this.refreshControls();
      if (!this.hasWelcomed) {
        this.hasWelcomed = true;
        this.show("greeting", this.line("start"));
      }
    },
    beginSession() {
      this.root.hidden = true;
      this.entered = false;
      this.mini.hidden = false;
      this.hasWelcomed = true;
      this.refreshControls();
      this.show("greeting", this.line("start"));
    },
    unlockAudio() {
      if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
    },
    exit() {
      this.root.hidden = true;
      this.entered = false;
      this.mini.hidden = !this.getSessionActive();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    },
    show(mood, line, speak = true) {
      this.setMood(mood, true);
      if (line) {
        this.currentLineKey = null;
        this.currentLineIndex = 0;
        for (const [key, value] of Object.entries(this.words())) {
          if (Array.isArray(value)) {
            const index = value.indexOf(line);
            if (index >= 0) {
              this.currentLineKey = key;
              this.currentLineIndex = index;
              break;
            }
          } else if (value === line) {
            this.currentLineKey = key;
            break;
          }
        }
        const bubble = this.entered ? this.bubble : this.miniBubble;
        bubble.textContent = line;
        bubble.classList.add("visible");
        clearTimeout(this.bubbleTimer);
        this.bubbleTimer = setTimeout(() => {
          this.bubble.classList.remove("visible");
          this.miniBubble.classList.remove("visible");
        }, BUBBLE_MS);
        if (speak && this.getSessionActive()) this.say(line);
      }
      if (["greeting", "happy", "reminder"].includes(mood)) {
        clearTimeout(this.moodTimer);
        this.moodTimer = setTimeout(() => {
          if (this.character.dataset.mood === mood || this.miniCharacter.dataset.mood === mood) {
            const stillPoorPosture = this.lastState === "slouch" || this.lastState === "lie";
            this.setMood(stillPoorPosture ? "posture" : "idle");
          }
        }, 1700);
      }
    },
    say(line) {
      if (!this.sound || !("speechSynthesis" in window) || !window.SpeechSynthesisUtterance) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(line);
      utterance.lang = this.language === "zh" ? "zh-CN" : "ko-KR";
      utterance.volume = 0.82;
      utterance.rate = 0.96;
      utterance.pitch = 1.12;
      const prefix = this.language === "zh" ? "zh" : "ko";
      const voices = window.speechSynthesis.getVoices().filter((candidate) => candidate.lang.toLowerCase().startsWith(prefix));
      const voice = voices.find((candidate) => /natural|neural|online|premium/i.test(candidate.name))
        || voices.find((candidate) => /female|woman|여성|女/i.test(candidate.name))
        || voices[0];
      if (voice) utterance.voice = voice;
      window.speechSynthesis.speak(utterance);
    },
    observe() {
      const study = window.getStudyState ? window.getStudyState() : null;
      if (!study || !study.sessionStarted || !study.recorder.active) return;
      const recorder = study.recorder;
      const state = recorder.paused ? "paused" : recorder.currentState;
      const now = performance.now();
      if (this.mini.hidden !== this.entered) this.mini.hidden = this.entered;
      if (this.entered) {
        const timeText = this.format(recorder.elapsed(now));
        if (this.time.textContent !== timeText) this.time.textContent = timeText;
      }
      if (this.lastPaused !== recorder.paused) this.refreshControls();
      if (recorder.paused) {
        if (this.lastState !== "paused") this.setMood("resting", true);
        this.lastState = "paused";
        this.badPostureSince = null;
        this.lastReminderAt = -Infinity;
        this.warnedPosture = false;
        return;
      }
      if (this.character.dataset.mood === "resting") this.setMood("idle");
      if (!state) return;
      const isPoorPosture = state === "slouch" || state === "lie";
      const wasPoorPosture = this.lastState === "slouch" || this.lastState === "lie";
      if (state !== this.lastState) {
        const previous = this.lastState;
        this.lastState = state;
        if (state === "away") {
          this.awayAnnounced = false;
          this.awaySince = now;
        } else if (previous === "away" && state !== "away") {
          this.awayAnnounced = false;
          this.show("greeting", this.line("back"));
        }
        if (isPoorPosture && !wasPoorPosture) {
          this.badPostureSince = now;
          this.lastReminderAt = -Infinity;
          this.warnedPosture = false;
          this.setMood("posture", true);
        } else if (!isPoorPosture && wasPoorPosture) {
          if (state === "natural" && this.warnedPosture) {
            this.show("happy", this.line("happy"));
          } else if (state === "natural") {
            this.setMood("idle", true);
          }
          this.badPostureSince = null;
          this.lastReminderAt = -Infinity;
          this.warnedPosture = false;
        }
        if (["unknown", "analysis", "paused", "away"].includes(state)) {
          this.badPostureSince = null;
          this.lastReminderAt = -Infinity;
          this.warnedPosture = false;
          if (["unknown", "analysis"].includes(state) && ["posture", "reminder"].includes(this.character.dataset.mood)) {
            this.setMood("idle");
          }
        }
      }
      if (isPoorPosture && !recorder.paused) {
        if (this.badPostureSince === null) this.badPostureSince = now;
        const duration = now - this.badPostureSince;
        if (duration >= REMINDER_AFTER_MS && now - this.lastReminderAt >= REMINDER_INTERVAL_MS) {
          this.warnedPosture = true;
          this.lastReminderAt = now;
          this.show("reminder", this.line("reminder"));
        }
      }
      if (state === "away") {
        this.setMood("waiting");
        if (!this.awayAnnounced && now - this.awaySince >= AWAY_GREETING_AFTER_MS) {
          this.awayAnnounced = true;
          this.show("waiting", this.line("away"));
        }
      } else if (state === "natural" && this.character.dataset.mood === "waiting") {
        this.setMood("idle");
      }
    },
    getSessionActive() {
      const study = window.getStudyState ? window.getStudyState() : null;
      return !!(study && study.sessionStarted && study.recorder.active);
    },
    format(ms) {
      const seconds = Math.floor(ms / 1000);
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.floor((seconds % 3600) / 60);
      const rest = seconds % 60;
      return hours ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
    }
  };
  window.Companion = Companion;
})();
