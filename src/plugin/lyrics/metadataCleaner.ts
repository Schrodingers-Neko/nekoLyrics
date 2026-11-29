export const MetadataCleaner = {
    clean(text: string): string {
        if (!text) return "";
        return text
            .replace(/\(feat\..*?\)/gi, "")
            .replace(/\[.*?]/g, "")
            .replace(/\(.*?Remaster.*?\)/gi, "")
            .replace(/\(.*?Live.*?\)/gi, "")
            .replace(/\(.*?Single.*?\)/gi, "")
            .replace(/\(.*?Album.*?\)/gi, "")
            .replace(/\(.*?Instrumental.*?\)/gi, "")
            .replace(/\(.*?伴奏.*?\)/gi, "")
            .replace(/- Single$/i, "")
            .replace(/- EP$/i, "")
            .trim();
    },

    isInstrumental(text: string): boolean {
        if (!text) return false;
        const lower = text.toLowerCase();
        return (
            lower.includes("伴奏") ||
            lower.includes("instrumental") ||
            lower.includes("piano version") ||
            lower.includes("karaoke") ||
            lower.includes("backing track")
        );
    },

    similarity(s1: string, s2: string): number {
        if (!s1 || !s2) return 0;
        const a = s1.toLowerCase();
        const b = s2.toLowerCase();
        if (a === b) return 1;
        const maxLen = Math.max(a.length, b.length);
        if (maxLen === 0) return 1;
        const dist = this.editDistance(a, b);
        return Math.max(0, (maxLen - dist) / maxLen);
    },

    /**
     * Optimal String Alignment (restricted Damerau-Levenshtein) distance.
     * Treats adjacent character transpositions as cost 1.
     */
    editDistance(s1: string, s2: string): number {
        const len1 = s1.length;
        const len2 = s2.length;
        if (len1 === 0) return len2;
        if (len2 === 0) return len1;

        const dp: number[][] = Array.from({ length: len1 + 1 }, () => new Array<number>(len2 + 1).fill(0));
        for (let i = 0; i <= len1; i++) {
            dp[i]![0] = i;
        }
        for (let j = 0; j <= len2; j++) {
            dp[0]![j] = j;
        }

        for (let i = 1; i <= len1; i++) {
            for (let j = 1; j <= len2; j++) {
                const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
                let best = Math.min(
                    dp[i - 1]![j]! + 1,
                    dp[i]![j - 1]! + 1,
                    dp[i - 1]![j - 1]! + cost
                );
                if (
                    i > 1 &&
                    j > 1 &&
                    s1[i - 1] === s2[j - 2] &&
                    s1[i - 2] === s2[j - 1]
                ) {
                    best = Math.min(best, dp[i - 2]![j - 2]! + 1);
                }
                dp[i]![j] = best;
            }
        }

        return dp[len1]![len2]!;
    }
};
