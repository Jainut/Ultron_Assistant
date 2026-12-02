import type { JsonObject } from "../../automation-engine/types.ts";
import type {
    CalendarEvent,
    CalendarProvider,
} from "../../providers/calendar-provider.ts";
import { providerDateTime } from "../../providers/types.ts";
import { KeyedExecutionQueue } from "./keyed-execution.ts";
import type { MonitorActionDefinition } from "./monitor-action.ts";
import {
    loadSeen,
    rememberSeen,
    type MonitorStateStore,
} from "./monitor-state.ts";
import {
    externalDisplayText,
    type NotificationPublisher,
} from "./notification-publisher.ts";

export interface CalendarReminderInput extends JsonObject {
    readonly reminderId: string;
    readonly leadMinutes: number;
    readonly calendarId?: string;
    readonly includeAllDay?: boolean;
    readonly timeZone?: string;
    readonly maxResults?: number;
    /** Defaults to true to preserve the existing reminder behavior. */
    readonly notify?: boolean;
    /** User-authored action; calendar content never selects an application. */
    readonly openApplication?: CalendarReminderApplication;
}

export interface CalendarReminderApplication extends JsonObject {
    readonly application: string;
}

export interface CalendarReminderOutput extends JsonObject {
    readonly reminderId: string;
    readonly checked: number;
    readonly matched: number;
    readonly notified: number;
    readonly applicationCommandsAccepted?: number;
}

export interface CalendarApplicationLaunchResult {
    readonly success: boolean;
    readonly message: string;
}

export type CalendarApplicationLauncher = (
    application: string,
    signal?: AbortSignal,
) => Promise<CalendarApplicationLaunchResult>;

export interface CalendarReminderFactoryOptions {
    readonly calendar: CalendarProvider;
    readonly notifications: NotificationPublisher;
    readonly state: MonitorStateStore;
    readonly openApplication?: CalendarApplicationLauncher;
    readonly now?: () => Date;
}

const queue = new KeyedExecutionQueue();

export function createCalendarReminderAction(
    options: CalendarReminderFactoryOptions,
): MonitorActionDefinition<CalendarReminderInput, CalendarReminderOutput> {
    const now = options.now ?? (() => new Date());

    return {
        type: "calendar.reminderScan",
        category: "calendar",
        execute: async (input, context) => await queue.run(
            calendarStateId(),
            async () => {
                context.signal?.throwIfAborted();
                validateCalendarReminderInput(input);
                const scanStartedAt = now();
                if (!Number.isFinite(scanStartedAt.getTime())) {
                    throw new TypeError("Relógio do monitor retornou uma data inválida.");
                }
                const timeZone = input.timeZone?.trim() || "UTC";
                const scanEndsAt = new Date(
                    scanStartedAt.getTime() + input.leadMinutes * 60_000,
                );
                const page = await options.calendar.listEvents({
                    calendarId: clean(input.calendarId),
                    timeMin: providerDateTime(scanStartedAt, timeZone),
                    timeMax: providerDateTime(scanEndsAt, timeZone),
                    maxResults: clamp(input.maxResults ?? 100, 1, 100),
                    includeCancelled: false,
                    signal: context.signal,
                });
                context.signal?.throwIfAborted();

                const matching = page.items
                    .filter(event => event.status !== "cancelled")
                    .filter(event => input.includeAllDay === true || event.start.allDay !== true)
                    .filter(event => event.start.date.getTime() >= scanStartedAt.getTime())
                    .filter(event => event.start.date.getTime() <= scanEndsAt.getTime())
                    .sort((left, right) => left.start.date.getTime() - right.start.date.getTime());
                const stateId = calendarStateId();
                let seen = await loadSeen(options.state, stateId);
                let notified = 0;
                let applicationCommandsAccepted = 0;

                for (const event of matching) {
                    context.signal?.throwIfAborted();
                    const seenKey = eventSeenKey(event, input);
                    if (seen.has(seenKey)) continue;

                    if (!input.openApplication) {
                        await publishReminder(options, input, event, scanStartedAt, seenKey, context.signal);
                        seen = await rememberSeen(options.state, stateId, seen, seenKey, now());
                        notified += 1;
                        continue;
                    }

                    const notificationKey = `${seenKey}:notification`;
                    if (input.notify !== false && !seen.has(notificationKey)) {
                        await publishReminder(
                            options,
                            input,
                            event,
                            scanStartedAt,
                            seenKey,
                            context.signal,
                        );
                        seen = await rememberSeen(
                            options.state,
                            stateId,
                            seen,
                            notificationKey,
                            now(),
                        );
                        notified += 1;
                    }

                    const applicationKey = `${seenKey}:application`;
                    if (!seen.has(applicationKey)) {
                        if (!options.openApplication) {
                            throw new Error(
                                "O executor de aplicativos não está disponível para este lembrete.",
                            );
                        }
                        const result = await options.openApplication(
                            input.openApplication.application,
                            context.signal,
                        );
                        context.signal?.throwIfAborted();
                        if (!result.success) throw new Error(result.message);
                        seen = await rememberSeen(
                            options.state,
                            stateId,
                            seen,
                            applicationKey,
                            now(),
                        );
                        applicationCommandsAccepted += 1;
                    }

                    seen = await rememberSeen(options.state, stateId, seen, seenKey, now());
                }

                return {
                    reminderId: input.reminderId,
                    checked: page.items.length,
                    matched: matching.length,
                    notified,
                    ...(input.openApplication ? { applicationCommandsAccepted } : {}),
                };
            },
            context.signal,
        ),
    };
}

async function publishReminder(
    options: CalendarReminderFactoryOptions,
    input: CalendarReminderInput,
    event: CalendarEvent,
    scanStartedAt: Date,
    seenKey: string,
    signal?: AbortSignal,
): Promise<void> {
    await options.notifications.publish({
        title: "Lembrete de calendário",
        message: calendarNotificationMessage(event, scanStartedAt),
        source: options.calendar.id,
        priority: "high",
        trust: "untrusted-derived",
        dedupeKey: `calendar-reminder:${seenKey}`,
        metadata: {
            reminderId: input.reminderId,
            eventId: event.id,
            calendarId: event.calendarId,
            eventStart: event.start.iso,
            leadMinutes: input.leadMinutes,
        },
    }, { signal });
}

function eventSeenKey(event: CalendarEvent, input: CalendarReminderInput): string {
    // IDs de eventos não são garantidos como globais entre calendários.
    // Sem calendarId, duas agendas poderiam suprimir lembretes uma da outra.
    const base = `${event.calendarId}:${event.id}:${event.start.iso}:${input.leadMinutes}`;
    const application = normalizeApplication(input.openApplication?.application);
    if (!application) return base;
    return `${base}:open:${application}:notify:${input.notify === false ? "0" : "1"}`;
}

function calendarNotificationMessage(event: CalendarEvent, now: Date): string {
    const minutes = Math.max(
        0,
        Math.ceil((event.start.date.getTime() - now.getTime()) / 60_000),
    );
    const summary = externalDisplayText(event.summary.value || "evento sem título", 180);
    return `${summary} começa em aproximadamente ${minutes} minuto(s).`;
}

function validateCalendarReminderInput(input: CalendarReminderInput): void {
    if (!input.reminderId.trim()) throw new TypeError("reminderId é obrigatório.");
    if (
        !Number.isFinite(input.leadMinutes)
        || input.leadMinutes < 1
        || input.leadMinutes > 10_080
    ) {
        throw new RangeError("leadMinutes deve estar entre 1 e 10080.");
    }
    if (input.maxResults !== undefined && (
        !Number.isSafeInteger(input.maxResults)
        || input.maxResults < 1
        || input.maxResults > 100
    )) {
        throw new RangeError("maxResults deve estar entre 1 e 100.");
    }
    if (input.notify !== undefined && typeof input.notify !== "boolean") {
        throw new TypeError("notify deve ser booleano.");
    }
    if (input.openApplication && !input.openApplication.application?.trim()) {
        throw new TypeError("openApplication.application é obrigatório.");
    }
}

function calendarStateId(): string {
    // Global per state store: two identical reminder automations still notify
    // only once for the same event start and lead window.
    return "calendar.reminder:dedupe";
}

function clean(value: string | undefined): string | undefined {
    const cleaned = value?.trim();
    return cleaned || undefined;
}

function normalizeApplication(value: string | undefined): string | undefined {
    const cleaned = clean(value);
    return cleaned
        ?.normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR");
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, Math.trunc(value)));
}
