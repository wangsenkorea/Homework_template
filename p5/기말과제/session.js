(function () {
  const CONFIRMATION_MS = {
    // Require a brief stable classification before changing the recorded state.
    // This smooths frame-to-frame MoveNet jitter without delaying recognition
    // enough to affect normal posture feedback.
    natural: 650,
    slouch: 650,
    lie: 650,
    away: 2000,
    unknown: 1800,
    analysis: 0
  };

  const BODY_STATES = ["natural", "slouch", "lie", "away"];

  class SessionRecorder {
    constructor() {
      this.reset();
    }

    reset() {
      this.active = false;
      this.paused = false;
      this.startedAt = null;
      this.endedAt = null;
      this.activeSince = null;
      this.activeElapsedBeforePause = 0;
      this.currentState = null;
      this.currentStateSince = null;
      this.currentStateWallSince = null;
      this.currentStateAccumulatedMs = 0;
      this.pausedStateDurationMs = 0;
      this.pauseStartedAt = null;
      this.pauseWallStartedAt = null;
      this.pendingState = null;
      this.pendingSince = null;
      this.pendingWallSince = null;
      this.segments = [];
      this.awayCount = 0;
    }

    start(now = performance.now(), wallNow = Date.now()) {
      this.reset();
      this.active = true;
      this.startedAt = wallNow;
      this.activeSince = now;
    }

    elapsed(now = performance.now()) {
      if (!this.activeSince) return this.activeElapsedBeforePause;
      return this.activeElapsedBeforePause + Math.max(0, now - this.activeSince);
    }

    observe(kind, now = performance.now(), wallNow = Date.now()) {
      if (!this.active || this.paused) return;
      const state = kind === "missing"
        ? "away"
        : kind === "incomplete"
          ? "unknown"
          : kind === "calibrating" || kind === "loading"
            ? "analysis"
            : kind;
      const delay = CONFIRMATION_MS[state];
      if (delay === undefined) return;

      if (state === this.currentState) {
        this.pendingState = null;
        this.pendingSince = null;
        this.pendingWallSince = null;
        return;
      }

      if (state !== this.pendingState) {
        this.pendingState = state;
        this.pendingSince = now;
        this.pendingWallSince = wallNow;
      }

      if (now - this.pendingSince < delay) return;
      this.transition(state, this.pendingSince, this.pendingWallSince);
    }

    transition(nextState, at, wallAt) {
      if (this.currentState) {
        this.closeSegment(at, wallAt);
      }
      if (nextState === "away" && this.currentState !== "away") this.awayCount += 1;
      this.currentState = nextState;
      this.currentStateSince = at;
      this.currentStateWallSince = wallAt;
      this.currentStateAccumulatedMs = 0;
      this.pendingState = null;
      this.pendingSince = null;
      this.pendingWallSince = null;
    }

    closeSegment(endAt, wallEnd) {
      const duration = this.currentStateAccumulatedMs + Math.max(0, endAt - this.currentStateSince);
      if (duration > 0) {
        this.segments.push({
          state: this.currentState,
          startedAt: this.currentStateWallSince,
          endedAt: wallEnd,
          durationMs: duration
        });
      }
    }

    pause(now = performance.now(), wallNow = Date.now()) {
      if (!this.active || this.paused) return;
      this.activeElapsedBeforePause = this.elapsed(now);
      if (this.currentState) {
        this.pausedStateDurationMs = this.getCurrentStateDuration(now);
        this.closeSegment(now, wallNow);
      }
      this.pauseStartedAt = now;
      this.pauseWallStartedAt = wallNow;
      this.currentState = null;
      this.currentStateSince = null;
      this.currentStateWallSince = null;
      this.pendingState = null;
      this.pendingSince = null;
      this.pendingWallSince = null;
      this.activeSince = null;
      this.paused = true;
    }

    resume(now = performance.now(), wallNow = Date.now()) {
      if (!this.active || !this.paused) return;
      this.closePauseSegment(now, wallNow);
      this.paused = false;
      this.activeSince = now;
      this.currentStateAccumulatedMs = 0;
      this.pausedStateDurationMs = 0;
    }

    stop(now = performance.now(), wallNow = Date.now()) {
      if (!this.active) return this.getReport(now, wallNow);
      if (this.paused) {
        this.closePauseSegment(now, wallNow);
      } else {
        if (this.currentState) this.closeSegment(now, wallNow);
        this.activeElapsedBeforePause = this.elapsed(now);
      }
      this.active = false;
      this.paused = false;
      this.activeSince = null;
      this.currentState = null;
      this.currentStateSince = null;
      this.currentStateWallSince = null;
      this.pendingState = null;
      this.endedAt = wallNow;
      return this.getReport(now, wallNow);
    }

    closePauseSegment(endAt, wallEnd) {
      if (this.pauseStartedAt === null || this.pauseWallStartedAt === null) return;
      this.segments.push({
        state: "paused",
        startedAt: this.pauseWallStartedAt,
        endedAt: wallEnd,
        durationMs: Math.max(0, endAt - this.pauseStartedAt)
      });
      this.pauseStartedAt = null;
      this.pauseWallStartedAt = null;
    }

    getCurrentStateDuration(now = performance.now()) {
      if (!this.currentState || this.paused) return this.currentStateAccumulatedMs;
      return this.currentStateAccumulatedMs + Math.max(0, now - this.currentStateSince);
    }

    getStats(now = performance.now()) {
      const stats = { natural: 0, slouch: 0, lie: 0, away: 0, unknown: 0, analysis: 0, paused: 0 };
      for (const segment of this.segments) {
        if (Object.prototype.hasOwnProperty.call(stats, segment.state)) {
          stats[segment.state] += segment.durationMs;
        }
      }
      if (this.currentState && Object.prototype.hasOwnProperty.call(stats, this.currentState)) {
        stats[this.currentState] += this.getCurrentStateDuration(now);
      }
      if (this.paused && this.pauseStartedAt !== null) {
        stats.paused += Math.max(0, now - this.pauseStartedAt);
      }
      return stats;
    }

    getReport(now = performance.now(), wallNow = Date.now()) {
      const stats = this.getStats(now);
      const recognizedMs = BODY_STATES.reduce((sum, state) => sum + stats[state], 0);
      const endedAt = this.endedAt === null ? wallNow : this.endedAt;
      const segments = this.segments.slice();
      if (this.currentState && !this.paused) {
        const durationMs = this.getCurrentStateDuration(now);
        if (durationMs > 0) {
          segments.push({
            state: this.currentState,
            startedAt: this.currentStateWallSince,
            endedAt,
            durationMs
          });
        }
      }
      if (this.paused && this.pauseStartedAt !== null && this.pauseWallStartedAt !== null) {
        segments.push({
          state: "paused",
          startedAt: this.pauseWallStartedAt,
          endedAt,
          durationMs: Math.max(0, now - this.pauseStartedAt)
        });
      }
      return {
        startedAt: this.startedAt,
        endedAt,
        wallElapsedMs: this.startedAt === null ? 0 : Math.max(0, endedAt - this.startedAt),
        totalMs: this.elapsed(now),
        recognizedMs,
        pausedMs: stats.paused,
        stats,
        awayCount: this.awayCount,
        segments
      };
    }
  }

  window.SessionRecorder = SessionRecorder;
})();
