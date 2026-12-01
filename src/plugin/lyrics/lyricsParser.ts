import type { LyricVariantPreference } from "../../shared/types.js";

export interface LrcLine {
    timeMs: number;
    text: string;
}

export interface LrcLineGroup {
    timeMs: number;
    variants: string[];
}

export interface OpenLyricsLineInput {
    text: string;
    time_seconds: number | null;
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

const NON_LATIN_REGEX = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0370-\u03ff\u0600-\u06ff]/;
const LATIN_LETTER_REGEX = /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/;

const CJK_REGEX = /[\u4e00-\u9fff]/g;
const KANA_REGEX = /[\u3040-\u30ff]/g;
const HANGUL_REGEX = /[\uac00-\ud7af]/g;
const CYRILLIC_REGEX = /[\u0400-\u04ff]/g;
const GREEK_REGEX = /[\u0370-\u03ff]/g;
const ARABIC_REGEX = /[\u0600-\u06ff]/g;

// Strictly disjoint high-frequency Simplified vs Traditional characters for zh_CN / zh_HK selection.
const SIMP_ONLY_CHARS = new Set(
    Array.from(
        "个听风带离这为说来时爱们与从过还会没让对发开关见梦云无点样经实动进种当现给问题头脸声远边觉记愿总难岁终阳飞门语话国学体气电灯机万双转变唤选择决断确认护拥泪满灭独尽紧线继续网义联旧兴艺药号装视观触计词试诗诚该请诺读谁调谈谎谢证识赞负职责质贵费赏赢赶跃迹轮轻辉运达遥迟遗乡邻错钱锁镜铁长闪闭间闻际陆险随隐杂雾灵静响顺须顾预领频颜类飘马惊鱼鲜鸟鸣丽黄龙缚"
    )
);

const TRAD_ONLY_CHARS = new Set(
    Array.from(
        "個聽風帶離這為說來時愛們與從過還會沒讓對發開關見夢雲無點樣經實動進種當現給問題頭臉聲遠邊覺記願總難歲終陽飛門語話國學體氣電燈機萬雙轉變喚選擇決斷確認護擁淚滿滅獨盡緊線繼續網義聯舊興藝藥號裝視觀觸計詞試詩誠該請諾讀誰調談謊謝證識讚負職責質貴費賞贏趕躍跡輪輕輝運達遙遲遺鄉鄰錯錢鎖鏡鐵長閃閉間聞際陸險隨隱雜霧靈靜響順須顧預領頻顏類飄馬驚魚鮮鳥鳴麗黃龍縛"
    )
);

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

export function isNonLatinScript(text: string): boolean {
    return NON_LATIN_REGEX.test(text);
}

export function isPureLatin(text: string): boolean {
    return LATIN_LETTER_REGEX.test(text) && !isNonLatinScript(text);
}

function countMatches(text: string, regex: RegExp): number {
    regex.lastIndex = 0;
    let count = 0;
    while (regex.exec(text) !== null) {
        count++;
    }
    return count;
}

function countCharSet(text: string, set: Set<string>): number {
    let count = 0;
    for (const ch of text) {
        if (set.has(ch)) count++;
    }
    return count;
}

function stripGroupDuplicatesAndRomanization(variants: string[]): string[] {
    const deduped: string[] = [];
    for (const v of variants) {
        const trimmed = v.trim();
        if (!trimmed) continue;
        if (!deduped.includes(trimmed)) {
            deduped.push(trimmed);
        }
    }
    if (deduped.length <= 1) return deduped;

    const first = deduped[0]!;
    if (!isNonLatinScript(first)) {
        return deduped;
    }

    return [first, ...deduped.slice(1).filter((v) => !isPureLatin(v))];
}

function normalizeGroups(groups: LrcLineGroup[]): LrcLineGroup[] {
    const cleaned = groups
        .map((g) => ({
            timeMs: g.timeMs,
            variants: stripGroupDuplicatesAndRomanization(g.variants)
        }))
        .filter((g) => g.variants.length > 0);

    // Track-wide guard: drop any secondary slot k>=1 that is predominantly pure-Latin romanization
    // paired beneath a non-Latin slot 0 across the track.
    const multiGroups = cleaned.filter((g) => g.variants.length >= 2);
    if (multiGroups.length >= 2) {
        const maxSlots = multiGroups.reduce((m, g) => Math.max(m, g.variants.length), 0);
        const dropSlots = new Set<number>();
        for (let k = 1; k < maxSlots; k++) {
            let eligible = 0;
            let romanCount = 0;
            for (const g of multiGroups) {
                const v0 = g.variants[0];
                const vk = g.variants[k];
                if (v0 !== undefined && vk !== undefined && isNonLatinScript(v0)) {
                    eligible++;
                    if (isPureLatin(vk)) {
                        romanCount++;
                    }
                }
            }
            if (eligible >= 2 && romanCount / eligible >= 0.6) {
                dropSlots.add(k);
            }
        }
        if (dropSlots.size > 0) {
            return cleaned.map((g) => ({
                timeMs: g.timeMs,
                variants: g.variants.filter((_, idx) => !dropSlots.has(idx))
            }));
        }
    }

    return cleaned;
}

function scoreSlotForLocale(slotLines: string[], appLocale: string): number {
    const locale = (appLocale || "en").toLowerCase().replace("-", "_");

    if (locale.startsWith("ja")) {
        return slotLines.reduce((sum, s) => sum + countMatches(s, KANA_REGEX), 0);
    }
    if (locale.startsWith("ko")) {
        return slotLines.reduce((sum, s) => sum + countMatches(s, HANGUL_REGEX), 0);
    }
    if (locale.startsWith("ru")) {
        return slotLines.reduce((sum, s) => sum + countMatches(s, CYRILLIC_REGEX), 0);
    }
    if (locale.startsWith("el")) {
        return slotLines.reduce((sum, s) => sum + countMatches(s, GREEK_REGEX), 0);
    }
    if (locale.startsWith("ar")) {
        return slotLines.reduce((sum, s) => sum + countMatches(s, ARABIC_REGEX), 0);
    }

    if (locale.startsWith("zh")) {
        const joined = slotLines.join("\n");
        const cjk = countMatches(joined, CJK_REGEX);
        const kana = countMatches(joined, KANA_REGEX);
        const hangul = countMatches(joined, HANGUL_REGEX);
        if (cjk === 0 || kana > 0 || hangul > 0) {
            return 0;
        }
        const simp = countCharSet(joined, SIMP_ONLY_CHARS);
        const trad = countCharSet(joined, TRAD_ONLY_CHARS);
        const preferTraditional =
            locale.includes("hk") ||
            locale.includes("tw") ||
            locale.includes("mo") ||
            locale.includes("hant");
        const diff = preferTraditional ? (trad - simp) : (simp - trad);
        return cjk * 0.01 + diff * 2;
    }

    // Latin locales (en, de, es, fr, it, pl, pt, tr, etc.)
    let latinCount = 0;
    for (const s of slotLines) {
        if (isPureLatin(s)) {
            latinCount++;
        }
    }
    return latinCount;
}

export function resolveLyricVariants(
    groups: LrcLineGroup[],
    preference: LyricVariantPreference = "original",
    appLocale = "en"
): LrcLine[] {
    const normalized = normalizeGroups(groups);
    if (normalized.length === 0) return [];

    if (preference === "original") {
        return normalized.map((g) => ({ timeMs: g.timeMs, text: g.variants[0]! }));
    }

    if (preference === "secondary") {
        return normalized.map((g) => ({
            timeMs: g.timeMs,
            text: g.variants[1] ?? g.variants[0]!
        }));
    }

    // preference === "locale"
    const multiGroups = normalized.filter((g) => g.variants.length >= 2);
    const maxSlots = multiGroups.reduce((m, g) => Math.max(m, g.variants.length), 0);
    if (maxSlots < 2) {
        return normalized.map((g) => ({ timeMs: g.timeMs, text: g.variants[0]! }));
    }

    let chosenSlot = 0;
    let bestScore = 0;
    for (let slot = 0; slot < maxSlots; slot++) {
        const slotLines: string[] = [];
        for (const g of multiGroups) {
            const val = g.variants[slot];
            if (val !== undefined) {
                slotLines.push(val);
            }
        }
        if (slotLines.length === 0) continue;
        const score = scoreSlotForLocale(slotLines, appLocale);
        if (score > bestScore + 1e-6) {
            bestScore = score;
            chosenSlot = slot;
        }
    }

    return normalized.map((g) => ({
        timeMs: g.timeMs,
        text: g.variants[chosenSlot] ?? g.variants[0]!
    }));
}

function addToTimestampGroups(map: Map<number, LrcLineGroup>, timeMs: number, variants: string[]): void {
    let group = map.get(timeMs);
    if (!group) {
        group = { timeMs, variants: [] };
        map.set(timeMs, group);
    }
    for (const v of variants) {
        const trimmed = v.trim();
        if (trimmed) {
            group.variants.push(trimmed);
        }
    }
}

export function parseLrc(
    rawLrc: string,
    preference: LyricVariantPreference = "original",
    appLocale = "en"
): ParsedLrc {
    let tagOffsetMs = 0;
    if (!rawLrc) {
        return { lines: [], tagOffsetMs };
    }

    const groupMap = new Map<number, LrcLineGroup>();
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
            addToTimestampGroups(groupMap, timeMs, [text]);
        }
    }

    const groups = Array.from(groupMap.values()).sort((a, b) => a.timeMs - b.timeMs);
    const lines = resolveLyricVariants(groups, preference, appLocale);
    return { lines, tagOffsetMs };
}

export function parseOpenLyricsLines(
    inputLines: OpenLyricsLineInput[],
    preference: LyricVariantPreference = "original",
    appLocale = "en"
): ParsedLrc {
    if (!Array.isArray(inputLines) || inputLines.length === 0) {
        return { lines: [], tagOffsetMs: 0 };
    }

    const groupMap = new Map<number, LrcLineGroup>();
    for (const item of inputLines) {
        if (typeof item.time_seconds !== "number" || !Number.isFinite(item.time_seconds)) {
            continue;
        }
        const timeMs = Math.round(item.time_seconds * 1000);
        const subLines = (item.text || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (subLines.length === 0) continue;
        addToTimestampGroups(groupMap, timeMs, subLines);
    }

    const groups = Array.from(groupMap.values()).sort((a, b) => a.timeMs - b.timeMs);
    const lines = resolveLyricVariants(groups, preference, appLocale);
    return { lines, tagOffsetMs: 0 };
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
