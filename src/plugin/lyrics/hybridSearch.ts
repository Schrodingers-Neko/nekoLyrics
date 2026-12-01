import {
    ONLINE_LYRIC_SOURCES,
    type LyricCandidateSummary,
    type LyricSource,
    type OnlineLyricSource
} from "../../shared/types.js";
import { MetadataCleaner } from "./metadataCleaner.js";

export interface LyricCandidate extends LyricCandidateSummary {
    cover: string | null;
    syncedLyrics?: string;
    plainLyrics?: string;
}

export interface FetchedLyricResult {
    lyrics: string;
    source: LyricSource;
    songmid: string;
}

type FetchLike = typeof globalThis.fetch;

const REQUEST_TIMEOUT_MS = 4500;
const LRCLIB_USER_AGENT = "nekoLyrics/2.0.0 (https://github.com/Schrodingers-Neko/nekoLyrics)";
const VERSION_KEYWORDS = ["remix", "edit", "acoustic", "live", "cover", "piano", "version", "remaster"];

interface NeteaseSearchResponse {
    result?: {
        songs?: Array<{
            id: number;
            name: string;
            artists: Array<{ name: string }>;
            duration: number;
            album?: { picUrl?: string };
        }>;
    };
}

interface QQSearchResponse {
    data?: {
        song?: {
            list?: Array<{
                songmid: string;
                songname: string;
                singer: Array<{ name: string }>;
                interval: number;
                albummid?: string;
            }>;
        };
    };
}

interface LrclibTrack {
    id: number;
    trackName: string;
    artistName: string;
    duration: number;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
}

export class HybridSearchEngine {
    constructor(private readonly fetchFn: FetchLike = globalThis.fetch) {}

    private async fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
        try {
            const res = await this.fetchFn(url, {
                headers,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            });
            if (!res.ok) return null;
            return (await res.json()) as T;
        } catch {
            return null;
        }
    }

    public async search(
        author: string,
        title: string,
        album: string,
        actualDurationSec: number,
        onlinePriority: readonly OnlineLyricSource[] = ONLINE_LYRIC_SOURCES
    ): Promise<LyricCandidate[] | null> {
        const cleanTitle = MetadataCleaner.clean(title || "");
        const cleanAuthor = MetadataCleaner.clean(author || "");
        const cleanAlbum = MetadataCleaner.clean(album || "");
        const query = `${cleanTitle} ${cleanAuthor}`.trim();
        if (!query) return null;

        const priority: OnlineLyricSource[] = [];
        for (const s of onlinePriority) {
            if (!priority.includes(s)) {
                priority.push(s);
            }
        }
        if (priority.length === 0) return null;

        const tasks: Array<Promise<LyricCandidate[]>> = [];
        if (priority.includes("netease")) {
            tasks.push(this.searchNetease(query));
        }
        if (priority.includes("qqmusic")) {
            tasks.push(this.searchQQ(query));
        }
        if (priority.includes("lrclib")) {
            tasks.push(this.searchLRCLIB(cleanTitle, cleanAuthor, cleanAlbum, actualDurationSec));
        }

        const results = await Promise.allSettled(tasks);

        const pool: LyricCandidate[] = [];
        for (const res of results) {
            if (res.status === "fulfilled" && res.value.length > 0) {
                for (const item of res.value) {
                    if (item.songname && item.singer.length > 0) {
                        pool.push(item);
                    }
                }
            }
        }

        if (pool.length === 0) return null;

        const titleLower = (title || "").toLowerCase();
        const cleanTitleLow = cleanTitle.toLowerCase();
        const authorLow = cleanAuthor.toLowerCase();

        for (const item of pool) {
            if (item.duration > 0 && item.duration < 30) {
                item.score = 0;
                continue;
            }

            let score = 0;
            if (actualDurationSec > 0 && item.duration > 0) {
                const diff = Math.abs(item.duration - actualDurationSec);
                if (diff < 2) score += 100;
                else if (diff < 5) score += 50;
                else if (diff > 15) score -= 100;
            }

            const resTitleLow = item.songname.toLowerCase();
            const titleSim = MetadataCleaner.similarity(cleanTitle, item.songname);
            const titleContains = Boolean(
                cleanTitleLow &&
                resTitleLow &&
                (resTitleLow.includes(cleanTitleLow) || cleanTitleLow.includes(resTitleLow))
            );

            if (!titleContains && titleSim < 0.5) {
                score -= 100;
            } else {
                score += titleSim * 40 + (titleContains ? 20 : 0);
            }

            const artistSim = MetadataCleaner.similarity(cleanAuthor, item.singer.join(" "));
            const artistContains = Boolean(
                authorLow &&
                item.singer.some((s) => {
                    const sLow = s.toLowerCase();
                    return Boolean(sLow) && (sLow.includes(authorLow) || authorLow.includes(sLow));
                })
            );

            if (authorLow) {
                if (!artistContains && artistSim < 0.4) {
                    score -= 100;
                } else {
                    score += artistSim * 30 + (artistContains ? 10 : 0);
                }
            }

            for (const kw of VERSION_KEYWORDS) {
                if (resTitleLow.includes(kw) && !titleLower.includes(kw)) {
                    score -= 50;
                    break;
                }
            }

            const rankBonuses = [30, 15, 5];
            const rank = priority.indexOf(item.source as OnlineLyricSource);
            const rankBonus = rank >= 0 ? (rankBonuses[rank] ?? 0) : 0;

            if (item.source === "lrclib") {
                score += item.syncedLyrics ? rankBonus : -40;
            } else {
                score += rankBonus;
            }

            item.score = score;
        }

        pool.sort((a, b) => b.score - a.score);

        const threshold = 80;
        const filtered = pool.filter((item) => item.score >= threshold);
        return filtered.length > 0 ? filtered : null;
    }

    public async searchNetease(query: string): Promise<LyricCandidate[]> {
        const url = new URL("https://music.163.com/api/search/get/web");
        url.searchParams.set("s", query);
        url.searchParams.set("type", "1");
        url.searchParams.set("limit", "5");

        const data = await this.fetchJson<NeteaseSearchResponse>(url.toString(), {
            Referer: "https://music.163.com"
        });
        const songs = data?.result?.songs ?? [];
        return songs.map((s) => ({
            songmid: String(s.id),
            songname: s.name,
            singer: (s.artists ?? []).map((a) => a.name),
            duration: (s.duration ?? 0) / 1000,
            cover: s.album?.picUrl ?? null,
            source: "netease" as const,
            score: 0
        }));
    }

    public async searchQQ(query: string): Promise<LyricCandidate[]> {
        const url = new URL("https://c.y.qq.com/soso/fcgi-bin/client_search_cp");
        url.searchParams.set("format", "json");
        url.searchParams.set("n", "5");
        url.searchParams.set("w", query);
        url.searchParams.set("cr", "1");
        url.searchParams.set("g_tk", "5381");
        url.searchParams.set("t", "0");

        const data = await this.fetchJson<QQSearchResponse>(url.toString(), {
            Referer: "https://y.qq.com"
        });
        const list = data?.data?.song?.list ?? [];
        return list.map((s) => ({
            songmid: String(s.songmid),
            songname: s.songname,
            singer: (s.singer ?? []).map((a) => a.name),
            duration: s.interval ?? 0,
            cover: s.albummid
                ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${s.albummid}.jpg`
                : null,
            source: "qqmusic" as const,
            score: 0
        }));
    }

    public async searchLRCLIB(
        title: string,
        artist: string,
        album: string,
        durationSec: number
    ): Promise<LyricCandidate[]> {
        const headers = { "User-Agent": LRCLIB_USER_AGENT };

        if (title && artist) {
            const getUrl = new URL("https://lrclib.net/api/get");
            getUrl.searchParams.set("track_name", title);
            getUrl.searchParams.set("artist_name", artist);
            if (album) getUrl.searchParams.set("album_name", album);
            if (durationSec > 0) getUrl.searchParams.set("duration", String(Math.round(durationSec)));

            const exact = await this.fetchJson<LrclibTrack>(getUrl.toString(), headers);
            if (exact && exact.id) {
                return [{
                    songmid: String(exact.id),
                    songname: exact.trackName,
                    singer: [exact.artistName],
                    duration: exact.duration ?? 0,
                    cover: null,
                    source: "lrclib",
                    score: 0,
                    syncedLyrics: exact.syncedLyrics ?? undefined,
                    plainLyrics: exact.plainLyrics ?? undefined
                }];
            }
        }

        const searchUrl = new URL("https://lrclib.net/api/search");
        searchUrl.searchParams.set("track_name", title);
        if (artist) searchUrl.searchParams.set("artist_name", artist);

        const list = await this.fetchJson<LrclibTrack[]>(searchUrl.toString(), headers);
        if (!Array.isArray(list)) return [];

        return list.map((s) => ({
            songmid: String(s.id),
            songname: s.trackName,
            singer: [s.artistName],
            duration: s.duration ?? 0,
            cover: null,
            source: "lrclib" as const,
            score: 0,
            syncedLyrics: s.syncedLyrics ?? undefined,
            plainLyrics: s.plainLyrics ?? undefined
        }));
    }

    public async getLyric(source: LyricSource, songmid: string): Promise<FetchedLyricResult | null> {
        switch (source) {
            case "netease": {
                const data = await this.fetchJson<{ lyric?: string }>(
                    `https://music.163.com/api/song/media?id=${encodeURIComponent(songmid)}`,
                    { Referer: "https://music.163.com" }
                );
                return data?.lyric ? { lyrics: data.lyric, source, songmid } : null;
            }
            case "qqmusic": {
                const data = await this.fetchJson<{ data?: { lrc?: string } }>(
                    `https://api.vkeys.cn/v2/music/tencent/lyric?mid=${encodeURIComponent(songmid)}`
                );
                const lrc = data?.data?.lrc;
                return lrc ? { lyrics: lrc, source, songmid } : null;
            }
            case "lrclib": {
                const data = await this.fetchJson<LrclibTrack>(
                    `https://lrclib.net/api/get/${encodeURIComponent(songmid)}`,
                    { "User-Agent": LRCLIB_USER_AGENT }
                );
                return data?.syncedLyrics
                    ? { lyrics: data.syncedLyrics, source, songmid }
                    : null;
            }
            default:
                return null;
        }
    }
}
