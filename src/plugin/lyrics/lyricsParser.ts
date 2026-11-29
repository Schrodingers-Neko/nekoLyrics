export interface LrcLine {
    timeMs: number;
    text: string;
}

export interface ParsedLrc {
    lines: LrcLine[];
    tagOffsetMs: number;
}

export interface LyricLookupResult {
    current: string;
    next: string;
    index: number;
}

const TIME_TAG_GLOBAL_REGEX = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const OFFSET_TAG_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

export function unescapeHtml(input: string): string {
    if (!input) return "";
    const entities: Record<string, string> = {
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": "\"",
        "&#39;": "'",
        "&#x27;": "'"
    };
    return input.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m) => entities[m] ?? m);
}

export function parseLrc(rawLrc: string): ParsedLrc {
    const lines: LrcLine[] = [];
    let tagOffsetMs = 0;

    if (!rawLrc) {
        return { lines, tagOffsetMs };
    }

    const rawLines = rawLrc.split(/\r?\n/);
    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;

        const offsetMatch = OFFSET_TAG_REGEX.exec(trimmed);
        if (offsetMatch && offsetMatch[1]) {
            const parsedOffset = Number.parseInt(offsetMatch[1], 10);
            if (Number.isFinite(parsedOffset)) {
                tagOffsetMs = parsedOffset;
            }
            continue;
        }

        const timestamps: number[] = [];
        TIME_TAG_GLOBAL_REGEX.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = TIME_TAG_GLOBAL_REGEX.exec(trimmed)) !== null) {
            const mins = Number.parseInt(match[1] ?? "0", 10);
            const secs = Number.parseInt(match[2] ?? "0", 10);
            const msPart = match[3] ?? "0";
            const ms = Number.parseInt(msPart.padEnd(3, "0").slice(0, 3), 10);
            timestamps.push(mins * 60_000 + secs * 1000 + ms);
        }

        if (timestamps.length === 0) continue;

        const text = unescapeHtml(trimmed.replace(/\[[^\]]*\]/g, "")).trim();
        if (!text) continue;

        for (const timeMs of timestamps) {
            lines.push({ timeMs, text });
        }
    }

    lines.sort((a, b) => a.timeMs - b.timeMs);
    return { lines, tagOffsetMs };
}

export function isValidTimedLyric(rawLrc: string | null | undefined, minLines = 3): boolean {
    if (typeof rawLrc !== "string" || !rawLrc.trim()) return false;
    const parsed = parseLrc(rawLrc);
    return parsed.lines.length >= minLines;
}

export function lookupLyrics(
    parsed: ParsedLrc | null,
    timeMs: number,
    showFirstLinePreview = false
): LyricLookupResult {
    if (!parsed || parsed.lines.length === 0) {
        return { current: "", next: "", index: -1 };
    }

    const effectiveTime = timeMs + parsed.tagOffsetMs;
    const arr = parsed.lines;

    let lo = 0;
    let hi = arr.length - 1;
    let found = -1;

    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const item = arr[mid]!;
        if (item.timeMs <= effectiveTime) {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    if (found === -1) {
        if (showFirstLinePreview && arr[0]) {
            return {
                current: arr[0].text,
                next: arr[1]?.text ?? "",
                index: -1
            };
        }
        return { current: "", next: "", index: -1 };
    }

    return {
        current: arr[found]!.text,
        next: arr[found + 1]?.text ?? "",
        index: found
    };
}
