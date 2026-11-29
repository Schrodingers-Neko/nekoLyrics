export interface ClockSample {
    positionMs: number;
    durationMs: number;
    playing: boolean;
    playbackRate: number;
    sampledAtUnixMs?: number;
}

export interface TimestampSource {
    sampledAtUnixMs?: number;
    timestamp?: number | string;
    timestampEpochMicros?: number;
}

export function parseSampledAtUnixMs(raw: TimestampSource): number | undefined {
    if (typeof raw.sampledAtUnixMs === "number" && Number.isFinite(raw.sampledAtUnixMs)) {
        return raw.sampledAtUnixMs;
    }
    if (typeof raw.timestampEpochMicros === "number" && Number.isFinite(raw.timestampEpochMicros)) {
        return raw.timestampEpochMicros / 1000;
    }
    if (typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp)) {
        return raw.timestamp * 1000;
    }
    if (typeof raw.timestamp === "string" && raw.timestamp.trim().length > 0) {
        const parsed = Date.parse(raw.timestamp);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

export class PlaybackClock {
    private anchorMs = 0;
    private anchorPerfMs = 0;
    private durationMs = 0;
    private rate = 0;
    private running = false;

    constructor(
        private readonly perfNow: () => number = () => performance.now(),
        private readonly wallNow: () => number = () => Date.now()
    ) {}

    public update(sample: ClockSample): void {
        const rate = sample.playing && Number.isFinite(sample.playbackRate) && sample.playbackRate > 0
            ? sample.playbackRate
            : (sample.playing ? 1 : 0);

        let position = Number.isFinite(sample.positionMs) ? Math.max(0, sample.positionMs) : 0;
        if (sample.playing && typeof sample.sampledAtUnixMs === "number" && sample.sampledAtUnixMs > 0) {
            const sampleAge = this.wallNow() - sample.sampledAtUnixMs;
            if (sampleAge > 0 && sampleAge < 30_000) {
                position += sampleAge * rate;
            }
        }

        this.durationMs = Number.isFinite(sample.durationMs) && sample.durationMs > 0 ? sample.durationMs : 0;
        this.anchorMs = this.durationMs > 0 ? Math.min(position, this.durationMs) : position;
        this.anchorPerfMs = this.perfNow();
        this.rate = rate;
        this.running = sample.playing;
    }

    public getPositionMs(offsetMs = 0): number {
        let base = this.anchorMs;
        if (this.running && this.anchorPerfMs > 0) {
            const elapsed = Math.max(0, this.perfNow() - this.anchorPerfMs);
            base = this.anchorMs + elapsed * this.rate;
            if (this.durationMs > 0) {
                base = Math.min(base, this.durationMs);
            }
        }
        return Math.max(0, base + offsetMs);
    }

    public isPlaying(): boolean {
        return this.running;
    }

    public reset(): void {
        this.anchorMs = 0;
        this.anchorPerfMs = 0;
        this.durationMs = 0;
        this.rate = 0;
        this.running = false;
    }
}
