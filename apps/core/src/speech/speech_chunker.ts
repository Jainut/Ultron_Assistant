/** Keep the first synthesis short; later phrases keep their natural cadence. */
export function createResponsiveSpeechChunker(): SpeechChunker {
    return new SpeechChunker(35, 160, { min: 3, max: 52 });
}

export class SpeechChunker {
    private buffer = "";
    private sentFirst = false;

    constructor(
        private readonly minChars = 35,
        private readonly maxChars = 160,
        private readonly opening?: { min: number; max: number },
    ) {}

    push(text: string): string[] {
        this.buffer += text;

        const chunks: string[] = [];

        while (true) {
            const min = !this.sentFirst && this.opening ? this.opening.min : this.minChars;
            const max = !this.sentFirst && this.opening ? this.opening.max : this.maxChars;
            const boundary =
                this.findNaturalBoundary(min, max);

            if (boundary !== -1) {
                const chunk = this.buffer
                    .slice(0, boundary + 1)
                    .trim();

                this.buffer = this.buffer
                    .slice(boundary + 1)
                    .trimStart();

                if (chunk) {
                    chunks.push(chunk);
                    this.sentFirst = true;
                }

                continue;
            }

            if (
                this.buffer.length >=
                max
            ) {
                const splitAt =
                    this.findForcedBoundary(min, max);

                const chunk = this.buffer
                    .slice(0, splitAt)
                    .trim();

                this.buffer = this.buffer
                    .slice(splitAt)
                    .trimStart();

                if (chunk) {
                    chunks.push(chunk);
                    this.sentFirst = true;
                }

                continue;
            }

            break;
        }

        return chunks;
    }

    flush(): string[] {
        const remaining =
            this.buffer.trim();

        this.buffer = "";

        return remaining
            ? [remaining]
            : [];
    }

    private findNaturalBoundary(min: number, max: number): number {
        for (
            let index = min;
            index < Math.min(max, this.buffer.length);
            index++
        ) {
            const character =
                this.buffer[index];

            const openingComma = !this.sentFirst && this.opening && index >= 22 && character === ","
                && !/\d$/.test(this.buffer[index - 1]);
            const decimalOrAbbreviation = character === "." && this.opening
                && (/\d/.test(this.buffer[index - 1]) && !/\s/.test(this.buffer[index + 1] ?? "")
                    || /(?:\b[A-Z]|\b(?:Sr|Sra|Dr|Dra|Prof))$/u.test(this.buffer.slice(0, index)));
            if (decimalOrAbbreviation) continue;
            if (
                character === "." ||
                character === "!" ||
                character === "?" ||
                character === ";" ||
                character === "\n" ||
                openingComma
            ) {
                return index;
            }
        }

        return -1;
    }

    private findForcedBoundary(min: number, max: number): number {
        const searchArea =
            this.buffer.slice(
                0,
                max,
            );

        const lastSpace =
            searchArea.lastIndexOf(" ");

        if (
            lastSpace >
            min
        ) {
            return lastSpace;
        }

        return max;
    }
}
