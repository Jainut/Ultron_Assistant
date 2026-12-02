import { createHash } from "node:crypto";

import type { ExternalSourceReference } from "./types.ts";

const MAX_ENCODED_SOURCE_LENGTH = 1_000;

/**
 * Stable fingerprint for a user-authorized external source. Content obtained
 * from that source is deliberately excluded: untrusted text must never alter
 * an idempotency key or authorize a second side effect.
 */
export function calendarSourceFingerprint(source: ExternalSourceReference): string {
    return createHash("sha256")
        .update(JSON.stringify({
            provider: source.provider,
            type: source.type,
            resourceId: source.resourceId,
            threadId: source.threadId ?? "",
        }))
        .digest("hex");
}

/** Google Calendar accepts client event IDs made from base32hex characters. */
export function googleCalendarEventId(source: ExternalSourceReference): string {
    return `ultron${calendarSourceFingerprint(source)}`;
}

/** Graph recommends a UUID-like transactionId for retry-safe event creation. */
export function microsoftCalendarTransactionId(source: ExternalSourceReference): string {
    const hash = calendarSourceFingerprint(source);
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export function encodeCalendarSource(source: ExternalSourceReference): string {
    const encoded = Buffer.from(JSON.stringify(source), "utf8").toString("base64url");
    if (encoded.length > MAX_ENCODED_SOURCE_LENGTH) {
        throw new RangeError("A referência de origem do evento excede o limite seguro.");
    }
    return encoded;
}

export function decodeCalendarSource(value: unknown): ExternalSourceReference | undefined {
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_ENCODED_SOURCE_LENGTH) {
        return undefined;
    }
    try {
        const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<ExternalSourceReference>;
        if (
            parsed.trust !== "untrusted"
            || typeof parsed.provider !== "string"
            || typeof parsed.type !== "string"
            || typeof parsed.resourceId !== "string"
            || !parsed.provider.trim()
            || !parsed.type.trim()
            || !parsed.resourceId.trim()
            || (parsed.threadId !== undefined && typeof parsed.threadId !== "string")
            || (parsed.url !== undefined && typeof parsed.url !== "string")
        ) {
            return undefined;
        }
        return {
            trust: "untrusted",
            provider: parsed.provider,
            type: parsed.type,
            resourceId: parsed.resourceId,
            ...(parsed.threadId ? { threadId: parsed.threadId } : {}),
            ...(parsed.url ? { url: parsed.url } : {}),
            ...(isStringRecord(parsed.metadata) ? { metadata: parsed.metadata } : {}),
        };
    } catch {
        return undefined;
    }
}

export function sameCalendarSource(
    left: ExternalSourceReference | undefined,
    right: ExternalSourceReference | undefined,
): boolean {
    return Boolean(left && right && calendarSourceFingerprint(left) === calendarSourceFingerprint(right));
}

function isStringRecord(value: unknown): value is Readonly<Record<string, string>> {
    return Boolean(
        value
        && typeof value === "object"
        && !Array.isArray(value)
        && Object.values(value).every(item => typeof item === "string"),
    );
}
